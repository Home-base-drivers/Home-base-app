import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { makeHomeBaseAgent, memoryLines, cleanMemories } from '../supabase/functions/dispatch/agent.mjs';
import { claudeJson } from '../supabase/functions/dispatch/claude.mjs';

// Made-up driver records, shaped like the ones loaded by hand on Oct 16.
const RECOVERED = { memory_key: 'recovered_preferences', memory_type: 'preference', confidence: .95, content: {
  review: { githubMain: 'a'.repeat(40), planningFiles: ['One-Long-File-Name.json', 'Another_Long_File_Name.docx', 'A_Third_Long_File_Name.xlsx'], updatesReviewed: ['PR1 first', 'PR2 second'], imagesChecked: 332, imagesWithLittleText: 6, originalFound: false },
  confirmed: { platforms: ['Uber', 'Empower'], platformStrategy: 'Uber for volume, Empower for paid trips toward home', diamondPriority: true },
  exclusions: ['Do not turn one good week into a weekly goal.'], unverified: ['Maximum radius'] } };

const answerReply = text => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });
const learnReply = input => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't', name: 'save_memories', input }] });
function setup(replies, extra = {}) {
  const calls = [], saved = [], notes = [], reports = []; let id = 0;
  const agent = makeHomeBaseAgent({ provider: 'anthropic', apiKey: 'k', model: 'claude-haiku-5-5', fastModel: 'claude-haiku-5-5',
    fetchImpl: async (url, init) => { calls.push(JSON.parse(init.body)); const r = replies.shift(); return new Response(JSON.stringify(r.body || r), { status: r.status || 200, headers: { 'request-id': 'req_1' } }); },
    loadMemory: async () => [], loadTurns: async () => [], saveTurn: async () => ++id, upsertMemories: async (u, m) => { saved.push(...m); },
    noteLearning: async (u, turn, context) => { notes.push({ u, turn, context }); }, reportLearning: o => reports.push(o), ...extra });
  return { agent, calls, saved, notes, reports };
}

test('records loaded by hand reach the AI in plain words, what the driver confirmed first', async () => {
  const line = memoryLines([RECOVERED]);
  assert.match(line, /^- \[preference\] recovered_preferences: confirmed: \(platforms: Uber, Empower; platform strategy: Uber for volume, Empower for paid trips toward home; diamond priority: true\)/);
  assert.match(line, /Do not turn one good week into a weekly goal/);
  assert.doesNotMatch(line, /github|planning|unverified|Maximum radius|[{}"]/i, 'record-keeping notes stay out');
  assert.match(memoryLines([{ memory_key: 'goal', memory_type: 'goal', content: { summary: 'Wants $300 a day' }, confidence: .8 }]), /^- \[goal\] goal: Wants \$300 a day \(confidence 0\.80\)$/);
  const s = setup([answerReply('Uber first.'), learnReply({ memories: [], forget: [] })], { loadMemory: async () => [RECOVERED] });
  await s.agent({ userId: 'u1', utterance: 'Which app tonight?', channel: 'chat' });
  assert.match(s.calls[0].system, /platforms: Uber, Empower/); assert.match(s.calls[1].messages[0].content, /platforms: Uber, Empower/);
});

test('a lasting preference is saved; a question with nothing lasting is recorded as nothing to save', async () => {
  const s = setup([answerReply('Got it.'), learnReply({ memories: [{ key: 'max_trip_minutes', type: 'constraint', summary: 'No trips over 30 minutes', confidence: .9 }], forget: [] })]);
  await s.agent({ userId: 'u1', utterance: 'Never send me on trips over 30 minutes', channel: 'chat', clientRequestId: 'r1' });
  assert.deepEqual(s.saved, [{ key: 'max_trip_minutes', type: 'constraint', summary: 'No trips over 30 minutes', confidence: .9 }]);
  assert.deepEqual(s.reports, [{ status: 'saved', saved: 1, failed: 0, forgotten: 0 }]);
  assert.deepEqual(s.notes, [{ u: 'u1', turn: 2, context: { channel: 'chat', clientRequestId: 'r1', learning: s.reports[0] } }], 'noted on the assistant turn, keeping the request ID that reply recovery needs');
  const q = setup([answerReply('Dry tonight.'), learnReply({ memories: [], forget: [] })]);
  await q.agent({ userId: 'u1', utterance: 'What is the weather', channel: 'voice' });
  assert.equal(q.reports[0].status, 'nothing'); assert.equal(q.saved.length, 0);
});

test('a refused learning call still answers the driver, and the reason is recorded without what was said', async () => {
  const s = setup([answerReply('Head downtown.'), { status: 400, body: { type: 'error', error: { type: 'invalid_request_error', message: 'secret provider text' } } }]);
  const r = await s.agent({ userId: 'u1', utterance: 'I hate the airport queue', channel: 'voice' });
  assert.equal(r.answer, 'Head downtown.');
  assert.deepEqual(s.reports[0], { status: 'failed', saved: 0, failed: 0, forgotten: 0, code: 'ai_provider_error', provider_status: 400, provider_code: 'invalid_request_error', provider_stage: 'memory', provider_request_id: 'req_1' });
  assert.equal(s.notes[0].context.learning.status, 'failed');
  assert.doesNotMatch(JSON.stringify([s.reports, s.notes]), /airport|secret|downtown/i);
  const down = setup([answerReply('Ok.'), learnReply({ memories: [], forget: [] })], { noteLearning: async () => { throw Error('db down'); } });
  assert.equal((await down.agent({ userId: 'u1', utterance: 'hi', channel: 'chat' })).answer, 'Ok.');
});

test('one bad item never costs the driver the others, and a hand-loaded record is never replaced', async () => {
  assert.deepEqual(cleanMemories([{ type: 'goal', summary: 'cut off' }, { key: 'a', type: 'habit', summary: 'Starts at 4 PM' }, { key: 'b' }, null, { key: 'recovered_preferences', type: 'preference', summary: 'Also drives Lyft', confidence: 4 }], [RECOVERED]),
    [{ key: 'a', type: 'fact', summary: 'Starts at 4 PM', confidence: .7 }, { key: 'recovered_preferences_update', type: 'preference', summary: 'Also drives Lyft', confidence: 1 }]);
  const kept = [];
  const s = setup([answerReply('Ok.'), learnReply({ memories: [{ key: 'one', type: 'fact', summary: 'First', confidence: .8 }, { key: 'two', type: 'fact', summary: 'Second', confidence: .8 }] })],
    { upsertMemories: async (u, [m]) => { if (m.key === 'one') throw Object.assign(Error('no'), { code: '23514' }); kept.push(m.key); } });
  await s.agent({ userId: 'u1', utterance: 'two things', channel: 'chat' });
  assert.deepEqual(kept, ['two']); assert.deepEqual(s.reports[0], { status: 'failed', saved: 1, failed: 1, forgotten: 0, code: '23514' });
});

test('models that refuse a forced tool call are asked instead, with room to think', async () => {
  const bodies = [], ask = model => claudeJson({ apiKey: 'k', model, system: 'S', user: 'U', name: 'save_memories', schema: { type: 'object' }, maxTokens: 600, stage: 'memory',
    fetchImpl: async (u, init) => { bodies.push(JSON.parse(init.body)); return new Response(JSON.stringify(learnReply({ ok: true }))); } });
  for (const model of ['claude-haiku-5-5', 'claude-haiku-4-5', 'claude-sonnet-5', 'claude-sonnet-4-6']) { await ask(model); assert.deepEqual(bodies.at(-1).tool_choice, { type: 'tool', name: 'save_memories' }, model); assert.equal(bodies.at(-1).max_tokens, 600); assert.equal(bodies.at(-1).output_config, undefined); }
  for (const model of ['claude-sonnet-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-fable-5-2']) { assert.deepEqual(await ask(model), { ok: true }); assert.deepEqual(bodies.at(-1).tool_choice, { type: 'auto' }, model); assert.equal(bodies.at(-1).max_tokens, 4096); assert.match(bodies.at(-1).system, /only by calling the save_memories tool/); }
});

test('against the real tables: the server saves a new memory, keeps the hand-loaded one, and the driver can read both', async () => {
  const { PGlite } = await import('@electric-sql/pglite'), { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');
  const db = new PGlite({ extensions: { pgcrypto } }), dir = new URL('../supabase/migrations/', import.meta.url), user = '10000000-0000-4000-8000-000000000001';
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, phone_confirmed_at timestamptz, is_anonymous boolean default false);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
    grant usage on schema auth to anon, authenticated, service_role; grant execute on function auth.uid() to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;`);
  for (const f of (await readdir(dir)).filter(f => f.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(f, dir), 'utf8'));
  await db.query('insert into auth.users(id) values ($1)', [user]);
  await db.query("insert into public.homebase_agent_memory(user_id,memory_key,memory_type,content,confidence,source) values ($1,$2,$3,$4,.95,'recovered')", [user, RECOVERED.memory_key, RECOVERED.memory_type, JSON.stringify(RECOVERED.content)]);
  // The same statements index.ts sends, as the service role.
  await db.exec('set role service_role');
  const s = setup([answerReply('Noted.'), learnReply({ memories: [{ key: 'max_trip_minutes', type: 'constraint', summary: 'No trips over 30 minutes', confidence: .9 }, { key: 'recovered_preferences', type: 'preference', summary: 'Also drives Lyft', confidence: .8 }], forget: [] })], {
    loadMemory: async () => (await db.query('select memory_key,memory_type,content,confidence,source,learned_at from public.homebase_agent_memory where active order by learned_at desc')).rows,
    saveTurn: async (u, c, role, content, context) => (await db.query('insert into public.homebase_agent_turns(user_id,conversation_id,role,content,context) values ($1,$2,$3,$4,$5) returning id', [u, c, role, content, JSON.stringify(context)])).rows[0].id,
    noteLearning: async (u, id, context) => { await db.query("update public.homebase_agent_turns set context=$1 where id=$2 and user_id=$3 and role='assistant'", [JSON.stringify(context), id, u]); },
    upsertMemories: async (u, [m]) => { await db.query("insert into public.homebase_agent_memory(user_id,memory_key,memory_type,content,confidence,source,active,learned_at) values ($1,$2,$3,$4,$5,'agent_learning',true,now()) on conflict (user_id,memory_key) do update set memory_type=excluded.memory_type,content=excluded.content,confidence=excluded.confidence,source=excluded.source,active=true,learned_at=excluded.learned_at", [u, m.key, m.type, JSON.stringify({ summary: m.summary }), m.confidence]); } });
  await s.agent({ userId: user, utterance: 'Never send me on trips over 30 minutes, and I do Lyft too', channel: 'chat', clientRequestId: 'r1' });
  await db.exec('reset role; set role authenticated'); await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  const rows = (await db.query('select memory_key, content, source from public.homebase_agent_memory order by id')).rows;
  assert.deepEqual(rows.map(r => r.memory_key), ['recovered_preferences', 'max_trip_minutes', 'recovered_preferences_update']);
  assert.deepEqual(rows[0].content, RECOVERED.content, 'the hand-loaded record is untouched');
  assert.deepEqual(rows[1], { memory_key: 'max_trip_minutes', content: { summary: 'No trips over 30 minutes' }, source: 'agent_learning' });
  const turn = (await db.query("select context from public.homebase_agent_turns where role='assistant'")).rows[0].context;
  assert.equal(turn.learning.status, 'saved'); assert.equal(turn.learning.saved, 2); assert.equal(turn.clientRequestId, 'r1');
  await db.close();
});
