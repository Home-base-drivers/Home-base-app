import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const copilot=fs.readFileSync(new URL('../dist/homebase-copilot.js',import.meta.url),'utf8');
const live=fs.readFileSync(new URL('../dist/homebase-live-assistant.js',import.meta.url),'utf8');
const client=fs.readFileSync(new URL('../dist/homebase-agent-client.js',import.meta.url),'utf8');
const grab=name=>{const start=copilot.indexOf(' function '+name+'(');assert.ok(start>0,name);let depth=0,i=copilot.indexOf('{',start);for(;i<copilot.length;i++){if(copilot[i]==='{')depth++;else if(copilot[i]==='}'&&--depth===0)break}return copilot.slice(start,i+1)};

function harness(){
 let now=0,seq=0;const timers=new Map(),listeners=new Set();const doc={hidden:false,addEventListener:(t,f)=>listeners.add(f),removeEventListener:(t,f)=>listeners.delete(f)};
 const setT=(fn,ms)=>{const id=++seq;timers.set(id,{fn,at:now+ms});return id},clearT=id=>timers.delete(id);
 const fn=new Function('document','setTimeout','clearTimeout','Date',grab('visibleTimeout')+'\nreturn visibleTimeout;')(doc,setT,clearT,{now:()=>now});
 const advance=async ms=>{now+=ms;for(const [id,t] of [...timers])if(t.at<=now){timers.delete(id);t.fn()}await new Promise(r=>setImmediate(r))};
 const visibility=hidden=>{doc.hidden=hidden;for(const f of [...listeners])f()};
 return{visibleTimeout:fn,advance,visibility,listeners};
}

test('the AI answer deadline still fires while Home Base stays on screen',async()=>{
 const h=harness();let code='';h.visibleTimeout(new Promise(()=>{}),25000,'ai_timeout').catch(e=>{code=e.code});
 await h.advance(24000);assert.equal(code,'');await h.advance(1000);assert.equal(code,'ai_timeout');
});

test('time spent in the background does not count against the AI answer',async()=>{
 const h=harness();let code='',answer='';let resolve;const request=new Promise(r=>{resolve=r});
 h.visibleTimeout(request,25000,'ai_timeout').then(a=>{answer=a},e=>{code=e.code});
 await h.advance(1000);h.visibility(true);await h.advance(60000);assert.equal(code,'','hidden for a minute: still waiting');
 h.visibility(false);await h.advance(8000);resolve('Head to Federal Hill.');await h.advance(0);
 assert.equal(answer,'Head to Federal Hill.');assert.equal(h.listeners.size,0,'the visibility listener is removed');
});

test('after coming back, the answer still gets at least 10 seconds',async()=>{
 const h=harness();let code='';h.visibleTimeout(new Promise(()=>{}),25000,'ai_timeout').catch(e=>{code=e.code});
 await h.advance(24500);h.visibility(true);await h.advance(30000);h.visibility(false);
 await h.advance(9000);assert.equal(code,'');await h.advance(1000);assert.equal(code,'ai_timeout');
});

test('a second tap while recording sends the words already heard instead of throwing them away',()=>{
 assert.match(copilot,/if\(!resume&&\(listening\|\|conversationActive\|\|speechBusy\)\)\{if\(listening&&finishByTap\?\.\(\)\)return;if\(!listening&&aiThinking\)\{conversationActive=false;/);
 assert.match(copilot,/finishByTap=\(\)=>\{if\(sent\|\|!latest\|\|recognition!==session\)return false;conversationActive=false;voiceTrace\('tap_stop',listenId,'chars '\+latest\.length\);try\{session\.stop\(\)\}catch\{\}return deliver\(latest\);\};/);
 assert.match(copilot,/sent=true;finishByTap=null;/,'a sent turn cannot be sent twice by a later tap');
 assert.match(copilot,/voiceEnabled=false;finishByTap=null;try\{recognition\?\.abort\(\)\}/,'stopping voice clears the pending tap');
});

test('the voice button stops phone voice on the second tap however voice was started',()=>{
 assert.match(live,/if\(guestActive\|\|window\.HomeBaseCopilot\?\.voiceActive\?\.\(\)===true\)\{guestActive=true;return oldToggle\?\.\(\);\}/);
});

test('a release update waits while a question or voice is in progress',()=>{
 assert.match(client,/window\.HomeBaseReloadWhenIdle=reloadWhenIdle;/);
 assert.match(client,/busy=\(\)=>inflight>0\|\|!!window\.HomeBaseChat\?\.pending\|\|!!window\.HomeBaseCopilot\?\.voiceActive\?\.\(\)/);
 assert.match(client,/Date\.now\(\)-started<120000/,'never waits more than two minutes');
});

test('stopping the recording never cancels or mutes the spoken answer',()=>{
 const finish=copilot.slice(copilot.indexOf('finishByTap=()=>{'),copilot.indexOf('return deliver(latest);};'));
 assert.doesNotMatch(finish,/cancelSpeech|voiceEnabled=false|stopConversation/,'tap while recording only stops the microphone');
 const thinking=copilot.slice(copilot.indexOf('if(!listening&&aiThinking){'),copilot.indexOf('}stopConversation();return;}',copilot.indexOf('if(!listening&&aiThinking){')));
 assert.ok(thinking.length>0);assert.doesNotMatch(thinking,/cancelSpeech|voiceEnabled=false|recognition\?\.abort/,'tap while thinking keeps the reply');
 assert.match(copilot,/aiThinking=true;const done=\(\)=>\{aiThinking=false;/);
 assert.doesNotMatch(copilot.slice(copilot.indexOf(' async function say('),copilot.indexOf(' async function say(')+400),/voiceEnabled/,'speaking the answer does not depend on the microphone being on');
});
