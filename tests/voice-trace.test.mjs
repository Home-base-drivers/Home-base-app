import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {makeDispatchHandler} from '../supabase/functions/dispatch/handler.mjs';

const copilot=fs.readFileSync(new URL('../dist/homebase-copilot.js',import.meta.url),'utf8');

test('voice-trace is logged without text, needs sign-in, and is never metered',async()=>{
 let claims=0;const logged=[];const orig=console.log;console.log=(...a)=>logged.push(a.join(' '));
 const entitlements={claim:async()=>{claims++;return{usage_id:1}},release:async()=>{},allowance:async()=>({plan:'pro'})};
 const handler=makeDispatchHandler({engine:{},entitlements,authenticate:async()=>({id:'u1'}),loadState:async()=>({}),loadTrips:async()=>[]});
 try{
  const res=await handler(new Request('https://x/dispatch',{method:'POST',headers:{Authorization:'Bearer t'},body:JSON.stringify({operation:'voice-trace',step:'answer\nX',turn:'v-1',build:'v316',ms:12000,detail:'chars 900 · seq same'})}));
  assert.equal(res.status,200);assert.deepEqual(await res.json(),{ok:true});
  const anon=await handler(new Request('https://x/dispatch',{method:'POST',body:JSON.stringify({operation:'voice-trace',step:'asked'})}));
  assert.equal(anon.status,401);
 }finally{console.log=orig}
 assert.equal(claims,0);
 const line=logged.find(l=>l.includes('voice_trace'));assert.ok(line);const t=JSON.parse(line).voice_trace;
 assert.equal(t.user,'u1');assert.equal(t.step,'answer X');assert.equal(t.build,'v316');assert.equal(t.ms,12000);
});

test('every step of a spoken AI question is traced and an answer can never vanish silently',()=>{
 for(const step of ['asked','timeout','late_answer','answer','error','say_error','js_error','hidden','shown','speech_done','speech_failed','no_voice','lost_on_reload','stopped'])assert.match(copilot,new RegExp("voiceTrace\\('"+step+"'"),step);
 assert.match(copilot,/Promise\.resolve\(\)\.then\(\(\)=>say\(answer,\{answer:true,turn\}\)\)\.catch\(e=>\{voiceTrace\('say_error'/);
 // A cancelled turn whose request failed now says so instead of returning silently.
 assert.match(copilot,/\.catch\(error=>\{done\(\);voiceTrace\('error'[^]*?if\(pendingReply!==replySequence\)\{const why=/);
 // A pending turn is remembered across a restart so a lost answer is reported on the next open.
 assert.match(copilot,/localStorage\.setItem\(TRACE_KEY,JSON\.stringify\(\{turn\}\)\)/);
 assert.match(copilot,/operation:'voice-trace'/);
});

test('a cloud sync while voice is running keeps the microphone and the answer in flight',()=>{
 const reload=copilot.match(/ function reload\(\)\{[^\n]*/)?.[0]||'';
 assert.match(reload,/const live=conversationActive\|\|listening\|\|speechBusy/);
 assert.match(reload,/if\(live\)\{[^}]*voiceTrace\('reload_kept'[^]*\}\}else\{radioAddressed=false;voiceEnabled=false;conversationActive=false;recognition\?\.abort\(\);cancelSpeech\(\);\}/);
 assert.match(reload,/if\(here\)state\.location=here;/);
 const growth=fs.readFileSync(new URL('../dist/homebase-growth.js',import.meta.url),'utf8');
 assert.match(growth,/if\(!navigator\.onLine\|\|busy\|\|!me\)return;\n\s*\/\/[^\n]*\n\s*if\(window\.HomeBaseCopilot\?\.voiceActive\?\.\(\)\)return;/);
 for(const step of ['listen','heard','mic_error','routed'])assert.match(copilot,new RegExp("voiceTrace\\('"+step+"'"),step);
});
