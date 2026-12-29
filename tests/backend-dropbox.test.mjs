import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

// Automatic screenshots, run on real PostgreSQL with Supabase's default grants.
const alice = '10000000-0000-4000-8000-000000000001', bob = '10000000-0000-4000-8000-000000000002';
let db;
async function as(role, user, fn) {
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user || '']);
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const rows = async (sql, args) => (await db.query(sql, args)).rows;
const claim = async u => (await rows('select public.claim_dropbox_run($1) r', [u]))[0].r;
const finish = async u => (await rows('select public.finish_dropbox_run($1, null) r', [u]))[0].r;
before(async () => {
  db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, phone_confirmed_at timestamptz, is_anonymous boolean default false);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on function auth.uid() to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;`);
  const dir = new URL('../supabase/migrations/', import.meta.url);
  for (const f of (await readdir(dir)).filter(f => f.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(f, dir), 'utf8'));
  await db.query('insert into auth.users(id) values ($1),($2)', [alice, bob]);
  await as('service_role', null, async () => {
    for (const [u, a] of [[alice, 'dbid:alice'], [bob, 'dbid:bobby']]) {
      await db.query('insert into public.dropbox_links(user_id,account_id,token_cipher) values ($1,$2,$3)', [u, a, 'v1.sealed-sealed-sealed']);
      await db.query("insert into public.dropbox_shots(user_id,file_id,content_hash,name,modified_at,status,reading) values ($1,'id:1','h1','a.png',now(),'read','{\"screen\":\"day_total\"}')", [u]);
    }
  });
});
after(async () => { await db?.close(); });

test('a driver can read neither the token nor the readings, and cannot write or reach the server calls', async () => {
  await as('authenticated', alice, async () => {
    for (const sql of ['select token_cipher from public.dropbox_links', 'select * from public.dropbox_links', 'select reading from public.dropbox_shots', 'select ticket_hash from public.dropbox_signins',
      "update public.dropbox_links set status='connected'", "insert into public.dropbox_shots(user_id,file_id,content_hash,name,modified_at) values (auth.uid(),'x','x','x',now())", `select public.claim_dropbox_run('${alice}')`, `select public.finish_dropbox_run('${alice}')`])
      await assert.rejects(db.query(sql), { code: '42501' }, sql);
    assert.deepEqual(await rows('select user_id from public.dropbox_links'), [{ user_id: alice }]);
  });
  await as('anon', null, async () => { await assert.rejects(db.query('select user_id from public.dropbox_links'), { code: '42501' }); await assert.rejects(db.query(`select public.claim_dropbox_run('${alice}')`), { code: '42501' }); });
});

test('one reader at a time, and a change during a run asks for another', async () => {
  await as('service_role', null, async () => {
    const run = await claim(alice); assert.equal(run.account_id, 'dbid:alice');
    assert.equal(await claim(alice), null); assert.equal(await finish(alice), true);
    assert.ok(await claim(alice)); assert.equal(await finish(alice), false);
    // A run that died gives the folder back after its time is up.
    assert.ok(await claim(alice)); await db.query("update public.dropbox_links set busy_until = now() - interval '1 second' where user_id=$1", [alice]);
    assert.ok(await claim(alice)); await finish(alice);
    await db.query("update public.dropbox_links set status='reconnect' where user_id=$1", [alice]); assert.equal(await claim(alice), null);
    await db.query("update public.dropbox_links set status='connected' where user_id=$1", [alice]);
    await assert.rejects(db.query("insert into public.dropbox_shots(user_id,file_id,content_hash,name,modified_at) values ($1,'id:2','h1','b.png',now())", [alice]), { code: '23505' });
    await assert.rejects(db.query("update public.dropbox_links set account_id='dbid:bobby' where user_id=$1", [alice]), { code: '23505' });
  });
});

test('the miles log: a driver sees, adds and removes only their own readings', async () => {
  const add = "insert into public.odometer_readings(reading_id,read_at,odometer) values ('r1','2026-06-09T13:00:00Z',50000)";
  for (const u of [alice, bob]) await as('authenticated', u, () => db.query(add));
  await as('authenticated', alice, async () => {
    assert.deepEqual((await rows('select user_id from public.odometer_readings')).map(r => r.user_id), [alice]);
    await assert.rejects(db.query("insert into public.odometer_readings(user_id,reading_id,read_at,odometer) values ($1,'x',now(),1)", [bob]), { code: '42501' });
    await assert.rejects(db.query('update public.odometer_readings set odometer=1'), { code: '42501' });
    await assert.rejects(db.query("insert into public.odometer_readings(reading_id,read_at,odometer) values ('r2',now(),0)"), { code: '23514' });
    await db.query('delete from public.odometer_readings');
    await db.query(add);
  });
  await as('anon', null, () => assert.rejects(db.query('select * from public.odometer_readings'), { code: '42501' }));
  assert.equal((await rows('select 1 from public.odometer_readings')).length, 2);
});

test('clearing cloud data forgets the connection and its readings, for that driver only', async () => {
  await as('authenticated', alice, async () => { await db.query('select public.delete_my_home_base_data()'); });
  assert.deepEqual(await rows('select user_id from public.dropbox_links union all select user_id from public.dropbox_shots'), [{ user_id: bob }, { user_id: bob }]);
  assert.deepEqual(await rows('select user_id from public.odometer_readings'), [{ user_id: bob }]);
  await db.query('delete from auth.users where id=$1', [bob]);
  assert.equal((await rows('select 1 from public.dropbox_shots')).length, 0);
});
