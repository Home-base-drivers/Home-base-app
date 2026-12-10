// Dec 10: two typed questions reached Home Base AI and the server answered both
// (in 9 and 15 seconds), but the answers never showed on the phone. A reply the
// phone drops (app reloading for an update, iOS pausing the app mid-request, a
// signal drop) must not lose an answer the server already finished: the phone
// notes each question until its answer is shown and reads a missed answer back
// from the conversation the server saved.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHomeBaseBackend } from '../src/backend-client.mjs';

const user = { id: 'driver-1' };
const hang = () => new Promise(() => {});

function memoryStorage(seed = {}) {
  const data = { ...seed };
  return { data, getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: k => { delete data[k]; } };
}

function loadAgentClient({ backend, storage = memoryStorage(), chat = null, copilot = null }) {
  const logged = [], listeners = {};
  const ctx = {
    localStorage: storage, navigator: { language: 'en-US' }, console, setTimeout, clearTimeout, Promise, Date, JSON, Event: class { constructor(type) { this.type = type; } },
    document: { getElementById: () => null, visibilityState: 'visible', addEventListener: (type, fn) => { listeners[type] = fn; }, dispatchEvent: () => true },
  };
  ctx.window = ctx;
  ctx.HomeBaseAccounts = { backend };
  ctx.HomeBaseShell = { logChat: (role, text) => logged.push({ role, text }) };
  if (chat) ctx.HomeBaseChat = chat;
  if (copilot) ctx.HomeBaseCopilot = copilot;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('dist/homebase-agent-client.js', 'utf8'), ctx);
  return { agent: ctx.HomeBaseAgentClient, reloadWhenIdle: ctx.HomeBaseReloadWhenIdle, logged, storage, listeners };
}

const saved = (question, answer, at = new Date()) => [
  { role: 'user', content: question, created_at: at.toISOString() },
  { role: 'assistant', content: answer, created_at: at.toISOString() },
];

test('the backend reads one conversation of the signed-in driver, oldest first', async () => {
  const calls = [];
  const query = new Proxy({}, { get: (_, name) => name === 'then' ? undefined : (...args) => { calls.push([name, ...args]); return name === 'limit' ? Promise.resolve({ data: [{ role: 'assistant', content: 'hi' }], error: null }) : query; } });
  const client = { auth: { getUser: async () => ({ data: { user }, error: null }) }, from: table => { calls.push(['from', table]); return query; } };
  const rows = await createHomeBaseBackend(client).agentTurnsSince('chat-1', '2026-12-10T18:40:00.000Z');
  assert.deepEqual(rows, [{ role: 'assistant', content: 'hi' }]);
  assert.deepEqual(calls, [
    ['from', 'homebase_agent_turns'], ['select', 'role,content,created_at'], ['eq', 'user_id', 'driver-1'], ['eq', 'conversation_id', 'chat-1'],
    ['gte', 'created_at', '2026-12-10T18:40:00.000Z'], ['order', 'created_at', { ascending: true }], ['limit', 20],
  ]);
});

test('a reply dropped on the way to the phone is read back from the saved conversation', async () => {
  const question = 'What traffic issue is near harbor tunnel';
  const backend = {
    signedInUser: async () => user,
    evaluateDispatch: async () => { throw new Error('Load failed'); },
    agentTurnsSince: async () => saved(question, 'Southbound tube closes at 9 p.m. tonight.'),
  };
  const { agent, storage } = loadAgentClient({ backend });
  const result = await agent.ask(question, {}, { channel: 'chat', conversationId: 'chat-1' });
  assert.equal(result.answer, 'Southbound tube closes at 9 p.m. tonight.');
  assert.equal(result.recovered, true);
  assert.equal(storage.getItem('homeBaseAgentPending'), null);
});

test('a question still waiting when the app reloads gets its answer shown after the reload', async () => {
  const question = 'What traffic issue is near harbor tunnel';
  const storage = memoryStorage({ homeBaseAgentPending: JSON.stringify({ conversationId: 'chat-1', utterance: question, at: Date.now() - 5000 }) });
  let since = null;
  const backend = { agentTurnsSince: async (conv, from) => { since = { conv, from }; return saved(question, 'Expect one tube on two-way traffic until 3 a.m.'); } };
  const { agent, logged } = loadAgentClient({ backend, storage });
  assert.equal(await agent.resumePending(), true);
  assert.deepEqual(logged, [{ role: 'assistant', text: 'Expect one tube on two-way traffic until 3 a.m.' }]);
  assert.equal(since.conv, 'chat-1');
  assert.ok(Date.parse(since.from) <= Date.now() - 30000, 'looks back far enough for clock drift');
  assert.equal(storage.getItem('homeBaseAgentPending'), null);
  assert.equal(await agent.resumePending(), false, 'an answer is shown once');
});

test('an answer that is already in the chat is not shown twice', async () => {
  const storage = memoryStorage({
    homeBaseAgentPending: JSON.stringify({ conversationId: 'chat-1', utterance: 'hi', at: Date.now() }),
    homeBaseCopilotChats: JSON.stringify([{ id: 'chat-1', messages: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Hello there' }] }]),
  });
  const { agent, logged } = loadAgentClient({ backend: { agentTurnsSince: async () => saved('hi', 'Hello there') }, storage });
  assert.equal(await agent.resumePending(), true);
  assert.deepEqual(logged, []);
});

test('only the answer to the same question counts, never an older reply', async () => {
  const storage = memoryStorage({ homeBaseAgentPending: JSON.stringify({ conversationId: 'chat-1', utterance: 'Where should I drive?', at: Date.now() }) });
  const turns = [...saved('How was my week?', 'Good week.'), { role: 'user', content: 'Where should I drive?', created_at: new Date().toISOString() }];
  const { agent, logged } = loadAgentClient({ backend: { agentTurnsSince: async () => turns }, storage });
  // The real answer is not saved yet: nothing is shown and the question stays noted.
  const t = Date.now();
  const found = await Promise.race([agent.resumePending(), new Promise(r => setTimeout(() => r('still-looking'), 300))]);
  assert.equal(found, 'still-looking');
  assert.deepEqual(logged, []);
  assert.ok(storage.getItem('homeBaseAgentPending'));
  assert.ok(Date.now() - t < 2000);
  storage.removeItem('homeBaseAgentPending'); // a new question replaces the note; the search stops
});

test('plan limits and sign-in refusals are not looked up again', async () => {
  let lookups = 0;
  const backend = {
    signedInUser: async () => user,
    evaluateDispatch: async () => { throw Object.assign(new Error('used up'), { code: 'daily_messages_used_up' }); },
    agentTurnsSince: async () => { lookups++; return []; },
  };
  const { agent, storage } = loadAgentClient({ backend });
  await assert.rejects(agent.ask('hi', {}, { channel: 'chat' }), e => e.code === 'daily_messages_used_up');
  assert.equal(lookups, 0);
  assert.equal(storage.getItem('homeBaseAgentPending'), null);
});

test('a normal answer clears the note so nothing is shown twice', async () => {
  const backend = { signedInUser: async () => user, evaluateDispatch: async () => ({ answer: 'Hi' }), agentTurnsSince: async () => { throw new Error('should not look'); } };
  const { agent, storage } = loadAgentClient({ backend });
  assert.equal((await agent.ask('hi', {}, { channel: 'chat' })).answer, 'Hi');
  assert.equal(storage.getItem('homeBaseAgentPending'), null);
});

test('a release update waits while a question is waiting for its answer', async () => {
  let release;
  const backend = { signedInUser: async () => user, evaluateDispatch: () => new Promise(r => { release = r; }), agentTurnsSince: async () => [] };
  const { agent, reloadWhenIdle } = loadAgentClient({ backend });
  const asked = agent.ask('hi', {}, { channel: 'chat' });
  await new Promise(r => setTimeout(r, 10));
  let reloaded = false;
  reloadWhenIdle(() => { reloaded = true; });
  assert.equal(reloaded, false, 'no reload while the answer is on its way');
  release({ answer: 'Hi' });
  await asked;
  await new Promise(r => setTimeout(r, 1700));
  assert.equal(reloaded, true, 'reloads once the answer arrived');
});

test('a release update also waits while voice is talking, and reloads right away when idle', async () => {
  let reloaded = 0, talking = true;
  const { reloadWhenIdle } = loadAgentClient({ backend: {}, copilot: { voiceActive: () => talking } });
  reloadWhenIdle(() => reloaded++);
  assert.equal(reloaded, 0);
  talking = false;
  const idle = loadAgentClient({ backend: {} });
  idle.reloadWhenIdle(() => reloaded++);
  assert.equal(reloaded, 1);
  await new Promise(r => setTimeout(r, 1700));
  assert.equal(reloaded, 2, 'the voice reload goes ahead once voice stops');
});

test('the app shell routes the update reload through the idle check and still reloads once', () => {
  const html = fs.readFileSync('dist/index.html', 'utf8');
  assert.match(html, /\(window\.HomeBaseReloadWhenIdle\|\|\(go=>go\(\)\)\)\(\(\)=>location\.reload\(\)\)/);
  assert.ok(html.indexOf('homebase-agent-client.js') < html.indexOf("serviceWorker.register("), 'idle check loads before the update handler');
});

test('the app looks for a missed answer when it opens and when it comes back on screen', () => {
  const src = fs.readFileSync('dist/homebase-agent-client.js', 'utf8');
  assert.match(src, /addEventListener\?\.\('visibilitychange'/);
  assert.match(src, /if\(typeof setTimeout==='function'&&readPending\(\)\)setTimeout\(\(\)=>resumePending\(\),1500\)/);
});
