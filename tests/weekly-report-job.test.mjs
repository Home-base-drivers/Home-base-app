import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {weeklyReportHandler, FROM} from '../supabase/functions/weekly-report/handler.mjs';
import W from '../supabase/functions/weekly-report/report.mjs';

const NOW = () => Date.parse('2026-11-30T11:00:00Z'); // Monday 6 AM Eastern: last week is Nov 23–29
const alice = '10000000-0000-4000-8000-000000000001', bob = '10000000-0000-4000-8000-000000000002';

// A small in-memory stand-in for the Supabase client: enough of select/filter/range,
// upsert, update, rpc and auth.admin for the job.
function fakeSupabase(tables, users = {}) {
  const log = [];
  function q(name) {
    let rows = [...(tables[name] || [])], op = 'select', patch = null;
    const api = {
      select() { return api; },
      eq(k, v) { rows = rows.filter(r => r[k] === v); return api; },
      gte(k, v) { rows = rows.filter(r => r[k] >= v); return api; },
      lt(k, v) { rows = rows.filter(r => r[k] < v); return api; },
      order() { return api; },
      range(a, b) { return Promise.resolve({data: rows.slice(a, b + 1), error: null}); },
      maybeSingle() { return Promise.resolve({data: rows[0] || null, error: null}); },
      upsert(row) { log.push(['upsert', name, row]); const t = tables[name] ||= []; const i = t.findIndex(r => r.user_id === row.user_id && r.week_start === row.week_start); if (i >= 0) t[i] = {...t[i], ...row}; else t.push({emailed_at: null, ...row}); return Promise.resolve({error: null}); },
      update(p) { op = 'update'; patch = p; return api; },
      then(ok, bad) { if (op === 'update') { for (const r of rows) Object.assign(r, patch); log.push(['update', name, patch]); } return Promise.resolve({data: rows, error: null}).then(ok, bad); }
    };
    return api;
  }
  return {log, client: () => ({
    from: q,
    rpc: async (fn, args) => { log.push(['rpc', fn, args]); if (fn !== 'claim_weekly_report_email') return {data: null, error: null};
      const r = (tables.weekly_driver_reports || []).find(x => x.user_id === args.p_user && x.week_start === args.p_week);
      if (!r || r.emailed_at) return {data: null, error: null}; r.emailed_at = 'now'; return {data: true, error: null}; },
    auth: {admin: {getUserById: async id => ({data: {user: users[id] || null}})}}
  })};
}
const data = () => ({
  earnings_records: [
    {user_id: alice, record_id: 'e1', platform: 'Uber', local_date: '2026-11-24', started_at: '2026-11-24T15:00:00Z', time_precision: true, amount: 42, pay_type: 'gross', hours: 1, hours_type: 'active', miles: 12, trip_count: 2, source: 'csv'},
    {user_id: bob, record_id: 'b1', platform: 'Uber', local_date: '2026-11-25', started_at: null, time_precision: false, amount: 80, pay_type: 'gross', hours: 4, hours_type: 'online', miles: null, trip_count: 5, source: 'csv'}
  ],
  trip_rows: [], user_state: [], fuel_fills: [], surge_observations: [
    {user_id: alice, platform: 'uber', captured_at: '2026-11-24T14:50:00Z', area: 'Fells Point', shown_usd: 6, kind: 'per_trip'}
  ],
  weekly_report_prefs: [{user_id: alice, email_opt_in: true}, {user_id: bob, email_opt_in: false}],
  weekly_driver_reports: []
});
const env = vars => n => vars[n];
const call = (handler, body = {}, secret = 's3cret') => handler(new Request('https://x.supabase.co/functions/v1/weekly-report', {method: 'POST', headers: {'x-weekly-report-secret': secret, 'Content-Type': 'application/json'}, body: JSON.stringify(body)}));

test('only the scheduler with the secret can run the job', async () => {
  const s = fakeSupabase(data());
  assert.equal((await call(weeklyReportHandler(s.client, env({}), W, undefined, NOW))).status, 503);
  const h = weeklyReportHandler(s.client, env({WEEKLY_REPORT_SECRET: 's3cret'}), W, undefined, NOW);
  assert.equal((await call(h, {}, 'wrong')).status, 401);
  assert.equal((await h(new Request('https://x', {method: 'GET'}))).status, 405);
  assert.equal(s.log.length, 0);
});

test('a dry run saves and sends nothing', async () => {
  const t = data(), s = fakeSupabase(t), sent = [];
  const h = weeklyReportHandler(s.client, env({WEEKLY_REPORT_SECRET: 's3cret', RESEND_API_KEY: 'k'}), W, async (...a) => { sent.push(a); return {ok: true, json: async () => ({})}; }, NOW);
  const out = await (await call(h, {dry_run: true})).json();
  assert.equal(out.week_start, '2026-11-23');
  assert.equal(out.saved, 2);
  assert.equal(out.emailed, 1);
  assert.equal(t.weekly_driver_reports.length, 0);
  assert.equal(sent.length, 0);
});

test('every driver with data gets a saved report; only opted-in drivers are emailed, once', async () => {
  const t = data(), s = fakeSupabase(t, {[alice]: {email: 'alice@example.com', email_confirmed_at: '2026-10-01'}}), sent = [];
  const send = async (url, init) => { sent.push([url, init]); return {ok: true, json: async () => ({id: 'em_1'})}; };
  const h = weeklyReportHandler(s.client, env({WEEKLY_REPORT_SECRET: 's3cret', RESEND_API_KEY: 'k'}), W, send, NOW);
  const out = await (await call(h)).json();
  assert.equal(out.saved, 2);
  assert.equal(out.emailed, 1);
  assert.equal(t.weekly_driver_reports.length, 2);
  const a = t.weekly_driver_reports.find(r => r.user_id === alice);
  assert.equal(a.report.totals.gross, 42);
  assert.equal(a.report.surges.count, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 'https://api.resend.com/emails');
  const msg = JSON.parse(sent[0][1].body);
  assert.equal(msg.from, FROM);
  assert.match(FROM, /@mail\.homebasedrivers\.com>$/);
  assert.deepEqual(msg.to, ['alice@example.com']);
  assert.match(msg.html, /Homebase weekly report/);
  assert.equal(sent[0][1].headers['Idempotency-Key'], `weekly-${alice}-2026-11-23`);
  // A rerun the same morning sends nothing more.
  const again = await (await call(h)).json();
  assert.equal(again.emailed, 0);
  assert.equal(again.already_emailed, 1);
  assert.equal(sent.length, 1);
});

test('without a Resend key, or when sending fails, reports are still saved and nobody is marked emailed', async () => {
  const t = data(), s = fakeSupabase(t, {[alice]: {email: 'alice@example.com', email_confirmed_at: '2026-10-01'}});
  const noKey = await (await call(weeklyReportHandler(s.client, env({WEEKLY_REPORT_SECRET: 's3cret'}), W, undefined, NOW))).json();
  assert.equal(noKey.saved, 2);
  assert.equal(noKey.email_not_configured, 1);
  const failing = weeklyReportHandler(s.client, env({WEEKLY_REPORT_SECRET: 's3cret', RESEND_API_KEY: 'k'}), W, async () => ({ok: false, status: 500, json: async () => ({})}), NOW);
  const out = await (await call(failing)).json();
  assert.equal(out.email_failed, 1);
  assert.equal(t.weekly_driver_reports.find(r => r.user_id === alice).emailed_at, null, 'the next run can try again');
});

test('an unconfirmed email address is never sent to', async () => {
  const t = data(), s = fakeSupabase(t, {[alice]: {email: 'alice@example.com', email_confirmed_at: null}}), sent = [];
  const h = weeklyReportHandler(s.client, env({WEEKLY_REPORT_SECRET: 's3cret', RESEND_API_KEY: 'k'}), W, async (...a) => { sent.push(a); return {ok: true, json: async () => ({})}; }, NOW);
  const out = await (await call(h)).json();
  assert.equal(out.email_failed, 1);
  assert.equal(sent.length, 0);
});

test('the bundled server report code matches the app module', async () => {
  const {createRequire} = await import('node:module');
  const App = createRequire(import.meta.url)('../dist/homebase-weekly-report.js');
  assert.equal(W.VERSION, App.VERSION, 'run npm run build:weekly-function after changing the report');
  const input = W.fromCloud({earnings: data().earnings_records, surges: data().surge_observations});
  const a = App.build({...App.fromCloud({earnings: data().earnings_records, surges: data().surge_observations}), weekStart: '2026-11-23'});
  const b = W.build({...input, weekStart: '2026-11-23'});
  assert.deepEqual(b, a);
  assert.equal(W.emailHtml(b), App.emailHtml(a));
  const src = await readFile(new URL('../dist/homebase-weekly-report.js', import.meta.url), 'utf8');
  const bundle = await readFile(new URL('../supabase/functions/weekly-report/report.mjs', import.meta.url), 'utf8');
  assert.ok(bundle.length > src.length * 0.8, 'the bundle carries the whole report module');
});

// ---------- Database: privacy and one email per week ----------
let db;
before(async () => {
  db = new PGlite({extensions: {pgcrypto}});
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, phone_confirmed_at timestamptz, is_anonymous boolean default false);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
    grant usage on schema auth to anon, authenticated, service_role; grant execute on function auth.uid() to anon, authenticated, service_role;`);
  for (const f of (await readdir(new URL('../supabase/migrations/', import.meta.url))).filter(f => f.endsWith('.sql')).sort()) await db.exec(await readFile(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8'));
  await db.query('insert into auth.users(id) values ($1),($2)', [alice, bob]);
});
after(async () => { await db?.close(); });
async function as(role, id, fn) {
  await db.exec(`set role ${role}`); await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id || '']);
  try { return await fn(); } finally { await db.exec('reset role'); }
}

test('the weekly email is off until the driver turns it on, and only for their own account', async () => {
  await as('authenticated', alice, async () => {
    assert.equal((await db.query('select * from public.weekly_report_prefs')).rows.length, 0);
    const on = (await db.query('select public.set_weekly_report_email(true) as r')).rows[0].r;
    assert.equal(on.email_opt_in, true);
    await assert.rejects(db.query('insert into public.weekly_report_prefs(user_id,email_opt_in) values ($1,true)', [bob]), {code: '42501'});
    await assert.rejects(db.query('update public.weekly_report_prefs set user_id=$1', [bob]), {code: '42501'});
  });
  await as('authenticated', bob, async () => assert.equal((await db.query('select * from public.weekly_report_prefs')).rows.length, 0));
  await as('anon', null, async () => { await assert.rejects(db.query('select public.set_weekly_report_email(true)'), {code: '42501'}); });
});

test('drivers read only their own saved reports and cannot write or claim them', async () => {
  await db.query("insert into public.weekly_driver_reports(user_id,week_start,report) values ($1,'2026-11-23','{\"totals\":{}}'),($2,'2026-11-23','{\"totals\":{}}')", [alice, bob]);
  await assert.rejects(db.query("insert into public.weekly_driver_reports(user_id,week_start,report) values ($1,'2026-11-24','{}')", [alice]), {code: '23514'}, 'weeks start on Monday');
  await as('authenticated', alice, async () => {
    assert.equal((await db.query('select * from public.weekly_driver_reports')).rows.length, 1);
    await assert.rejects(db.query("insert into public.weekly_driver_reports(user_id,week_start,report) values ($1,'2026-11-30','{}')", [alice]), {code: '42501'});
    await assert.rejects(db.query("update public.weekly_driver_reports set emailed_at=now()"), {code: '42501'});
    await assert.rejects(db.query("select public.claim_weekly_report_email($1,'2026-11-23')", [alice]), {code: '42501'});
  });
  // The server claims an email once; a second claim gets nothing.
  assert.equal((await db.query("select public.claim_weekly_report_email($1,'2026-11-23') as c", [alice])).rows[0].c, true);
  assert.equal((await db.query("select public.claim_weekly_report_email($1,'2026-11-23') as c", [alice])).rows[0].c, null);
});

test('clearing cloud data removes weekly reports and the email choice', async () => {
  await as('authenticated', alice, async () => {
    await db.query('select public.delete_my_home_base_data()');
    assert.equal((await db.query('select * from public.weekly_driver_reports')).rows.length, 0);
    assert.equal((await db.query('select * from public.weekly_report_prefs')).rows.length, 0);
  });
  assert.equal((await db.query('select * from public.weekly_driver_reports where user_id=$1', [bob])).rows.length, 1);
});
