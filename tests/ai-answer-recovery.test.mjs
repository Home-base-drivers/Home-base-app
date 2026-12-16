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
  const data = { homeBaseCopilotActiveChat: JSON.stringify('chat-1'), ...seed };
  return { data, getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: k => { delete data[k]; } };
}

function loadAgentClient({ backend, storage = memoryStorage(), chat = null, copilot = null }) {
  const logged = [], listeners = {};
  const ctx = {
    crypto: { randomUUID: (() => { let n = 0; return () => 'request-' + (++n); })() }, localStorage: storage, navigator: { language: 'en-US' }, console, setTimeout, clearTimeout, Promise, Date, JSON, Event: class { constructor(type) { this.type = type; } },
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


test('recovery lookup scopes the answer to authenticated user, chat and exact request ID', async () => {
  const calls = [];
  const query = new Proxy({}, { get: (_, name) => name === 'then' ? undefined : (...args) => {
    calls.push([name, ...args]); return name === 'maybeSingle' ? Promise.resolve({ data: { content: 'hi' }, error: null }) : query;
  } });
  const client = { auth: { getUser: async () => ({ data: { user }, error: null }) }, from: table => { calls.push(['from', table]); return query; } };
  assert.deepEqual(await createHomeBaseBackend(client).agentAnswerForRequest('chat-1', 'request-2'), { content: 'hi' });
  assert.deepEqual(calls.filter(([method]) => method === 'eq'), [
    ['eq','user_id','driver-1'], ['eq','conversation_id','chat-1'], ['eq','role','assistant'], ['eq','context->>clientRequestId','request-2'],
  ]);
});

test('a dropped response recovers by its outbound request ID, not identical question text', async () => {
  const seen = [];
  const backend = {
    signedInUser: async () => user,
    evaluateDispatch: async p => { seen.push(p.clientRequestId); throw new Error('Load failed'); },
    agentAnswerForRequest: async (conv,id) => { assert.equal(conv,'chat-1'); assert.equal(id,seen.at(-1)); return {content: id === 'request-1' ? 'Old answer' : 'New answer'}; },
  };
  const { agent, storage } = loadAgentClient({ backend });
  assert.equal((await agent.ask('Same question')).answer, 'Old answer');
  assert.equal((await agent.ask('Same question')).answer, 'New answer');
  assert.notEqual(seen[0],seen[1]);
  assert.equal(storage.getItem('homeBaseAgentPending'), null);
});

test('reload delivers each outstanding request once, even if the text is identical', async () => {
  const storage = memoryStorage({
    homeBaseAgentPending: JSON.stringify(['r1','r2'].map(requestId => ({conversationId:'chat-1',requestId,at:Date.now()}))),
    homeBaseCopilotChats: JSON.stringify([{id:'other',messages:[{role:'assistant',text:'Same reply'}]}]),
  });
  const { agent, logged } = loadAgentClient({ storage, backend: { agentAnswerForRequest:async () => ({content:'Same reply'}) } });
  assert.equal(await agent.resumePending(), true);
  assert.deepEqual(logged,[{role:'assistant',text:'Same reply'},{role:'assistant',text:'Same reply'}]);
  assert.equal(await agent.resumePending(), false);
});

test('a pending reply is not shown in a different active conversation', async () => {
  const storage = memoryStorage({homeBaseAgentPending:JSON.stringify([{conversationId:'other',requestId:'r1',at:Date.now()}])});
  const { agent, logged } = loadAgentClient({ storage, backend:{agentAnswerForRequest:async () => {throw new Error('should not query');}} });
  assert.equal(await agent.resumePending(),false);
  assert.deepEqual(logged,[]);
});
test('plan limits and sign-in refusals are not looked up again', async () => {
  let lookups = 0;
  const backend = {
    signedInUser: async () => user,
    evaluateDispatch: async () => { throw Object.assign(new Error('used up'), { code: 'daily_messages_used_up' }); },
    agentAnswerForRequest: async () => { lookups++; return []; },
  };
  const { agent, storage } = loadAgentClient({ backend });
  await assert.rejects(agent.ask('hi', {}, { channel: 'chat' }), e => e.code === 'daily_messages_used_up');
  assert.equal(lookups, 0);
  assert.equal(storage.getItem('homeBaseAgentPending'), null);
});

test('a normal answer clears the note so nothing is shown twice', async () => {
  const backend = { signedInUser: async () => user, evaluateDispatch: async () => ({ answer: 'Hi' }), agentAnswerForRequest: async () => { throw new Error('should not look'); } };
  const { agent, storage } = loadAgentClient({ backend });
  assert.equal((await agent.ask('hi', {}, { channel: 'chat' })).answer, 'Hi');
  assert.equal(storage.getItem('homeBaseAgentPending'), null);
});

test('a release update waits while a question is waiting for its answer', async () => {
  let release;
  const backend = { signedInUser: async () => user, evaluateDispatch: () => new Promise(r => { release = r; }), agentAnswerForRequest: async () => [] };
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
  assert.match(src, /if\(typeof setTimeout==='function'&&readPending\(\)\.length\)setTimeout\(\(\)=>resumePending\(\),1500\)/);
});
