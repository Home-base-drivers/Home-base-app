import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const copilot=fs.readFileSync(new URL('../dist/homebase-copilot.js',import.meta.url),'utf8');
const grab=name=>{const start=copilot.indexOf(' function '+name+'(');assert.ok(start>0,name);let depth=0,i=copilot.indexOf('{',start);for(;i<copilot.length;i++){if(copilot[i]==='{')depth++;else if(copilot[i]==='}'&&--depth===0)break}return copilot.slice(start,i+1)};

function load(speechSynthesis){
 const timers=[];const src=grab('speechChunks')+'\n'+grab('speakPieces')+'\nreturn {speechChunks,speakPieces,bump:()=>{speechSequence++}};';
 class SpeechSynthesisUtterance{constructor(text){this.text=text}}
 const api=new Function('speechSynthesis','SpeechSynthesisUtterance','setTimeout','let speechSequence=1;'+src)(speechSynthesis,SpeechSynthesisUtterance,(fn)=>{timers.push(fn)});
 return{...api,timers};
}

test('a long AI answer is spoken in sentence-sized pieces, in order',()=>{
 const spoken=[];const synth={speaking:false,cancel(){},resume(){},speak(u){spoken.push(u.text);u.onstart?.();queueMicrotask(()=>u.onend?.())}};
 const {speechChunks}=load(synth);
 const answer='Today, I\'d start around Inner Harbor and Federal Hill. '.repeat(12)+'Do you want me to plan the afternoon?';
 const parts=speechChunks(answer);
 assert.ok(parts.length>1);assert.ok(parts.every(p=>p.length<=220));assert.equal(parts.join(' '),answer.replace(/\s+/g,' ').trim());
});

test('speech that never starts is retried once, then reported instead of going silent',()=>{
 let speaks=0,cancels=0;const synth={speaking:false,cancel(){cancels++},resume(){},speak(){speaks++}};
 const {speakPieces,timers}=load(synth);let finished=0,failed=0;
 speakPieces(['One.','Two.'],{rate:1,pitch:1,volume:1,lang:'en-US',voice:null},1,()=>finished++,()=>failed++);
 assert.equal(speaks,1);timers.shift()();assert.equal(speaks,2,'retried once');assert.equal(failed,0);
 timers.shift()();assert.equal(failed,1,'reported after the retry');assert.equal(finished,0);
});

test('speech that plays all pieces finishes once and is not reported',async()=>{
 const said=[];const synth={speaking:false,cancel(){},resume(){},speak(u){said.push(u.text);setImmediate(()=>{u.onstart?.();u.onend?.()})}};
 const {speakPieces,timers}=load(synth);let finished=0,failed=0;
 speakPieces(['One.','Two.','Three.'],{rate:1,pitch:1,volume:1,lang:'en-US',voice:null},1,()=>finished++,()=>failed++);
 await new Promise(r=>setTimeout(r,20));timers.forEach(t=>t());
 assert.deepEqual(said,['One.','Two.','Three.']);assert.equal(finished,1);assert.equal(failed,0);
});

test('a voice answer always reaches the voice screen and a late mic error cannot switch voice off',()=>{
 assert.match(copilot,/say\(answer,\{answer:true,turn\}\)/);
 assert.match(copilot,/if\(pendingReply!==replySequence\)\{window\.HomeBaseShell\?\.logChat\?\.\('assistant',answer\);window\.HomeBaseShell\?\.setVoiceStatus\?\.\(answer,true\);return;\}/);
 assert.match(copilot,/if\(answer\)\{window\.HomeBaseShell\?\.setVoiceStatus\?\.\(displayed,true\);[^\n]*\n  if\(!voiceEnabled\|\|Date\.now\(\)<quietUntil\)/);
 assert.match(copilot,/recognition\.onerror=e=>\{clearTimeout\(silenceTimer\);voiceTrace\('mic_error'[^;]*;if\(e\.error==='no-speech'&&latest&&!sent\)\{deliver\(latest\);return;\}if\(sent\)return;/);
 assert.doesNotMatch(copilot,/speechSynthesis\.speak\(utterance\);window\.HomeBaseShell\?\.setVoiceStatus\?\.\('Device voice fallback/);
});
