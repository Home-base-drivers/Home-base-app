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
import { makeDispatchHandler } from '../supabase/functions/dispatch/handler.mjs';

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


test('recovery endpoint uses authenticated driver and exact conversation and request ID', async () => {
  const id='00000000-0000-4000-8000-000000000001',calls=[];
  const handler=makeDispatchHandler({authenticate:async()=>user,loadAgentAnswer:async (...args)=>{calls.push(args);return {content:'hi'};}});
  const res=await handler(new Request('https://test.invalid',{method:'POST',headers:{Authorization:'Bearer test'},body:JSON.stringify({operation:'agent-recovery', userId:'ignored',conversationId:'chat-1',clientRequestId:id})}));
  assert.equal(res.status,200);assert.deepEqual(await res.json(),{content:'hi'});assert.deepEqual(calls,[['driver-1','chat-1',id]]);
});

test('a dropped response recovers by its outbound request ID, not identical question text', async () => {
  const seen = [];
  const backend = {
    signedInUser: async () => user,
    evaluateDispatch: async p => { if(p.operation==='agent-recovery'){assert.equal(p.conversationId,'chat-1');assert.equal(p.clientRequestId,seen.at(-1));return {content:p.clientRequestId==='request-1'?'Old answer':'New answer'};}seen.push(p.clientRequestId);throw new Error('Load failed'); },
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
  const { agent, logged } = loadAgentClient({ storage, backend: { evaluateDispatch:async () => ({content:'Same reply'}) } });
  assert.equal(await agent.resumePending(), true);
  assert.deepEqual(logged,[{role:'assistant',text:'Same reply'},{role:'assistant',text:'Same reply'}]);
  assert.equal(await agent.resumePending(), false);
});

test('a pending reply is not shown in a different active conversation', async () => {
  const storage = memoryStorage({homeBaseAgentPending:JSON.stringify([{conversationId:'other',requestId:'r1',at:Date.now()}])});
  const { agent, logged } = loadAgentClient({ storage, backend:{evaluateDispatch:async () => {throw new Error('should not query');}} });
  assert.equal(await agent.resumePending(),false);
  assert.deepEqual(logged,[]);
});
test('plan limits and sign-in refusals are not looked up again', async () => {
  let lookups = 0;
  const backend = {
    signedInUser: async () => user,
    evaluateDispatch: async () => { throw Object.assign(new Error('used up'), { code: 'daily_messages_used_up' }); },
    evaluateDispatch: async () => { lookups++; return []; },
  };
  const { agent, storage } = loadAgentClient({ backend });
  await assert.rejects(agent.ask('hi', {}, { channel: 'chat' }), e => e.code === 'daily_messages_used_up');
  assert.equal(lookups, 0);
  assert.equal(storage.getItem('homeBaseAgentPending'), null);
});

test('a normal answer clears the note so nothing is shown twice', async () => {
  const backend = { signedInUser: async () => user, evaluateDispatch: async () => ({ answer: 'Hi' }), evaluateDispatch: async () => { throw new Error('should not look'); } };
  const { agent, storage } = loadAgentClient({ backend });
  assert.equal((await agent.ask('hi', {}, { channel: 'chat' })).answer, 'Hi');
  assert.equal(storage.getItem('homeBaseAgentPending'), null);
});

test('a release update waits while a question is waiting for its answer', async () => {
  let release;
  const backend = { signedInUser: async () => user, evaluateDispatch: () => new Promise(r => { release = r; }), evaluateDispatch: async () => [] };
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
