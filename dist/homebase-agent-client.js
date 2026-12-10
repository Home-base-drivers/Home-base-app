(function(){
 'use strict';
 function conversationId(){try{return JSON.parse(localStorage.getItem('homeBaseCopilotActiveChat')||'null')||'default';}catch{return'default';}}
 function click(id){const el=document.getElementById(id);if(!el||el.disabled||el.hidden)return{ok:false,confirmed:false,error:'control_unavailable'};el.click();return{ok:false,confirmed:false,requested:true,status:'requested',message:'Control requested; completion is not confirmed.'}}
 function toggle(id){const el=document.getElementById(id);if(!el||el.disabled||el.hidden)return{ok:false,confirmed:false,error:'control_unavailable'};const before=el.getAttribute('aria-pressed');el.click();const after=el.getAttribute('aria-pressed');const confirmed=['true','false'].includes(before)&&['true','false'].includes(after)&&before!==after;return{ok:confirmed,confirmed,requested:true,state:after,error:confirmed?undefined:'state_change_unconfirmed'}}
 const actions=Object.freeze({
  refresh:()=>click('refreshBtn'),
  bonuses:()=>toggle('bonusToggle'),
  navigate:()=>click('mapsBtn'),
  events:()=>{const el=document.getElementById('todayEvents');if(!el)return{ok:false,confirmed:false,error:'events_unavailable'};el.scrollIntoView({behavior:'smooth',block:'center'});return{ok:false,confirmed:false,requested:true,status:'requested',message:'Events view requested; visibility is not confirmed.'}},
  heatmap:()=>toggle('layerBtn'),
  twelve_hour:()=>toggle('timelineQuickBtn')
 });
 async function execute(action){if(!action||typeof action!=='object')return{ok:false,error:'invalid_action'};const name=String(action.name||action.type||'').toLowerCase().replaceAll('-','_');const fn=actions[name];if(!fn)return{ok:false,error:'unsupported_action',action:name};try{return{action:name,...await fn(action.arguments||action.args||{})}}catch(error){return{ok:false,error:String(error?.message||error),action:name}}}
 // Plain-language reason for an AI failure. Never hide it behind a canned answer.
 function describeError(error){
  const code=String(error?.code||''),message=String(error?.message||error||'');
  if(code==='plan_required')return'GPT voices and GPT Live are part of Home Base Pro. Home Base AI keeps answering in your phone\'s voice.';
  if(code==='daily_messages_used_up')return'Today\'s Home Base AI messages on your plan are used. They reset at midnight; a higher plan includes more. Offline answers continue.';
  if(code==='monthly_messages_used_up')return'This month\'s Home Base AI messages on your plan are used. A higher plan includes more. Offline answers continue.';
  if(code==='daily_images_used_up')return'Today\'s AI screenshot readings are used. The phone reads screenshots offline instead.';
  if(code==='free_pool_used_up')return'Free Home Base AI is at today\'s limit. Plus and Pro have their own allowance. Offline answers continue.';
  if(code==='email_unconfirmed')return'Confirm your email address to use Home Base AI. Check your inbox for the sign-in link.';
  if(code==='voice_minutes_used_up')return'This month\'s GPT Live minutes are used. Voice continues on this phone with the built-in AI.';
  if(code==='ai_not_configured'||/not configured|not tied to a workspace/i.test(message))return'Home Base AI is not switched on yet on the server.';
  if(code==='sign_in'||error?.name==='AuthSessionMissingError'||/sign in.*first|auth session missing|invalid session/i.test(message))return'You are signed out on this phone. Sign in from Profile to use Home Base AI.';
  if(code==='auth_timeout')return'Home Base could not check your sign-in. Check your signal and try again.';
  if(code==='ai_timeout'||code==='dispatch_timeout'||/timed? ?out|abort/i.test(message))return'Home Base AI took too long to answer. Try again.';
  if(/failed to fetch|network|load failed|offline/i.test(message))return'Can\'t reach Home Base AI right now. Check your signal and try again.';
  if(/backend unavailable/i.test(message))return'Home Base AI is still loading. Try again in a moment.';
  return message&&message.length<200?'Home Base AI: '+message:'Home Base AI could not answer. Try again.';
 }
 // Deadlines: a stuck sign-in check or request must never leave the AI silent.
 const SIGNIN_TIMEOUT_MS=7000,ASK_TIMEOUT_MS=70000;
 function withTimeout(promise,ms,code){if(typeof setTimeout!=='function')return Promise.resolve(promise);let timer;return Promise.race([Promise.resolve(promise).finally(()=>clearTimeout(timer)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(new Error('Timed out'),{code})),ms)})]);}
 // Uses the session saved on this phone (no network) when available. A check that
 // cannot finish counts as signed in so the server decides, instead of hanging.
 // A check from the last minute is reused so one question never waits on it twice.
 let lastCheck=null;
 async function signedIn(){if(lastCheck&&Date.now()-lastCheck.at<60000)return lastCheck.value;const b=window.HomeBaseAccounts?.backend;try{const user=await withTimeout(b?.signedInUser?b.signedInUser():b?.getUser?.(),SIGNIN_TIMEOUT_MS,'auth_timeout');const value=!!(user?.id&&!user.is_anonymous);lastCheck=value?{at:Date.now(),value}:null;return value}catch(error){if(error?.code==='auth_timeout'){lastCheck={at:Date.now(),value:true};return true}if(error?.name==='AuthSessionMissingError'||error?.code==='sign_in'||/auth session missing|sign in.*first|invalid session/i.test(error?.message||''))return false;throw error}}
 // An answer the server finished is never lost. Each question is noted on the phone
 // until its answer is shown; if the reply is dropped (the app reloads for an update,
 // iOS pauses the app mid-request, the signal drops), the answer is read back from
 // the conversation the server saved and shown in the chat.
 const PENDING_KEY='homeBaseAgentPending',RECOVER_WINDOW_MS=600000,RETRY_DELAYS_MS=[0,4000,10000,20000,40000];
 const LOCAL_CODES=['plan_required','daily_messages_used_up','monthly_messages_used_up','daily_images_used_up','free_pool_used_up','email_unconfirmed','voice_minutes_used_up','sign_in','ai_not_configured'];
 let inflight=0,resuming=false;
 function readPending(){try{return JSON.parse(localStorage.getItem(PENDING_KEY)||'null')}catch{return null}}
 function writePending(value){try{value?localStorage.setItem(PENDING_KEY,JSON.stringify(value)):localStorage.removeItem(PENDING_KEY)}catch{}}
 async function savedAnswer(pending){
  const b=window.HomeBaseAccounts?.backend;if(!b?.agentTurnsSince||!pending?.utterance)return'';
  // The server saves the question and answer together once it has answered, so the
  // matching question is always at or after the moment it was asked (30 s for clock drift).
  const turns=await b.agentTurnsSince(pending.conversationId||'default',new Date(Number(pending.at)-30000).toISOString());
  let answer='';const list=Array.isArray(turns)?turns:[];
  list.forEach((turn,i)=>{if(turn?.role==='user'&&String(turn.content||'').trim()===pending.utterance){const next=list.slice(i+1).find(t=>t?.role==='assistant');if(next&&String(next.content||'').trim())answer=String(next.content).trim()}});
  return answer;
 }
 function shownAlready(answer){try{return(JSON.parse(localStorage.getItem('homeBaseCopilotChats')||'[]')||[]).some(c=>(c?.messages||[]).some(m=>m?.role==='assistant'&&String(m.text||'').trim()===answer))}catch{return false}}
 function deliver(answer){
  if(!shownAlready(answer))window.HomeBaseShell?.logChat?.('assistant',answer);
  try{document.dispatchEvent?.(new Event('homebase:agent-answer-recovered'))}catch{}
 }
 // Looks for the answer to a question whose reply never reached this phone.
 async function resumePending(){
  if(resuming||inflight>0)return false;const first=readPending();if(!first)return false;
  if(!(Date.now()-Number(first.at)<RECOVER_WINDOW_MS)){writePending(null);return false}
  resuming=true;
  try{
   for(const wait of RETRY_DELAYS_MS){
    if(wait)await new Promise(r=>setTimeout(r,wait));
    const pending=readPending();if(inflight>0||!pending||pending.at!==first.at)return false;
    let answer='';try{answer=await savedAnswer(pending)}catch{}
    if(answer){writePending(null);deliver(answer);return true}
   }
   return false;
  }finally{resuming=false}
 }
 async function ask(raw,prefs={},options={}){
  const conv=options.conversationId||conversationId(),pending={conversationId:conv,utterance:String(raw||'').trim(),at:Date.now()};
  inflight++;writePending(pending);
  try{
   const result=await withTimeout(askOnce(raw,prefs,{...options,conversationId:conv}),options.timeoutMs||ASK_TIMEOUT_MS,'ai_timeout');
   writePending(null);return result;
  }catch(error){
   // A refusal from the server (plan limits, sign-in) has no answer to find.
   if(LOCAL_CODES.includes(String(error?.code||''))){writePending(null);throw error}
   let answer='';try{answer=await savedAnswer(pending)}catch{}
   if(answer){writePending(null);return{answer,recovered:true}}
   throw error;
  }finally{inflight--;if(!inflight&&readPending())setTimeout(()=>resumePending(),0)}
 }
 // A release update waits until no question is waiting for its answer and voice is
 // idle, so reloading never throws away a reply (at most two minutes).
 function reloadWhenIdle(go){
  const started=Date.now(),busy=()=>inflight>0||!!window.HomeBaseChat?.pending||!!window.HomeBaseCopilot?.voiceActive?.();
  const tick=()=>{if(busy()&&Date.now()-started<120000){setTimeout(tick,1500);return}go()};tick();
 }
 async function askOnce(raw,prefs={},options={}){
  if(!window.HomeBaseAccounts?.backend?.evaluateDispatch)throw new Error('Home Base backend unavailable');
  if(!await signedIn())throw Object.assign(new Error('Sign in first'),{code:'sign_in'});
  const channel=options.channel||prefs.channel||'voice',attachments=Array.isArray(options.attachments)?options.attachments.slice(0,1):[];
  const base={utterance:String(raw||'').trim(),locale:prefs.locale||navigator.language||'en-US',conversationId:options.conversationId||conversationId(),channel};
  const result=await window.HomeBaseAccounts.backend.evaluateDispatch({operation:'agent',...base,context:window.HomeBaseCopilot?.liveContext?.()||{},capabilities:Object.keys(actions),attachments});
  const requested=Array.isArray(result?.actions)?result.actions:result?.action?[result.action]:[];
  const actionResults=[];for(const action of requested)actionResults.push(await execute(action));
  if(actionResults.length){try{const verified=await window.HomeBaseAccounts.backend.evaluateDispatch({operation:'agent-result',...base,context:window.HomeBaseCopilot?.liveContext?.()||{},actionResults});if(verified?.answer)return{...result,...verified,actionResults}}catch(error){return{...result,answer:'The Home Base control was requested, but I could not confirm completion. '+describeError(error),execution:'unconfirmed_action_result',actionResults}}}
  return{...result,actionResults};
 }
 window.HomeBaseAgentClient={ask,execute,actions:Object.keys(actions),conversationId,describeError,signedIn,resumePending,busy:()=>inflight>0};
 window.HomeBaseReloadWhenIdle=reloadWhenIdle;
 window.HomeBaseAgentBridge=async function(raw,prefs){const result=await ask(raw,prefs,{channel:prefs?.channel||'voice'});const answer=typeof result?.answer==='string'?result.answer.trim():'';if(!answer)throw new Error('Home Base Agent returned no answer');return answer;};
 // Check for a missed answer when the app opens and whenever it comes back on screen.
 if(typeof setTimeout==='function'&&readPending())setTimeout(()=>resumePending(),1500);
 document.addEventListener?.('visibilitychange',()=>{if(document.visibilityState==='visible')resumePending()});
})();
