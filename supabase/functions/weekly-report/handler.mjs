// Monday weekly reports (phase 3 of automatic driver reports).
// Called by the scheduler (pg_cron) with a shared secret, never by browsers. For each
// driver with saved driving data it builds last week's report from that driver's own
// rows, saves it to weekly_driver_reports, and emails it once to drivers who turned on
// the weekly email. Reports are built with the same code the app uses
// (dist/homebase-weekly-report.js, bundled into report.mjs), so the email and the
// Earnings screen show the same numbers.
// Nothing is sent without RESEND_API_KEY, and { "dry_run": true } builds and saves
// nothing and sends nothing: it returns what would happen.
export const FROM = 'Homebase <reports@mail.homebasedrivers.com>';
export const MAX_DRIVERS = 500;

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function all(query, pageSize = 1000) {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await query().range(offset, offset + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

export function weeklyReportHandler(createClient, env, W, request = fetch, now = () => Date.now()) {
  return async req => {
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (req.method !== 'POST') return reply(405, { error: 'POST required' });
    const secret = env('WEEKLY_REPORT_SECRET');
    if (!secret) return reply(503, { error: 'Weekly reports are not configured' });
    if (!safeEqual(req.headers.get('x-weekly-report-secret') || '', secret)) return reply(401, { error: 'Not allowed' });
    let body = {};
    try { body = await req.json(); } catch { body = {}; }
    const dryRun = body?.dry_run === true;
    const tz = W.TZ;
    const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(body?.week_start || '') ? W.weekStartOf(body.week_start) : W.lastFullWeek(now(), tz);
    // Two weeks of rows: last week and the week before, for the week-over-week change.
    const from = W.addDays(weekStart, -7), to = W.addDays(weekStart, 7);
    const fromTs = new Date(from + 'T00:00:00Z').getTime() - 86400000, toTs = new Date(to + 'T00:00:00Z').getTime() + 86400000;
    const fromIso = new Date(fromTs).toISOString(), toIso = new Date(toTs).toISOString();
    const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
    const resendKey = env('RESEND_API_KEY');
    const summary = { week_start: weekStart, dry_run: dryRun, drivers: 0, saved: 0, emailed: 0, skipped_no_data: 0, already_emailed: 0, email_failed: 0, email_not_configured: 0 };
    try {
      // Drivers with any saved driving data in the window, plus everyone who opted in.
      const [earnings, trips, prefs] = await Promise.all([
        all(() => admin.from('earnings_records').select('user_id').gte('local_date', from).lt('local_date', to)),
        all(() => admin.from('trip_rows').select('user_id').gte('started_at', fromIso).lt('started_at', toIso)),
        all(() => admin.from('weekly_report_prefs').select('user_id,email_opt_in'))
      ]);
      const optIn = new Map(prefs.map(p => [p.user_id, p.email_opt_in === true]));
      const users = [...new Set([...earnings, ...trips].map(r => r.user_id).concat(prefs.filter(p => p.email_opt_in).map(p => p.user_id)))].slice(0, MAX_DRIVERS);
      for (const userId of users) {
        summary.drivers++;
        const [e, t, s, f, sg] = await Promise.all([
          all(() => admin.from('earnings_records').select('record_id,platform,local_date,started_at,time_precision,amount,pay_type,hours,hours_type,miles,trip_count,source').eq('user_id', userId).gte('local_date', W.addDays(from, -1)).lt('local_date', W.addDays(to, 1)).order('record_id')),
          all(() => admin.from('trip_rows').select('id,record_id,platform,started_at,source,normalized').eq('user_id', userId).gte('started_at', fromIso).lt('started_at', toIso).order('id')),
          admin.from('user_state').select('state').eq('user_id', userId).maybeSingle(),
          all(() => admin.from('fuel_fills').select('local_date,total_cost,gallons,personal').eq('user_id', userId).gte('local_date', from).lt('local_date', to).order('local_date')),
          all(() => admin.from('surge_observations').select('platform,captured_at,area,shown_usd,kind').eq('user_id', userId).gte('captured_at', fromIso).lt('captured_at', toIso).order('captured_at'))
        ]);
        if (s.error) throw s.error;
        const input = W.fromCloud({ earnings: e, trips: t, state: s.data?.state || {}, fuel: f, surges: sg, tz });
        const report = W.build({ ...input, tz, weekStart });
        const hasData = report.totals.gross > 0 || report.totals.trips > 0 || report.surges?.count > 0;
        if (!hasData) { summary.skipped_no_data++; continue; }
        if (dryRun) { summary.saved++; if (optIn.get(userId)) summary.emailed++; continue; }
        const saved = await admin.from('weekly_driver_reports').upsert({ user_id: userId, week_start: weekStart, report, built_at: new Date(now()).toISOString() }, { onConflict: 'user_id,week_start', ignoreDuplicates: false });
        if (saved.error) throw saved.error;
        summary.saved++;
        if (!optIn.get(userId)) continue;
        if (!resendKey) { summary.email_not_configured++; continue; }
        const claim = await admin.rpc('claim_weekly_report_email', { p_user: userId, p_week: weekStart });
        if (claim.error) throw claim.error;
        if (claim.data !== true) { summary.already_emailed++; continue; }
        const who = await admin.auth.admin.getUserById(userId);
        const email = who?.data?.user?.email;
        const confirmed = who?.data?.user?.email_confirmed_at;
        if (!email || !confirmed) { summary.email_failed++; await admin.from('weekly_driver_reports').update({ emailed_at: null }).eq('user_id', userId).eq('week_start', weekStart); continue; }
        try {
          const r = await request('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `weekly-${userId}-${weekStart}` },
            body: JSON.stringify({ from: FROM, to: [email], subject: `Your Homebase week: ${weekStart}`, html: W.emailHtml(report), text: W.emailText(report) })
          });
          const out = await r.json().catch(() => ({}));
          if (!r.ok) throw Error('send failed ' + r.status);
          await admin.from('weekly_driver_reports').update({ email_id: String(out?.id || '').slice(0, 120) || null }).eq('user_id', userId).eq('week_start', weekStart);
          summary.emailed++;
        } catch {
          // Release the claim so the next run can try again.
          await admin.from('weekly_driver_reports').update({ emailed_at: null }).eq('user_id', userId).eq('week_start', weekStart);
          summary.email_failed++;
        }
      }
      return reply(200, summary);
    } catch {
      return reply(500, { ...summary, error: 'Weekly reports stopped part way; rerun is safe' });
    }
  };
}
