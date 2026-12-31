import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

// Real PostgreSQL execution in WASM. Supabase's Auth role/UID contract is
// emulated here; live REST/Auth verification still runs after provisioning.
const alice = '10000000-0000-4000-8000-000000000001';
const bob = '10000000-0000-4000-8000-000000000002';
let db;
before(async () => {
  db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, phone_confirmed_at timestamptz, is_anonymous boolean default false);
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on function auth.uid() to anon, authenticated, service_role;
  `);
  const migrations = (await readdir(new URL('../supabase/migrations/', import.meta.url))).filter(f => f.endsWith('.sql')).sort();
  for (const migration of migrations) await db.exec(await readFile(new URL('../supabase/migrations/' + migration, import.meta.url), 'utf8'));
  await db.query('insert into auth.users values ($1),($2)', [alice, bob]);
});
after(async () => { await db?.close(); });

test('calendar history is private, ownership cannot change, and clear removes the registry',async()=>{
 const url='https://venue.example.org/events';
 await as('authenticated',alice,async()=>{
  await db.query('insert into public.user_calendar_sources(user_id,url,lat,lon,definition) values ($1,$2,39.25,-76.5,$3)',[alice,url,{name:'Venue',url}]);
  await db.query("insert into public.user_calendar_areas values ($1,39.25,-76.5,35,now(),'active')",[alice]);
  assert.equal((await db.query('select * from public.user_calendar_sources')).rows.length,1);
  await assert.rejects(db.query('update public.user_calendar_sources set user_id=$1',[bob]),{code:'42501'});
 });
 await as('authenticated',bob,async()=>{
  assert.equal((await db.query('select * from public.user_calendar_sources')).rows.length,0);
  assert.equal((await db.query('delete from public.user_calendar_sources returning *')).rows.length,0);
  await assert.rejects(db.query('insert into public.user_calendar_sources values ($1,$2,39.25,-76.5,$3)',[alice,url,{}]),{code:'42501'});
 });
 await as('anon',null,async()=>{await assert.rejects(db.query('select * from public.user_calendar_sources'),{code:'42501'});});
 await as('authenticated',alice,async()=>{await db.query('select public.delete_my_home_base_data()');assert.equal((await db.query('select * from public.user_calendar_sources')).rows.length,0);assert.equal((await db.query('select * from public.user_calendar_areas')).rows.length,0);});
});

test('demand context remains consent-gated, bounded and private',async()=>{
  await as('authenticated',alice,async()=>{
    await db.query('select public.set_home_base_privacy(false,true,false)');
    const sql=`insert into public.shift_observations(user_id,observation_id,shift_id,area,observed_at,modeled_score,event_arrivals,event_exits) values ($1,$2,$3,'Midtown',now(),$4,2,1)`;
    const args=[alice,'40000000-0000-4000-8000-000000000010','50000000-0000-4000-8000-000000000010'];
    await assert.rejects(db.query(sql,[...args,1.1]),{code:'23514'});
    await db.query(sql,[...args,.65]);
  });
  await as('authenticated',bob,async()=>assert.equal((await db.query('select * from public.shift_observations')).rows.length,0));
  await as('authenticated',alice,async()=>{
    await db.query('select public.set_home_base_privacy(false,false,false)');
    assert.equal((await db.query('select * from public.shift_observations')).rows.length,0);
  });
});

test('optional telemetry requires consent and is isolated from other drivers', async () => {
  await as('authenticated', alice, async () => {
    await assert.rejects(db.query("insert into public.usage_events(user_id,event_name,surface) values ($1,'view_map','map')",[alice]),{code:'42501'});
    await db.query('select public.set_home_base_privacy(true,true,false)');
    await db.query("insert into public.usage_events(user_id,event_name,surface,recorded_at) values ($1,'view_map','map','2000-01-01')",[alice]);
    const rows=(await db.query('select * from public.usage_events')).rows;
    assert.equal(rows.length,1);
    assert.ok(new Date(rows[0].recorded_at).getTime()>Date.now()-60000);
    await assert.rejects(db.query("insert into public.usage_events(user_id,event_name,surface) values ($1,'view_map','map')",[bob]),{code:'42501'});
    await assert.rejects(db.query("insert into public.consent_receipts(user_id,choices,policy_version) values ($1,'{}','forged')",[alice]),{code:'42501'});
    await assert.rejects(db.query("insert into public.subscriptions(user_id,plan,status) values ($1,'plus','active')",[alice]),{code:'42501'});
  });
  await as('authenticated',bob,async()=>assert.equal((await db.query('select * from public.usage_events')).rows.length,0));
});

test('predictions cannot be backfilled and consent withdrawal deletes optional history', async () => {
  await as('authenticated',alice,async()=>{
    await db.query('select public.set_home_base_privacy(true,true,false)');
    const sql=`insert into public.model_predictions(user_id,prediction_id,model_version,area,platform,horizon_minutes,forecast_for,gross_hourly_estimate,input_status)
      values ($1,$2,'test','Midtown','Uber',15,$3,30,'modeled')`;
    await assert.rejects(db.query(sql,[alice,'30000000-0000-4000-8000-000000000001','2000-01-01']),{code:'23514'});
    await db.query(sql,[alice,'30000000-0000-4000-8000-000000000002',new Date(Date.now()+15*60000).toISOString()]);
    await assert.rejects(db.query('update public.model_predictions set gross_hourly_estimate=100 where user_id=$1',[alice]),{code:'42501'});
    await db.query(`insert into public.shift_observations(user_id,observation_id,shift_id,area,observed_at) values ($1,$2,$3,'Midtown',now())`,
      [alice,'40000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001']);
    await db.query('select public.set_home_base_privacy(false,false,false)');
    for(const table of ['usage_events','model_predictions','shift_observations'])assert.equal((await db.query('select * from public.'+table)).rows.length,0);
    assert.ok((await db.query('select * from public.consent_receipts')).rows.length>=2);
    await assert.rejects(db.query(sql,[alice,'30000000-0000-4000-8000-000000000003',new Date(Date.now()+15*60000).toISOString()]),{code:'42501'});
  });
});

async function as(role, id, action) {
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id || '']);
  try { return await action(); } finally { await db.exec('reset role'); }
}
const row = (id, changes = {}) => ({
  record_id: id, platform: 'Uber', local_date: '2026-09-30', amount: 40,
  pay_type: 'gross', hours: 2, hours_type: 'online', source: 'csv', trip_count: 4, ...changes
});
const save = records => db.query('select public.upsert_home_base_earnings($1::jsonb) as result', [JSON.stringify(records)]);

test('anonymous clients cannot read private tables or invoke mutations', async () => {
  await as('anon', null, async () => {
    for (const table of ['profiles', 'user_state', 'progress_events', 'trip_uploads', 'trip_rows', 'earnings_records', 'account_connections']) {
      await assert.rejects(db.query(`select * from public.${table}`), { code: '42501' });
    }
    await assert.rejects(save([row('anon')]), { code: '42501' });
    await assert.rejects(db.query("select public.save_home_base_state('{}',0,'Baltimore')"), { code: '42501' });
    await assert.rejects(db.query('select public.delete_my_home_base_data()'), { code: '42501' });
  });
});

test('earnings are private per driver; a guessed driver ID cannot reassign rows', async () => {
  await as('authenticated', alice, () => save([row('private-a')]));
  await as('authenticated', bob, async () => {
    assert.equal((await db.query('select * from public.earnings_records')).rows.length, 0);
    await assert.rejects(db.query(`insert into public.earnings_records
      (user_id,record_id,platform,amount,pay_type,hours_type,source) values ($1,'bad','Uber',9,'gross','unknown','csv')`, [alice]), { code: '42501' });
  });
  await as('authenticated', alice, async () => {
    await assert.rejects(db.query('update public.earnings_records set user_id=$1 where record_id=$2', [bob, 'private-a']), { code: '42501' });
  });
});

test('repeat CSV imports are idempotent and a stable-ID correction updates one row', async () => {
  await as('authenticated', alice, async () => {
    assert.deepEqual((await save([row('repeat')])).rows[0].result, { saved: 1, unchanged: 0, protected: 0, total: 1 });
    assert.equal((await save([row('repeat')])).rows[0].result.unchanged, 1);
    assert.equal((await save([row('repeat', { amount: 45 })])).rows[0].result.saved, 1);
    const records = (await db.query("select amount from public.earnings_records where record_id='repeat'")).rows;
    assert.equal(records.length, 1);
    assert.equal(Number(records[0].amount), 45);
  });
});

test('typed delivery work, its late tip and its removal are all accepted beside older rows', async () => {
  const { entryRow, tipRow, voidRow, DELIVERY } = (await import('../dist/homebase-platforms.js')).default;
  const { toEarningsRecord } = await import('../src/backend-client.mjs');
  const now = Date.parse('2026-06-20T16:00:00Z');
  await as('authenticated', alice, async () => {
    await save([row('older-ride')]);
    const rows = DELIVERY.flatMap(app => { const e = entryRow({ platform: app.name, date: '2026-06-10', pay: 40, hours: 2, jobs: 3, miles: 12 }, { now }); return [e, tipRow(e, 5, now), voidRow(e, now)]; });
    const records = rows.map(r => toEarningsRecord(r, { source: 'manual' }));
    assert.equal((await save(records)).rows[0].result.saved, 15);
    assert.equal((await save(records)).rows[0].result.unchanged, 15);
    assert.equal((await db.query("select count(*)::int as n from public.earnings_records where record_id='older-ride'")).rows[0].n, 1);
  });
});

test('invalid import rows roll back the complete batch', async () => {
  await as('authenticated', alice, async () => {
    await assert.rejects(save([row('rollback-ok'), row('rollback-bad', { hours: -1 })]), { code: '23514' });
    assert.equal((await db.query("select * from public.earnings_records where record_id like 'rollback-%'")).rows.length, 0);
    await assert.rejects(save([row('duplicate'), row('duplicate')]), { code: '22023' });
    await assert.rejects(save([row('invalid-owner', { user_id: bob })]), { code: '22023' });
  });
});

test('a driver cannot fabricate a provider connection or verified provider record', async () => {
  await as('authenticated', alice, async () => {
    await assert.rejects(save([row('fake', { source: 'provider' })]), { code: '22023' });
    await assert.rejects(db.query(`insert into public.account_connections(user_id,platform,provider,status)
      values ($1,'Uber','argyle','connected')`, [alice]), { code: '42501' });
    await assert.rejects(db.query(`insert into public.earnings_records
      (user_id,record_id,platform,amount,pay_type,hours_type,source) values ($1,'fake-direct','Uber',9,'gross','unknown','provider')`, [alice]), { code: '42501' });
  });
});

test('server-managed records are visible only to their owner and CSVs cannot overwrite them', async () => {
  await as('service_role', null, () => db.query(`insert into public.earnings_records
    (user_id,record_id,platform,amount,pay_type,hours_type,source)
    values ($1,'provider:Uber:real','Uber',99,'gross','unknown','provider')`, [alice]));
  await as('authenticated', alice, async () => {
    const res = (await save([row('provider:Uber:real', { amount: 1 })])).rows[0].result;
    assert.equal(res.protected, 1);
    assert.equal(res.saved, 0);
    assert.equal(Number((await db.query("select amount from public.earnings_records where record_id='provider:Uber:real'")).rows[0].amount), 99);
  });
  await as('authenticated', bob, async () => {
    assert.equal((await db.query("select * from public.earnings_records where source='provider'")).rows.length, 0);
  });
});

test('progress detects a stale second device and preserves the newer saved version', async () => {
  await as('authenticated', alice, async () => {
    const first = (await db.query("select public.save_home_base_state($1,0,'Baltimore') as result", [JSON.stringify({ homeBaseMapUi: { heat: true } })])).rows[0].result;
    assert.equal(first.version, 1);
    const second = (await db.query("select public.save_home_base_state($1,1,'Baltimore') as result", [JSON.stringify({ homeBaseMapUi: { heat: false } })])).rows[0].result;
    assert.equal(second.version, 2);
    await assert.rejects(db.query("select public.save_home_base_state('{}',1,'Baltimore')"), { code: '40001' });
    await assert.rejects(db.query("select public.save_home_base_state('{\"access_token\":\"secret\"}',2,'Baltimore')"), { code: '22023' });
    const state = (await db.query('select state,version from public.user_state')).rows[0];
    assert.deepEqual(state.state, { homeBaseMapUi: { heat: false } });
    assert.equal(Number(state.version), 2);
  });
  await as('authenticated', bob, async () => {
    assert.equal((await db.query('select * from public.user_state')).rows.length, 0);
  });
});

test('a trip cannot be attached to another driver\'s upload', async () => {
  const upload = '90000000-0000-4000-8000-000000000001';
  await as('authenticated', bob, () => db.query(`insert into public.trip_uploads(id,user_id,filename,market)
    values ($1,$2,'bob.csv','Baltimore')`, [upload, bob]));
  await as('authenticated', alice, async () => {
    await assert.rejects(db.query(`insert into public.trip_rows(user_id,upload_id,market,gross_earnings)
      values ($1,$2,'Baltimore',10)`, [alice, upload]), { code: '23503' });
  });
});

test('benchmarks require consent, five users, twenty trips, and online hours', async () => {
  const date = (await db.query("select now()-interval '1 day' as t")).rows[0].t;
  const stamp = new Date(date).toISOString();
  const parts = (await db.query(`select extract(dow from $1::timestamptz at time zone 'America/New_York')::integer as day,
    extract(hour from $1::timestamptz at time zone 'America/New_York')::integer as hour`, [stamp])).rows[0];
  const users = Array.from({ length: 5 }, (_, i) => `20000000-0000-4000-8000-00000000000${i + 1}`);
  for (const [i, id] of users.entries()) {
    await db.query('insert into auth.users values ($1)', [id]);
    await as('authenticated', id, async () => {
      await db.query('insert into public.profiles(id,benchmark_consent) values ($1,$2)', [id, i < 4]);
      await save([row('benchmark', { local_date: null, started_at: stamp, time_precision: true, amount: 60, hours: 2 })]);
    });
  }
  const benchmark = () => db.query("select * from public.get_market_hourly_benchmark('Baltimore',$1,$2)", [parts.day, parts.hour]);
  await as('authenticated', alice, async () => assert.equal((await benchmark()).rows.length, 0));
  await as('authenticated', users[4], () => db.query('update public.profiles set benchmark_consent=true'));
  await as('authenticated', users[0], () => save([
    row('active-excluded', { started_at: stamp, time_precision: true, amount: 100000, hours: 1, hours_type: 'active' }),
    row('payout-excluded', { started_at: stamp, time_precision: true, amount: 100000, hours: 1, pay_type: 'payout' }),
    row('delivery-excluded', { started_at: stamp, time_precision: true, amount: 100000, hours: 1, platform: 'Uber Eats' })
  ]));
  await as('authenticated', alice, async () => {
    const data = (await benchmark()).rows[0];
    assert.equal(Number(data.gross_per_hour), 30);
    assert.equal(Number(data.contributing_users), 5);
    assert.equal(Number(data.trip_count), 20);
    assert.equal(Number(data.sample_hours), 10);
  });
});

test('cloud data deletion affects only the authenticated driver', async () => {
  await as('authenticated', bob, () => save([row('bob-kept')]));
  await as('authenticated', alice, () => db.query('select public.delete_my_home_base_data()'));
  await as('authenticated', alice, async () => assert.equal((await db.query('select * from public.earnings_records')).rows.length, 0));
  await as('authenticated', bob, async () => assert.equal((await db.query("select * from public.earnings_records where record_id='bob-kept'")).rows.length, 1));
});

test('cloud deletion cannot pretend a connected platform was revoked', async () => {
  await as('authenticated', bob, () => save([row('linked-kept')]));
  await as('service_role', null, () => db.query(`insert into public.account_connections
    (user_id,platform,provider,status) values ($1,'Uber','test-adapter','connected')`, [bob]));
  await as('authenticated', bob, async () => {
    await assert.rejects(db.query('select public.delete_my_home_base_data()'), { code: '55000' });
    await db.query('delete from public.account_connections');
    assert.equal((await db.query('select * from public.account_connections')).rows.length, 1);
    assert.equal((await db.query("select * from public.earnings_records where record_id='linked-kept'")).rows.length, 1);
  });
  await as('service_role', null, () => db.query("update public.account_connections set status='disconnected' where user_id=$1", [bob]));
  await as('authenticated', bob, async () => {
    await db.query('select public.delete_my_home_base_data()');
    assert.equal((await db.query('select * from public.account_connections')).rows.length, 0);
  });
});

test('all exposed tables have RLS; privileged benchmark code stays outside public', async () => {
  const tables = (await db.query(`select relname,relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r'`)).rows;
  assert.ok(tables.length >= 7);
  assert.ok(tables.every(r => r.relrowsecurity));
  const exposedDefiners = (await db.query(`select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prosecdef`)).rows;
  assert.deepEqual(exposedDefiners, []);
});

test('sponsorship is server-managed and only current approved inventory is public', async () => {
  await as('service_role', null, () => db.query(`insert into public.sponsor_campaigns(advertiser,headline,description,destination_url,active,starts_at,ends_at)
    values ('Synthetic sponsor','Active offer','Test only','https://example.com/offer',true,now()-interval '1 day',now()+interval '1 day'),
    ('Synthetic sponsor','Inactive offer','Test only','https://example.com/offer',false,now()-interval '1 day',now()+interval '1 day')`));
  await as('anon',null,async()=>assert.deepEqual((await db.query('select headline from public.sponsor_campaigns')).rows,[{headline:'Active offer'}]));
  await as('authenticated',alice,async()=>await assert.rejects(db.query("update public.sponsor_campaigns set active=true"),{code:'42501'}));
});

test('retention deletes old learning records while keeping fresh observations', async () => {
  await as('authenticated',alice,async()=>{
    await db.query('select public.set_home_base_privacy(true,true,false)');
    await db.query("insert into public.usage_events(user_id,event_name,surface) values ($1,'view_map','map')",[alice]);
    await assert.rejects(db.query('select private.prune_home_base_learning()'),{code:'42501'});
  });
  await db.query("update public.usage_events set recorded_at=now()-interval '91 days' where user_id=$1",[alice]);
  await as('authenticated',alice,()=>db.query("insert into public.usage_events(user_id,event_name,surface) values ($1,'view_profile','profile')",[alice]));
  await as('service_role',null,()=>db.query('select private.prune_home_base_learning()'));
  assert.deepEqual((await db.query('select event_name from public.usage_events where user_id=$1',[alice])).rows,[{event_name:'view_profile'}]);
});

test('dispatch trip ingestion deduplicates screenshot and CSV atomically and rejects provider claims',async()=>{
 const trip={record_id:'dispatch-1',platform:'Uber',source:'screenshot',completeness:'partial',confidence:.7,request_time:'2026-10-05T10:00:00-04:00',fare:24,tip:2,trip_time:30,trip_distance:17,origin:'Washington DC',destination:'Laurel',status:'completed'};
 await as('authenticated',alice,async()=>{
  const first=(await db.query('select public.ingest_dispatch_trips($1::jsonb) result',[JSON.stringify([trip])])).rows[0].result;assert.equal(first.added,1);
  const second=(await db.query('select public.ingest_dispatch_trips($1::jsonb) result',[JSON.stringify([{...trip,record_id:'different-id',source:'csv'}])])).rows[0].result;assert.equal(second.duplicates,1);
  const rows=(await db.query("select source,completeness,provenance from public.trip_rows where record_id='dispatch-1'")).rows;assert.equal(rows.length,1);assert.equal(rows[0].source,'csv');assert.equal(rows[0].completeness,'partial');
  await assert.rejects(db.query('select public.ingest_dispatch_trips($1::jsonb)',[JSON.stringify([{...trip,source:'provider'}])]),{code:'22023'});
 });
 await as('authenticated',bob,async()=>{assert.equal((await db.query("select * from public.trip_rows where record_id='dispatch-1'")).rows.length,0);});
});
test('capabilities are readable but cannot be forged by a driver',async()=>{
 await as('authenticated',alice,async()=>{const caps=(await db.query('select * from public.platform_capabilities')).rows;assert.equal(caps.length,21);assert.ok(caps.every(c=>!c.supported));await assert.rejects(db.query("update public.platform_capabilities set supported=true where platform='Uber'"),{code:'42501'});const areas=(await db.query("select * from public.platform_service_areas where platform='Empower'")).rows;assert.ok(areas[0].markets.includes('Northern Virginia'));assert.equal(areas[0].provenance,'USER-REPORTED');});
});
test('dispatch settings and outcomes are private and erased by the existing deletion flow',async()=>{
 await as('authenticated',alice,async()=>{await db.query("insert into public.driver_dispatch_state(user_id,settings) values($1,'{\"mode\":\"GET ME HOME\"}')",[alice]);await db.query("insert into public.dispatch_recommendations(user_id,recommendation_id,model_version,recommendation) values($1,'70000000-0000-4000-8000-000000000001','test','{\"action\":\"WAIT\"}')",[alice]);});
 await as('authenticated',bob,async()=>{assert.equal((await db.query('select * from public.driver_dispatch_state')).rows.length,0);assert.equal((await db.query('select * from public.dispatch_recommendations')).rows.length,0);});
 await as('authenticated',alice,async()=>{await db.query('select public.delete_my_home_base_data()');assert.equal((await db.query('select * from public.driver_dispatch_state')).rows.length,0);assert.equal((await db.query('select * from public.dispatch_recommendations')).rows.length,0);});
});
test('dispatch ingestion preserves stable identity across coordinate precision and fare revisions',async()=>{
 const trip={record_id:'coord-trip',platform:'Empower',source:'manual',completeness:'partial',confidence:.7,request_time:'2026-10-05T11:00:00-04:00',fare:24,tip:0,trip_time:30,trip_distance:17,pickup_location:[38.907001,-77.036001],dropoff_location:[39.099001,-76.848001],status:'completed'};
 await as('authenticated',bob,async()=>{
  await db.query('select public.ingest_dispatch_trips($1::jsonb)',[JSON.stringify([trip])]);
  const dup=(await db.query('select public.ingest_dispatch_trips($1::jsonb) result',[JSON.stringify([{...trip,record_id:'coord-copy',pickup_location:[38.907002,-77.036002],source:'csv'}])])).rows[0].result;assert.equal(dup.duplicates,1);assert.equal(dup.updated,1);
  const revision={...trip,source:'csv',fare:26,tip:3};
  const updated=(await db.query('select public.ingest_dispatch_trips($1::jsonb) result',[JSON.stringify([revision])])).rows[0].result;assert.equal(updated.updated,1);
  await db.query('select public.ingest_dispatch_trips($1::jsonb)',[JSON.stringify([{...revision,status:'offer',fare:1}])]);
  const rows=(await db.query("select gross_earnings,normalized from public.trip_rows where record_id='coord-trip'")).rows;assert.equal(rows.length,1);assert.equal(Number(rows[0].gross_earnings),29);assert.equal(rows[0].normalized.status,'completed');
  await assert.rejects(db.query('select public.ingest_dispatch_trips($1::jsonb)',[JSON.stringify([{...trip,record_id:'negative-trip',trip_time:-5}])]),{code:'22023'});
  await assert.rejects(db.query('select public.ingest_dispatch_trips($1::jsonb)',[JSON.stringify([{...trip,record_id:'bad-coordinate',pickup_location:[91,0]}])]),{code:'22023'});
 });
});

test('GPT Live minutes: free is refused, paid is metered from server time and capped',async()=>{
 const asAlice=sql=>as('authenticated',alice,()=>db.query(sql[0],sql[1]||[]));
 const admin=(q,p=[])=>as('service_role',null,()=>db.query(q,p));
 const one=async(q,p=[])=>Object.values((await as('authenticated',alice,()=>db.query(q,p))).rows[0])[0];
 assert.equal((await one('select public.my_ai_allowance()')).plan,'free');
 await assert.rejects(asAlice(['select public.start_voice_session()']),/plan_required/);
 await assert.rejects(asAlice(["select public.set_ai_plan($1,'pro','self')",[alice]]),{code:'42501'},'drivers cannot give themselves a plan');
 await assert.rejects(asAlice(["insert into public.ai_entitlements(user_id,plan) values ($1,'pro')",[alice]]),{code:'42501'});
 await admin("select public.set_ai_plan($1,'plus','test')",[alice]);
 await assert.rejects(asAlice(['select public.start_voice_session()']),/plan_required/,'GPT voices are Pro only');
 await admin("select public.set_ai_plan($1,'pro','test')",[alice]);
 const s=await one('select public.start_voice_session()');
 assert.equal(s.plan,'pro');assert.equal(s.max_seconds,15600);
 await admin("update public.voice_sessions set started_at=now()-interval '600 seconds', last_seen_at=now() where id=$1",[s.session_id]);
 const end=await one("select public.end_voice_session($1,'ended')",[s.session_id]);
 assert.ok(end.used_seconds>=600&&end.used_seconds<=602,String(end.used_seconds));assert.equal(end.remaining_seconds,15600-end.used_seconds);
 // A crashed phone stops counting 45 s after its last heartbeat.
 const s2=await one('select public.start_voice_session()');
 await admin("update public.voice_sessions set started_at=now()-interval '3000 seconds', last_seen_at=now()-interval '2900 seconds' where id=$1",[s2.session_id]);
 const a=await one('select public.my_ai_allowance()');
 assert.ok(a.used_seconds>=745&&a.used_seconds<=747,String(a.used_seconds));
 const failed=await one('select public.start_voice_session()');
 const after=await one("select public.end_voice_session($1,'failed')",[failed.session_id]);
 assert.equal(after.used_seconds,a.used_seconds,'a session that never connected is free');
 await admin("update public.voice_sessions set billed_seconds=15600 where user_id=$1 and end_reason='ended'",[alice]);
 await assert.rejects(asAlice(['select public.start_voice_session()']),/voice_minutes_used_up/);
 await admin("select public.set_ai_plan($1,'pro','test',null,6000,(date_trunc('month', now() at time zone 'America/New_York'))::date)",[alice]);
 const s3=await one('select public.start_voice_session()');assert.ok(s3.max_seconds>=5800&&s3.max_seconds<=6000,String(s3.max_seconds));
 assert.equal((await as('authenticated',bob,()=>db.query('select * from public.voice_sessions'))).rows.length,0,'sessions are private');
});

test('Claude message allowances: finite per plan, counted by the server, and no way to reset them without paying',async()=>{
 const admin=(q,p=[])=>as('service_role',null,()=>db.query(q,p)),root=(q,p=[])=>db.query(q,p);
 const claim=async(user,op='agent',image=false)=>(await admin('select public.claim_ai_usage($1,$2,$3) r',[user,op,image])).rows[0].r;
 const carol='10000000-0000-4000-8000-000000000003',carol2='10000000-0000-4000-8000-000000000004',dave='10000000-0000-4000-8000-000000000005';
 await root("insert into auth.users(id,email,email_confirmed_at) values ($1,'Carol.Driver+hb@gmail.com',now()),($2,'caroldriver@googlemail.com',now()),($3,'dave@example.com',null)",[carol,carol2,dave]);
 const limits=(await admin('select plan,daily_messages,monthly_messages,daily_images,included_voice_seconds from public.ai_plan_limits order by plan')).rows;
 for(const l of limits){assert.ok(l.daily_messages>0&&l.daily_messages<=l.monthly_messages,l.plan+' has a finite daily limit');assert.ok(l.monthly_messages<20000);}
 assert.deepEqual(limits.filter(l=>l.included_voice_seconds>0).map(l=>l.plan),['pro'],'GPT voice minutes are Pro only');
 await assert.rejects(admin("update public.ai_plan_limits set daily_messages=999999 where plan='pro'"),/ai_plan_limits_finite/,'never unlimited');
 // Unconfirmed sign-ups get no Claude messages.
 await assert.rejects(claim(dave),/email_unconfirmed/);
 // Drivers cannot record, erase, or give back their own usage.
 await assert.rejects(as('authenticated',carol,()=>db.query("select public.claim_ai_usage($1,'agent',false)",[carol])),{code:'42501'});
 const first=await claim(carol);assert.equal(first.plan,'free');assert.equal(first.web_searches,1);
 await assert.rejects(as('authenticated',carol,()=>db.query('select public.release_ai_usage($1,$2)',[first.usage_id,carol])),{code:'42501'});
 await assert.rejects(as('authenticated',carol,()=>db.query('delete from public.ai_usage')),{code:'42501'});
 await assert.rejects(as('authenticated',carol,()=>db.query('update public.ai_usage set released_at=now()')),{code:'42501'});
 assert.equal((await as('authenticated',carol,()=>db.query('select * from public.ai_usage'))).rows.length,1,'drivers can see their own usage');
 // Free daily limit (10), shared by a second account on the same Gmail address (dots and +tags ignored).
 for(let i=1;i<9;i++)await claim(carol);
 const last=await claim(carol2);assert.equal(last.messages_left_today,0);
 await assert.rejects(claim(carol2),/daily_messages_used_up/,'a second account on the same email shares the limit');
 // Deleting the account (and its chat history) does not reset usage.
 await root('delete from auth.users where id=$1',[carol]);
 await root("insert into auth.users(id,email,email_confirmed_at) values ($1,'carol.driver@gmail.com',now())",[carol]);
 await assert.rejects(claim(carol),/daily_messages_used_up/);
 // A refused provider request can be given back once, by the server only.
 assert.equal((await admin('select public.release_ai_usage($1,$2) r',[first.usage_id,carol])).rows[0].r,true);
 assert.equal((await admin('select public.release_ai_usage($1,$2) r',[first.usage_id,carol])).rows[0].r,false,'only once');
 const back=await claim(carol);assert.equal(back.messages_left_today,0);
 // Screenshots have their own daily limit on paid plans.
 await admin("select public.set_ai_plan($1,'plus','test')",[dave]);await root('update auth.users set email_confirmed_at=now() where id=$1',[dave]);
 for(let i=0;i<10;i++)await claim(dave,'agent',true);
 await assert.rejects(claim(dave,'agent',true),/daily_images_used_up/);
 const text=await claim(dave);assert.equal(text.plan,'plus');assert.equal(text.web_searches,2);
 // The Free pool caps total Free usage no matter how many accounts exist.
 await admin("update public.ai_plan_limits set pool_daily_messages=(select count(*) from public.ai_usage where plan='free' and released_at is null) where plan='free'");
 const eve='10000000-0000-4000-8000-000000000006';await root("insert into auth.users(id,email,email_confirmed_at) values ($1,'eve@example.com',now())",[eve]);
 await assert.rejects(claim(eve),/free_pool_used_up/);
 await admin("update public.ai_plan_limits set pool_daily_messages=1500 where plan='free'");
 const allowance=(await as('authenticated',dave,()=>db.query('select public.my_ai_allowance() a'))).rows[0].a;
 assert.equal(allowance.plan,'plus');assert.equal(allowance.gpt_voice,false);assert.equal(allowance.daily_messages,50);assert.equal(allowance.messages_today,11);assert.equal(allowance.images_today,10);
});
