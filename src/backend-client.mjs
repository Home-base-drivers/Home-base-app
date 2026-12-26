import { createClient } from '@supabase/supabase-js';

export const progressKeys = Object.freeze([
  'homeBaseDriverProfile', 'homeBaseCostPrefs', 'homeBaseAlertPrefs',
  'homeBaseProductPrefs', 'homeBaseMapUi', 'homeBaseEarningsView',
  'homeBaseShifts', 'homeBaseForecastSnapshots', 'homeBaseForecastAccuracy',
  // Earnings cards: goal pace, car-cost inputs, car expense rows (car/gas only)
  // and the Uber vs Empower inputs. Without these a new phone loses them.
  'homeBaseGoalPace', 'homeBaseCarCostInputs', 'homeBaseCarExpenses',
  'homeBaseCarExclude', 'homeBaseEmpowerCompare'
]);

export class CloudConflictError extends Error {
  constructor() {
    super('Saved progress changed on another device. Reload it before saving.');
    this.name = 'CloudConflictError';
  }
}


// Phone networks can leave an auth refresh or a request hanging forever (iOS
// suspends apps mid-request). Every AI call gets a deadline so the app always
// answers or says why instead of going silent.
export const AUTH_TIMEOUT_MS = 6000, DISPATCH_TIMEOUT_MS = 20000, AI_DISPATCH_TIMEOUT_MS = 60000;
const LONG_OPERATIONS = new Set(['agent', 'agent-result', 'chat', 'live-session', 'voice', 'translate']);
export function withTimeout(promise, ms, code, message) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(message || 'Timed out'), { code })), ms); })
  ]);
}
// The session the auth library saved on this phone, used only when the auth
// library itself stops answering. The server still verifies the token.
export function storedSession(storage, storageKey, now = Date.now()) {
  try {
    const raw = storage?.getItem?.(storageKey);
    const saved = raw ? JSON.parse(raw) : null;
    const session = saved?.currentSession || saved;
    if (!session?.access_token || !session?.user?.id || session.user.is_anonymous) return null;
    if (Number(session.expires_at) && Number(session.expires_at) * 1000 <= now + 30000) return null;
    return session;
  } catch { return null; }
}

function result(response) {
  if (response.error?.code === '40001') throw new CloudConflictError();
  if (response.error) throw response.error;
  return response.data;
}

export function progressSnapshot(storage) {
  const state = {};
  for (const key of progressKeys) {
    const raw = storage.getItem(key);
    if (raw !== null) state[key] = JSON.parse(raw);
  }
  // Never copy all localStorage: it can contain sessions, location, or secrets.
  return state;
}

const isPlainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const isBlank = value => value === null || value === undefined || value === '' ||
  (Array.isArray(value) && value.length === 0) || (isPlainObject(value) && Object.keys(value).length === 0);
const itemKey = item => isPlainObject(item) && (item.id ?? item.record_id ?? item.startedAt) !== undefined
  ? 'id:' + String(item.id ?? item.record_id ?? item.startedAt) : 'json:' + JSON.stringify(item);

// Combine one saved setting from the account (cloud) with the same setting on
// this device. Nothing filled in on either side is dropped: blanks never
// overwrite values, lists are combined without duplicates, and when both sides
// hold a different value the device wins because it is what the driver sees now.
export function mergeValue(cloud, device) {
  if (isBlank(device)) return isBlank(cloud) ? (device ?? cloud ?? null) : cloud;
  if (isBlank(cloud)) return device;
  if (Array.isArray(cloud) && Array.isArray(device)) {
    const seen = new Map();
    for (const item of [...cloud, ...device]) seen.set(itemKey(item), item);
    return [...seen.values()];
  }
  if (isPlainObject(cloud) && isPlainObject(device)) {
    const merged = { ...cloud };
    for (const [key, value] of Object.entries(device)) merged[key] = mergeValue(cloud[key], value);
    return merged;
  }
  return device;
}

export function mergeProgress(cloudState = {}, deviceState = {}) {
  const merged = {};
  for (const key of progressKeys) {
    const value = mergeValue(cloudState?.[key], deviceState?.[key]);
    if (value !== null && value !== undefined) merged[key] = value;
  }
  return merged;
}

// Driver-entered data that is worth asking about before adding it to an account.
export const driverDataKeys = Object.freeze(['homeBaseDriverProfile', 'homeBaseLedger', 'homeBaseTripRows',
  'homeBaseShifts', 'homeBaseCostPrefs', 'homeBaseDispatchState']);
export function deviceHasDriverData(storage) {
  return driverDataKeys.some(key => {
    try { const raw = storage.getItem(key); return raw !== null && !isBlank(JSON.parse(raw)); } catch { return false; }
  });
}

function finite(value, name, nullable = true) {
  if (value === null || value === undefined) {
    if (nullable) return null;
    throw new TypeError(`${name} is required.`);
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`Invalid ${name}.`);
  return value;
}

export function toEarningsRecord(row, { source = 'csv', market = 'Baltimore' } = {}) {
  if (!['csv', 'manual'].includes(source)) throw new TypeError('Only the backend can write provider earnings.');
  if (!row || typeof row.id !== 'string' || !row.id || row.id.length > 1024) throw new TypeError('A stable record ID is required.');
  if (typeof row.platform !== 'string' || !row.platform || row.platform.length > 60) throw new TypeError('A platform is required.');
  if (!['gross', 'payout'].includes(row.payType)) throw new TypeError('Gross earnings and payouts must be identified separately.');
  if (!['online', 'active', 'unknown'].includes(row.hoursType)) throw new TypeError('The hours type is required.');
  const precise = row.timePrecision === true;
  if (precise && !Number.isFinite(Date.parse(row.startedAt))) throw new TypeError('A precise record needs a valid timestamp.');
  if (row.date != null) {
    const parsed = new Date(row.date + 'T12:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== row.date) {
      throw new TypeError('Invalid earnings date.');
    }
  }
  const trips = finite(row.trips, 'trip count');
  if (trips !== null && !Number.isInteger(trips)) throw new TypeError('Trip count must be a whole number.');
  const hours = finite(row.hours, 'hours');
  if (hours !== null && (hours < 0 || hours > 744)) throw new TypeError('Invalid hours.');
  return {
    record_id: row.id, platform: row.platform, local_date: row.date ?? null,
    // Date-only exports remain date-only. A made-up noon is not a trip time.
    started_at: precise ? new Date(row.startedAt).toISOString() : null,
    time_precision: precise, amount: finite(row.earnings, 'earnings', false),
    currency: row.currency || 'USD', pay_type: row.payType,
    hours, hours_type: row.hoursType, miles: finite(row.miles, 'miles'),
    trip_count: trips, source, source_filename: row.filename ? String(row.filename).slice(0, 255) : null, market
  };
}

export function fromEarningsRecord(row) {
  return {
    id: row.record_id, platform: row.platform, date: row.local_date,
    startedAt: row.started_at, timePrecision: row.time_precision,
    earnings: Number(row.amount), currency: row.currency, payType: row.pay_type,
    hours: row.hours === null ? null : Number(row.hours), hoursType: row.hours_type,
    miles: row.miles === null ? null : Number(row.miles),
    trips: row.trip_count, filename: row.source_filename, source: row.source,
    cloudUpdatedAt: row.updated_at
  };
}

// Keys the browser writes about its own sync state. They live here so the
// account screen and the backup card describe the same thing.
export const SYNC_KEYS = Object.freeze({
  owner: 'homeBaseCloudOwner',
  version: 'homeBaseCloudVersion',
  enabled: 'homeBaseAutoCloud',
  syncedAt: 'homeBaseCloudSyncedAt',
  failedAt: 'homeBaseCloudFailedAt',
  failure: 'homeBaseCloudFailure'
});

function sinceLabel(then, now) {
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes <= 1 ? 'a minute ago' : minutes + ' minutes ago';
  const hours = Math.round(minutes / 60);
  if (hours < 36) return hours === 1 ? 'an hour ago' : hours + ' hours ago';
  return 'on ' + new Date(then).toLocaleDateString();
}

// One source of truth for what the driver is told about cloud saving. Returns a
// state rather than a sentence so each screen can word it for its own context,
// and never claims a save that did not finish: a failure newer than the last
// success keeps the state 'failed' until a later save succeeds.
export function syncStatus(storage, session = {}, now = Date.now()) {
  const read = key => { try { return storage?.getItem?.(key) ?? null; } catch { return null; } };
  const stamp = key => { const value = Number(read(key)); return Number.isFinite(value) && value > 0 ? value : null; };
  const owner = read(SYNC_KEYS.owner);
  const linked = !!owner && read(SYNC_KEYS.version) !== null;
  const enabled = read(SYNC_KEYS.enabled) === 'true';
  const syncedAt = stamp(SYNC_KEYS.syncedAt);
  const failedAt = stamp(SYNC_KEYS.failedAt);
  const failure = read(SYNC_KEYS.failure) || '';
  const base = { linked, enabled, syncedAt, lastSaved: syncedAt ? sinceLabel(syncedAt, now) : null };

  if (session.busy) return { ...base, state: 'syncing', detail: 'Saving to your account…' };
  if (!session.signedIn) return { ...base, state: 'signed-out', detail: 'Signed out. Records stay on this device.' };
  if (failedAt && (!syncedAt || failedAt > syncedAt)) return { ...base, state: 'failed',
    detail: failure === 'conflict'
      ? 'Not saved. Another device has newer records, and nothing was overwritten.'
      : 'The last save did not finish. Your device records were kept.' };
  if (!linked) return { ...base, state: 'disabled', detail: 'Not linked yet. Save or restore once to copy records to your account.' };
  if (!enabled) return { ...base, state: 'disabled', detail: 'Automatic saving is off, so this device is not copying records to your account.' };
  return { ...base, state: 'saved',
    detail: syncedAt ? 'Saved to your account ' + sinceLabel(syncedAt, now) + '.' : 'Saving to your account is on.' };
}

export function createHomeBaseBackend(client, options = {}) {
  const storage = options.storage || globalThis.localStorage;
  const signInError = () => Object.assign(new Error('Sign in to your Home Base account first.'), { code: 'sign_in' });
  // Local session check with a deadline; falls back to the saved token when the
  // auth library is stuck, and never blocks longer than AUTH_TIMEOUT_MS.
  async function session() {
    try {
      const { data, error } = await withTimeout(client.auth.getSession(), options.authTimeoutMs || AUTH_TIMEOUT_MS, 'auth_timeout');
      if (error) throw error;
      const current = data?.session;
      if (!current?.user?.id || current.user.is_anonymous) throw signInError();
      return { session: current, stuck: false };
    } catch (error) {
      if (error?.code !== 'auth_timeout') throw error;
      const saved = options.storageKey ? storedSession(storage, options.storageKey) : null;
      if (saved) return { session: saved, stuck: true };
      throw Object.assign(new Error('Home Base could not check your sign-in. Check your signal and try again.'), { code: 'auth_timeout' });
    }
  }
  async function user() {
    const data = result(await client.auth.getUser());
    if (!data?.user?.id || data.user.is_anonymous) throw new Error('Sign in to your Home Base account first.');
    return data.user;
  }
  return Object.freeze({
    async calendarSession() {
      const {data,error}=await client.auth.getSession();
      if(error)throw error;
      const session=data?.session;
      return session?.user?.id&&!session.user.is_anonymous?{owner:session.user.id,authorization:'Bearer '+session.access_token}:{owner:'device'};
    },
    onAuthChange(callback) {
      return client.auth.onAuthStateChange((event, session) => callback(event, session?.user || null));
    },
    async resetPassword(email, redirectTo) {
      return result(await client.auth.resetPasswordForEmail(email, { redirectTo }));
    },
    async updatePassword(password) {
      await user();
      return result(await client.auth.updateUser({ password }));
    },
    // One email code signs drivers in; with createAccount it also starts a new account.
    async sendSignInLink(email, redirectTo, { createAccount = false } = {}) {
      return result(await client.auth.signInWithOtp({ email,
        options: { emailRedirectTo: redirectTo, shouldCreateUser: !!createAccount } }));
    },
    async verifyEmailCode(email, code) {
      const token=String(code||'').trim();
      // Supabase lets the project choose a 6-10 digit email code; accept that range.
      if(!/^[0-9]{6,10}$/.test(token))throw new Error('Enter the code from your newest Home Base sign-in email.');
      const data=result(await client.auth.verifyOtp({email:String(email||'').trim(),token,type:'email'}));
      if(!data?.session||!data?.user?.id||data.user.is_anonymous)throw new Error('Sign-in could not be confirmed. Request a new code.');
      return data;
    },
    async signIn(email, password) {
      return result(await client.auth.signInWithPassword({ email, password }));
    },
    async signUp(email, password, redirectTo) {
      return result(await client.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo } }));
    },
    async resendConfirmation(email, redirectTo) {
      return result(await client.auth.resend({ type: 'signup', email,
        options: { emailRedirectTo: redirectTo } }));
    },
    async signOut() { result(await client.auth.signOut({ scope: 'global' })); },
    getUser: user,
    async ensureProfile() {
      const me = await user();
      result(await client.from('profiles').upsert({ id: me.id }, { onConflict: 'id', ignoreDuplicates: true }));
      return result(await client.from('profiles').select('*').eq('id', me.id).single());
    },
    async setBenchmarkConsent(consent) {
      if (typeof consent !== 'boolean') throw new TypeError('Choose whether to share benchmark data.');
      const me = await user();
      return result(await client.from('profiles').update({ benchmark_consent: consent }).eq('id', me.id).select('benchmark_consent').single());
    },
    async getProgress() {
      const me = await user();
      return result(await client.from('user_state').select('state,version,market,updated_at').eq('user_id', me.id).maybeSingle())
        || { state: {}, version: 0, market: 'Baltimore' };
    },
    async saveProgress(state, expectedVersion, market = 'Baltimore') {
      await user();
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new TypeError('Load saved progress before saving.');
      if (!state || typeof state !== 'object' || Array.isArray(state) || Object.keys(state).some(k => !progressKeys.includes(k))) {
        throw new TypeError('Unsupported saved progress.');
      }
      return result(await client.rpc('save_home_base_state', {
        p_state: state, p_expected_version: expectedVersion, p_market: market
      }));
    },
    async saveEarnings(rows, options) {
      await user();
      if (!Array.isArray(rows)) throw new TypeError('Choose earnings records to save.');
      // Validate the complete import before sending the first chunk.
      const records = rows.map(row => toEarningsRecord(row, options));
      if (new Set(records.map(r => r.record_id)).size !== records.length) throw new TypeError('Duplicate record IDs within this import.');
      const totals = { saved: 0, unchanged: 0, protected: 0, total: 0 };
      for (let i = 0; i < records.length; i += 500) {
        const batch = result(await client.rpc('upsert_home_base_earnings', { p_records: records.slice(i, i + 500) }));
        for (const key of Object.keys(totals)) totals[key] += batch[key];
      }
      // Chunks committed before a network failure are safe to retry with the same IDs.
      return totals;
    },
    async listEarnings({ offset = 0, limit = 500 } = {}) {
      const me = await user();
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new TypeError('Invalid earnings page.');
      const rows = result(await client.from('earnings_records').select('*').eq('user_id', me.id)
        .order('record_id').range(offset, offset + limit - 1));
      return rows.map(fromEarningsRecord);
    },
    // Private fuel log: the driver's own gas fill-ups, readable only by them.
    async saveFuelFills(rows) {
      const me = await user();
      if (!Array.isArray(rows) || rows.length > 500) throw new TypeError('Choose up to 500 fuel fills to save.');
      const records = rows.map(r => {
        if (!r || typeof r.fillId !== 'string' || !r.fillId || r.fillId.length > 128) throw new TypeError('Each fill needs an ID.');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.date || ''))) throw new TypeError('Each fill needs a date.');
        const cost = Number(r.totalCost);
        if (!Number.isFinite(cost) || cost < 0) throw new TypeError('Each fill needs a total cost.');
        const num = v => v === null || v === undefined || v === '' ? null : Number(v);
        return { user_id: me.id, fill_id: r.fillId, local_date: r.date, filled_at: r.filledAt || null, time_note: r.timeNote || null,
          gallons: num(r.gallons), total_cost: cost, price_per_gallon: num(r.pricePerGallon), odometer: num(r.odometer),
          full_tank: r.fullTank !== false, personal: r.personal === true,
          source: ['manual', 'screenshot', 'csv'].includes(r.source) ? r.source : 'manual', note: r.note ? String(r.note).slice(0, 255) : null };
      });
      if (new Set(records.map(r => r.fill_id)).size !== records.length) throw new TypeError('Duplicate fill IDs within this import.');
      return result(await client.from('fuel_fills').upsert(records, { onConflict: 'user_id,fill_id' }).select('fill_id'));
    },
    // Weekly report email: off until the driver turns it on. Only the server saves reports.
    async weeklyReportPrefs() {
      const me = await user();
      return result(await client.from('weekly_report_prefs').select('email_opt_in,timezone,updated_at').eq('user_id', me.id).maybeSingle())
        || { email_opt_in: false, timezone: 'America/New_York', updated_at: null };
    },
    async setWeeklyReportEmail(optIn, timezone = 'America/New_York') {
      await user();
      if (typeof optIn !== 'boolean') throw new TypeError('Choose whether to get the weekly email.');
      return result(await client.rpc('set_weekly_report_email', { p_opt_in: optIn, p_timezone: timezone }));
    },
    async listWeeklyReports({ limit = 12 } = {}) {
      const me = await user();
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 52) throw new TypeError('Invalid report count.');
      return result(await client.from('weekly_driver_reports').select('week_start,report,built_at,emailed_at').eq('user_id', me.id).order('week_start', { ascending: false }).limit(limit));
    },
    async listFuelFills() {
      const me = await user();
      const rows = [];
      for (let offset = 0; ; offset += 500) {
        const page = result(await client.from('fuel_fills').select('*').eq('user_id', me.id).order('local_date').order('fill_id').range(offset, offset + 499));
        rows.push(...page);
        if (page.length < 500) break;
      }
      return rows.map(r => ({ fillId: r.fill_id, date: r.local_date, filledAt: r.filled_at, timeNote: r.time_note,
        gallons: r.gallons === null ? null : Number(r.gallons), totalCost: Number(r.total_cost),
        pricePerGallon: r.price_per_gallon === null ? null : Number(r.price_per_gallon), odometer: r.odometer === null ? null : Number(r.odometer),
        fullTank: r.full_tank, personal: r.personal, source: r.source, note: r.note }));
    },
    async connections() {
      const me = await user();
      const rows = result(await client.from('account_connections').select('platform,provider,status,last_synced_at,last_error_code')
        .eq('user_id', me.id));
      return ['Uber', 'Lyft', 'Empower'].map(platform => rows.find(r => r.platform === platform)
        || { platform, status: 'not_configured', last_synced_at: null });
    },
    async privacy() {
      const me = await user();
      return result(await client.from('privacy_preferences').select('*').eq('user_id', me.id).maybeSingle())
        || { usage_analytics: false, model_improvement: false, benchmark_sharing: false };
    },
    async savePrivacy(choices) {
      const me = await user();
      const keys = ['usage_analytics', 'model_improvement', 'benchmark_sharing'];
      if (!choices || keys.some(k => typeof choices[k] !== 'boolean')) throw new TypeError('Choose your data preferences.');
      return result(await client.rpc('set_home_base_privacy', { p_usage: choices.usage_analytics,
        p_model: choices.model_improvement, p_benchmark: choices.benchmark_sharing }));
    },
    async usage(event, surface = 'app') {
      const me = await user();
      if (!['view_map','view_earnings','view_profile','view_support','view_alerts','recommendation_opened','navigation_started','csv_imported','shift_started','shift_completed','sponsor_clicked'].includes(event)) return;
      return result(await client.from('usage_events').insert({ user_id: me.id, event_name: event, surface }));
    },
    async recordPrediction(prediction) {
      const me = await user();
      return result(await client.from('model_predictions').upsert({ ...prediction, user_id: me.id },
        { onConflict: 'user_id,prediction_id', ignoreDuplicates: true }));
    },
    async observeShift(observation) {
      const me = await user();
      return result(await client.from('shift_observations').upsert({ ...observation, user_id: me.id },
        { onConflict: 'user_id,observation_id', ignoreDuplicates: true }));
    },
    async demandHistory() {
      const me = await user();
      return result(await client.from('shift_observations').select('area,observed_at,modeled_score,event_arrivals,event_exits').eq('user_id',me.id).order('observed_at',{ascending:false}).limit(1000));
    },
    async signedInUser() {
      try { return (await session()).session.user; }
      catch (error) { if (error?.code === 'sign_in' || error?.name === 'AuthSessionMissingError') return null; throw error; }
    },
    async evaluateDispatch(payload) {
      const { session: current, stuck } = await session();
      const long = LONG_OPERATIONS.has(payload?.operation), deadline = long ? (options.aiTimeoutMs || AI_DISPATCH_TIMEOUT_MS) : (options.dispatchTimeoutMs || DISPATCH_TIMEOUT_MS);
      const code = long ? 'ai_timeout' : 'dispatch_timeout', message = long ? 'Home Base AI timed out' : 'Home Base timed out';
      // When the auth library is stuck, call the function directly with the saved
      // token: the client's own fetch waits on the same stuck auth call.
      if (stuck && options.supabaseUrl && options.supabaseKey && typeof fetch === 'function') {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const request = fetch(options.supabaseUrl + '/functions/v1/dispatch', { method: 'POST', signal: controller?.signal,
          headers: { 'Content-Type': 'application/json', apikey: options.supabaseKey, Authorization: 'Bearer ' + current.access_token }, body: JSON.stringify(payload) })
          .then(async res => {
            const body = await res.json().catch(() => null);
            if (!res.ok) { const failure = new Error(typeof body?.error === 'string' ? body.error : 'Home Base AI could not answer.'); failure.code = typeof body?.code === 'string' ? body.code : (res.status === 401 ? 'sign_in' : 'dispatch_error'); failure.status = res.status; throw failure; }
            return body;
          });
        return withTimeout(request, deadline, code, message).catch(error => { controller?.abort(); throw error; });
      }
      const response = await withTimeout(client.functions.invoke('dispatch',{body:payload,headers:{Authorization:'Bearer '+current.access_token},timeout:deadline}), deadline + 2000, code, message);
      // A non-2xx Edge Function reply hides the server's reason behind a generic
      // message. Read the JSON body so the app can tell the driver what failed.
      if (response.error && response.error.context && typeof response.error.context.json === 'function') {
        let body = null;
        try { body = await response.error.context.clone().json(); } catch { body = null; }
        if (body && typeof body.error === 'string') {
          const failure = new Error(body.error);
          failure.code = typeof body.code === 'string' ? body.code : 'dispatch_error';
          failure.status = response.error.context.status;
          // Only allow bounded diagnostic identifiers, never copy the response
          // wholesale (or credentials) into the client error.
          if (typeof body.request_id === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(body.request_id)) failure.requestId = body.request_id;
          if (typeof body.provider_code === 'string' && /^[a-zA-Z0-9_.:-]{1,100}$/.test(body.provider_code)) failure.providerCode = body.provider_code;
          throw failure;
        }
      }
      return result(response);
    },
    async dispatchRegistry() {
      return {capabilities: result(await client.from('platform_capabilities').select('*')),
        serviceAreas: result(await client.from('platform_service_areas').select('*'))};
    },
    async getDispatchState() {
      const me = await user();
      return result(await client.from('driver_dispatch_state').select('settings,updated_at').eq('user_id',me.id).maybeSingle());
    },
    async saveDispatchState(settings) {
      const me = await user();
      // Never sync exact home, work or custom base coordinates through settings.
      const allowed = ['mode','goal','minimumHourly','minimumMile','maxDistance','maxShiftHours','acceptanceTarget','driverName','vehicle','diamond','paidRepositioning','weights','platforms','radioCue'];
      if (!settings || Object.keys(settings).some(k=>!allowed.includes(k))) throw Error('Unsupported dispatch settings.');
      return result(await client.from('driver_dispatch_state').upsert({user_id:me.id,settings,updated_at:new Date().toISOString()}));
    },
    async saveDispatchTrips(rows) {
      await user();
      if (!Array.isArray(rows) || rows.some(r=>!['manual','csv','screenshot'].includes(r.source))) throw Error('Provider imports require a server adapter.');
      const totals={added:0,duplicates:0,updated:0};
      for(let i=0;i<rows.length;i+=500){const batch=result(await client.rpc('ingest_dispatch_trips',{p_records:rows.slice(i,i+500)}));totals.added+=batch.added;totals.duplicates+=batch.duplicates;totals.updated+=batch.updated||0;}
      return totals;
    },
    // Surge readings from the driver's own screenshots. They only merge in: the same
    // app, minute and place is one reading, and nothing saved earlier is overwritten.
    async saveSurgeObservations(rows) {
      await user();
      if (!Array.isArray(rows) || rows.some(r=>!['uber','empower'].includes(r?.platform))) throw Error('Only Uber and Empower surge readings can be saved.');
      const totals={added:0,duplicates:0};
      for(let i=0;i<rows.length;i+=200){const batch=result(await client.rpc('add_surge_observations',{p_rows:rows.slice(i,i+200)}));totals.added+=batch.added;totals.duplicates+=batch.duplicates;}
      return totals;
    },
    async listSurgeObservations() {
      const me=await user(),rows=[];
      for(let offset=0;;offset+=1000){const page=result(await client.from('surge_observations').select('platform,captured_at,area,lat,lon,shown_usd,kind,market').eq('user_id',me.id).order('captured_at').range(offset,offset+999));rows.push(...page);if(page.length<1000)break;}
      return rows;
    },
    async listDispatchTrips() {
      const me=await user(),rows=[];
      for(let offset=0;;offset+=500){const page=result(await client.from('trip_rows').select('record_id,normalized').eq('user_id',me.id).not('record_id','is',null).order('id').range(offset,offset+499));rows.push(...page.map(r=>({...r.normalized,record_id:r.record_id})));if(page.length<500)break;}
      return rows;
    },
    async saveDispatchRecommendation(row) {
      const me=await user();
      return result(await client.from('dispatch_recommendations').upsert({...row,user_id:me.id},{onConflict:'user_id,recommendation_id'}));
    },
    async listDispatchRecommendations() {
      const me=await user();
      return result(await client.from('dispatch_recommendations').select('*').eq('user_id',me.id).order('recorded_at',{ascending:false}).limit(500));
    },
    async dataInventory() {
      const me = await user();
      const output = {};
      for (const table of ['privacy_preferences','consent_receipts','usage_events','model_predictions','shift_observations','subscriptions','driver_dispatch_state','dispatch_recommendations','trip_rows','user_calendar_sources','user_calendar_areas','fuel_fills','weekly_report_prefs','weekly_driver_reports']) {
        const rows = [];
        const order = {consent_receipts:'receipt_id',usage_events:'event_id',model_predictions:'prediction_id',shift_observations:'observation_id',dispatch_recommendations:'recommendation_id',trip_rows:'id',user_calendar_sources:'url',user_calendar_areas:'lat',fuel_fills:'fill_id',weekly_driver_reports:'week_start'}[table] || 'user_id';
        for (let offset = 0; ; offset += 500) {
          const page = result(await client.from(table).select('*').eq('user_id', me.id).order(order).range(offset, offset + 499));
          rows.push(...page);
          if (page.length < 500) break;
        }
        output[table] = rows;
      }
      return output;
    },
    // Subscriptions (Stripe). The server returns a checkout/portal link or the
    // plan status; plans change only after Stripe confirms payment to the server.
    async billing(payload) {
      await user();
      const response = await client.functions.invoke('billing', { body: payload });
      if (response.error && response.error.context && typeof response.error.context.json === 'function') {
        let body = null;
        try { body = await response.error.context.clone().json(); } catch { body = null; }
        if (body && typeof body.error === 'string') throw Object.assign(new Error(body.error), { code: typeof body.code === 'string' ? body.code : 'billing_error' });
      }
      return result(response);
    },
    async deleteAccount() {
      await user();
      return result(await client.functions.invoke('delete-account', { body: { confirmation: 'DELETE' } }));
    },
    async sponsors() {
      return result(await client.from('sponsor_campaigns').select('campaign_id,advertiser,headline,description,destination_url').limit(3));
    },
    async clearCloudData() {
      await user();
      result(await client.rpc('delete_my_home_base_data'));
      // This clears Home Base records; it does not delete the Auth identity.
    }
  });
}

export function connectHomeBase(config) {
  if (!config || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.supabaseUrl || '')
    || !/^sb_publishable_/.test(config.supabasePublishableKey || '')) {
    throw new Error('Home Base cloud accounts have not been configured.');
  }
  const client = createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'home-base-auth' }
  });
  return createHomeBaseBackend(client, { storageKey: 'home-base-auth', supabaseUrl: config.supabaseUrl, supabaseKey: config.supabasePublishableKey });
}
