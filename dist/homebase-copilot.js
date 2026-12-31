(function(){'use strict';
function boot(){
 if(!window.HomeBaseDispatch||!window.HomeBaseVoice||typeof currentLocation==='undefined')return;
 const D=HomeBaseDispatch,read=(k,f)=>{try{return JSON.parse(localStorage.getItem(k))??f;}catch{return f;}},write=(k,v)=>localStorage.setItem(k,JSON.stringify(v));
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=v=>Number.isFinite(v)?'$'+v.toFixed(2):'Unknown';
 const state=D.DriverState.create({...read('homeBaseDispatchState',{}),destination:read('homeBasePrivateDestination',null)?.coords});
// Home Base AI is on unless the driver explicitly turned it off in Profile.
if(state.aiUnderstanding===undefined)state.aiUnderstanding=true;
 let last=null,lastOffer=null,lastOfferEvaluation=null,locationAt=null,moving=false,watch=null,quietUntil=0,voiceEnabled=false,listening=false,recognition=null,speechBusy=false,pendingAction=null,feed={color:'gray',rows:[]},lastFingerprint='',collapsed=false,conversationActive=false,micReady=false,finishByTap=null,aiThinking=false;
 let trips=read('homeBaseTripRows',[]).filter(r=>r?.record_id),logs=read('homeBaseDispatchLog',[]),evidence=read('homeBaseDriverEvidence',null);
 let radioAddressed=false,speechSequence=0,replySequence=0,aiAudioContext=null,aiAudioSource=null,aiAudioElement=null,aiAudioUrl=null,aiAudioWatchdog=null,emptyVoiceTurns=0;
 // Voice must never hang the app: every network or audio step has a deadline.
 const AI_ANSWER_TIMEOUT_MS=25000,AI_VOICE_TIMEOUT_MS=8000,VOICE_SILENCE_MS=1500,MAX_EMPTY_VOICE_TURNS=2;
 function withTimeout(promise,ms,code){let timer;return Promise.race([Promise.resolve(promise).finally(()=>clearTimeout(timer)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(new Error('Timed out'),{code})),ms)})])}
 // The wait for an AI answer only counts while Home Base is on screen. iOS pauses the app in the
 // background, so the question may not even leave the phone until the driver comes back; the
 // clock stops when the app is hidden and restarts (at least 10 s) when it is shown again.
 function visibleTimeout(promise,ms,code){let timer,left=ms,armedAt=0;const fire=()=>reject(Object.assign(new Error('Timed out'),{code}));let reject;const arm=()=>{clearTimeout(timer);armedAt=Date.now();timer=setTimeout(fire,left)};const onVisibility=()=>{if(document.hidden){clearTimeout(timer);left=Math.max(10000,left-(Date.now()-armedAt))}else arm()};const race=new Promise((_,no)=>{reject=no});document.addEventListener?.('visibilitychange',onVisibility);if(document.hidden)left=Math.max(10000,left);else arm();return Promise.race([Promise.resolve(promise).finally(()=>{clearTimeout(timer);document.removeEventListener?.('visibilitychange',onVisibility)}),race])}
 // Voice trace: each step of a spoken AI question is reported to the server log (no
 // question or answer text), so a voice answer that never shows can be found.
 const TRACE_KEY='homeBaseVoiceTurnPending';
 function voiceTrace(step,turn,detail){try{const build=document.querySelector('meta[name="homebase-build"]')?.content||'';const t=Number(String(turn||'').split('-')[1])||Date.now();window.HomeBaseAccounts?.backend?.evaluateDispatch?.({operation:'voice-trace',step,turn:String(turn||''),build,ms:Date.now()-t,detail:String(detail||'').slice(0,300)})?.catch?.(()=>{})}catch{}}
 function voiceTraceBoot(){try{const pending=JSON.parse(localStorage.getItem(TRACE_KEY)||'null');localStorage.removeItem(TRACE_KEY);if(pending?.turn)setTimeout(()=>voiceTrace('lost_on_reload',pending.turn,'app restarted before the answer'),4000)}catch{}}
 voiceTraceBoot();
 function stopAiAudio(){clearTimeout(aiAudioWatchdog);aiAudioWatchdog=null;try{aiAudioSource?.stop()}catch{}aiAudioSource=null;if(aiAudioElement){try{aiAudioElement.pause()}catch{}aiAudioElement=null}if(aiAudioUrl){URL.revokeObjectURL(aiAudioUrl);aiAudioUrl=null}}
 function normalizeVoiceBlob(value){if(!(value instanceof Blob)||!value.size)return null;if(value.type.startsWith('audio/'))return value;if(value.type==='application/octet-stream'||!value.type)return new Blob([value],{type:'audio/mpeg'});return null}
 function cancelSpeech(){++replySequence;++speechSequence;speechBusy=false;stopAiAudio();window.speechSynthesis?.cancel();}
 function unlockAiAudio(){try{const AudioCtx=window.AudioContext||window.webkitAudioContext;if(!AudioCtx)return;aiAudioContext=aiAudioContext||new AudioCtx();aiAudioContext.resume?.()}catch{}}
 async function playAiAudio(blob,sequence,onEnd){
  if(!(blob instanceof Blob)||!blob.size)throw Error('AI voice returned no playable audio.');
  stopAiAudio();
  if(aiAudioContext){try{await withTimeout(aiAudioContext.resume?.(),1500,'audio_resume_timeout');if(aiAudioContext.state!=='running')throw Error('Audio context is not running.');const buffer=await withTimeout(aiAudioContext.decodeAudioData(await blob.arrayBuffer()),4000,'audio_decode_timeout');if(sequence!==speechSequence)return;const source=aiAudioContext.createBufferSource();aiAudioSource=source;source.buffer=buffer;source.connect(aiAudioContext.destination);let ended=false;const done=()=>{if(ended)return;ended=true;clearTimeout(aiAudioWatchdog);aiAudioWatchdog=null;if(aiAudioSource===source)aiAudioSource=null;if(sequence===speechSequence)onEnd()};source.onended=done;source.start();aiAudioWatchdog=setTimeout(done,(buffer.duration+3)*1000);return}catch{}}
  aiAudioUrl=URL.createObjectURL(blob);const audio=new Audio(aiAudioUrl);aiAudioElement=audio;audio.playsInline=true;let ended=false;const done=error=>{if(ended)return;ended=true;clearTimeout(aiAudioWatchdog);aiAudioWatchdog=null;if(aiAudioElement===audio)aiAudioElement=null;if(sequence===speechSequence)onEnd(error)};audio.onended=()=>done();audio.onerror=()=>done(new Error('Audio playback failed.'));audio.onloadedmetadata=()=>{if(Number.isFinite(audio.duration)&&!ended){clearTimeout(aiAudioWatchdog);aiAudioWatchdog=setTimeout(()=>done(),(audio.duration+3)*1000)}};await withTimeout(audio.play(),4000,'audio_play_timeout');
 }
 window.speechSynthesis?.getVoices();
 const getVoicePrefs=()=>HomeBaseLanguages.preferences(read('homeBaseVoicePrefs',{}),navigator.languages||[navigator.language]);
 function unlockSpeech(){
  if(!('speechSynthesis' in window)||typeof SpeechSynthesisUtterance==='undefined')return;
  try{speechSynthesis.resume();const warmup=new SpeechSynthesisUtterance('\u00a0');warmup.volume=0;warmup.rate=2;speechSynthesis.speak(warmup)}catch{}
 }
 async function ensureMicrophone(){
  // On iPhone/iPad, WebKit SpeechRecognition owns the microphone session.
  // Opening getUserMedia first and immediately closing it can leave the
  // standalone web-app audio session between states, so let recognition
  // request/access the microphone directly.
  const appleMobile=/iPad|iPhone|iPod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  if(appleMobile)return true;
  if(micReady||!navigator.mediaDevices?.getUserMedia)return true;
  try{const stream=await navigator.mediaDevices.getUserMedia({audio:true});stream.getTracks().forEach(track=>track.stop());micReady=true;return true}
  catch{window.HomeBaseShell?.setVoiceStatus?.('Microphone permission is needed. Allow microphone access, then tap the voice button again.',true);return false}
 }
 const card=document.createElement('section');card.className='dispatch-card';card.setAttribute('aria-label','Home Base Copilot');
 card.innerHTML='<div class="dispatch-head"><h2>HOME BASE COPILOT</h2><button id="copilotHide" aria-label="Minimize Copilot">−</button></div><select id="copilotMode" aria-label="Current objective">'+D.MODES.map(m=>'<option>'+m+'</option>').join('')+'</select><div class="dispatch-metrics"><span>Today · recorded<b id="copilotGross">Unknown</b></span><span>Net estimate<b id="copilotNet">Unknown</b></span><span>$/online hour<b id="copilotHourly">Unknown</b></span></div><p id="copilotAction" role="status">Waiting for fresh GPS.</p><div class="dispatch-status" id="copilotGoal"></div><div class="dispatch-controls"><button id="copilotListen">Talk</button><button id="copilotWhy">Why</button><button id="copilotIgnore">Ignore</button><button id="copilotDo">Do it</button></div><div class="dispatch-status" id="copilotStatus">Tap Talk for a voice command · advisory</div><button id="copilotLive" style="margin-top:6px;width:100%"><i class="dispatch-live"></i><span>Model only</span></button><details id="copilotExplanation"><summary>Recommendation factors</summary><div></div></details>';
 document.getElementById('app').append(card);
 // Keep the Copilot controls clear of the existing fixed route sheet on phones.
 let layoutQueued=false;
 function positionCard(){layoutQueued=false;const stage=document.querySelector('.map-stage')?.getBoundingClientRect(),frame=document.getElementById('app').getBoundingClientRect();if(!stage)return;const blockers=[...document.querySelectorAll('.bottom-sheet,.home-nav,#showMapTabs,#showPlannerView')].filter(el=>getComputedStyle(el).display!=='none').map(el=>el.getBoundingClientRect()).filter(r=>r.height>0&&r.top<innerHeight&&r.bottom>0);const edge=Math.min(innerHeight,...blockers.map(r=>r.top)),bottom=Math.max(14,innerHeight-edge+10),height=Math.max(90,Math.min(edge-20,Math.max(150,Math.min(380,edge-Math.max(stage.top,8)-20))));card.style.left=Math.max(10,frame.left+10)+'px';card.style.bottom=bottom+'px';card.style.maxHeight=height+'px';}
 function queueLayout(){if(!layoutQueued){layoutQueued=true;requestAnimationFrame(positionCard);}}
 window.addEventListener('resize',queueLayout);window.addEventListener('scroll',queueLayout,{passive:true});
 if(window.ResizeObserver){const observer=new ResizeObserver(queueLayout);observer.observe(card);document.querySelectorAll('.bottom-sheet,.home-nav,#showMapTabs,#showPlannerView').forEach(el=>observer.observe(el));}
 queueLayout();
 const q=s=>card.querySelector(s);
 async function say(message,{address=false,answer=false,turn=''}={}){
  const prefs=getVoicePrefs(),language=HomeBaseLanguages.get(prefs.locale);
  cancelSpeech();const reply=replySequence;
  if(recognition&&listening){recognition.stop();listening=false;}
  speechBusy=true;
  let text=HomeBaseLanguages.localize(message,prefs.locale),outputLocale=prefs.locale;
  if(text===null&&state.aiUnderstanding&&window.HomeBaseAccounts&&window.HomeBaseInternalAI?.plan?.()!=='builtin'){
   q('#copilotStatus').textContent='Preparing response…';
   try{const result=await HomeBaseAccounts.backend.evaluateDispatch({operation:'translate',text:String(message),locale:prefs.locale});if(result.translated===true&&result.locale===prefs.locale&&typeof result.text==='string'&&result.text.trim())text=result.text;}catch{}
  }
  if(reply!==replySequence)return;
  const fallback=text===null;if(fallback){text=String(message);outputLocale='en-US';}
  const displayed=fallback?language.englishFallback+' '+text:text;
  window.HomeBaseShell?.logChat?.('assistant',displayed);q('#copilotAction').textContent=displayed;q('#copilotAction').dir='auto';
  // An AI answer stays on the voice screen until the next question, so it can be read even if it is not heard.
  if(answer){window.HomeBaseShell?.setVoiceStatus?.(displayed,true);if(turn)voiceTrace('shown',turn,'voice '+(voiceEnabled?'on':'off')+(Date.now()<quietUntil?' · quiet':''));}
  if(!voiceEnabled||Date.now()<quietUntil){speechBusy=false;return;}
  if(fallback)window.HomeBaseShell?.setVoiceStatus?.(displayed,true);
  const sequence=++speechSequence;
  const finish=()=>{if(sequence!==speechSequence)return;speechBusy=false;q('#copilotStatus').textContent=conversationActive?'Listening will resume…':'Dispatcher ready · tap Talk · advisory';if(conversationActive&&getVoicePrefs().conversation!==false)setTimeout(()=>listen({resume:true}),260);};
  // GPT voices are Pro only and only while the server has them switched on; otherwise Claude's answer
  // is spoken in the phone's own voice.
  if(window.HomeBaseAccounts?.backend&&window.HomeBaseInternalAI?.gptVoice?.()===true&&window.HomeBaseInternalAI?.plan?.()!=='builtin'){
   q('#copilotStatus').textContent='Generating Home Base AI voice…';
   try{
    const audio=await withTimeout(HomeBaseAccounts.backend.evaluateDispatch({operation:'voice',text,locale:outputLocale,voice:prefs.aiVoice||((prefs.voiceStyle||'all')==='masculine'?'cedar':(prefs.voiceStyle||'all')==='feminine'?'marin':'cedar'),style:prefs.voiceStyle||'all'}),AI_VOICE_TIMEOUT_MS,'ai_voice_timeout');
    if(sequence!==speechSequence)return;
    const playable=normalizeVoiceBlob(audio);if(playable){window.HomeBaseShell?.setVoiceStatus?.('Home Base AI · '+displayed,answer);await playAiAudio(playable,sequence,finish);return;}
   }catch{stopAiAudio();if(sequence!==speechSequence)return;}
  }
  if(!('speechSynthesis' in window)){if(turn)voiceTrace('no_speech_api',turn,'');speechBusy=false;window.HomeBaseShell?.setVoiceStatus?.('AI voice unavailable. Sign in to use Home Base AI voice.',true);return;}
  const selected=HomeBaseVoice.selectVoice(speechSynthesis.getVoices(),prefs.voiceURI||state.voiceURI||'',outputLocale,prefs.voiceStyle||'all');
  if(!selected){if(turn)voiceTrace('no_voice',turn,outputLocale+' · voices '+speechSynthesis.getVoices().length);speechBusy=false;window.HomeBaseShell?.setVoiceStatus?.(language.noVoice+' '+displayed,true);if(conversationActive)setTimeout(()=>listen({resume:true}),260);return;}
  q('#copilotStatus').textContent='Device voice fallback · advisory';
  const dispatch=HomeBaseVoice.delivery(text,{driverName:state.driverName||readProfile().name,address:HomeBaseVoice.languageOf(outputLocale)==='en'&&(address||!radioAddressed)});radioAddressed=true;
  const failed=()=>{if(sequence!==speechSequence)return;if(turn)voiceTrace('speech_failed',turn,(selected?.name||'')+' · '+(selected?.lang||''));speechBusy=false;q('#copilotStatus').textContent='Audio unavailable · check phone sound and try Preview AI voice';window.HomeBaseShell?.setVoiceStatus?.('Couldn\'t play this out loud. Check your phone volume. · '+displayed,true);if(conversationActive&&getVoicePrefs().conversation!==false)setTimeout(()=>listen({resume:true}),260);};
  const spoke=turn?()=>{voiceTrace('speech_done',turn,selected?.name||'');finish()}:finish;
  speakPieces(speechChunks(dispatch.text),{rate:dispatch.rate,pitch:dispatch.pitch,volume:dispatch.volume,lang:selected.lang||outputLocale,voice:selected},sequence,spoke,failed);
  window.HomeBaseShell?.setVoiceStatus?.(answer?displayed:'Device voice fallback · '+displayed,answer);
 }
 async function previewAiVoice(){
  const prefs=getVoicePrefs(),sample=HomeBaseLanguages.get(prefs.language).preview;unlockAiAudio();unlockSpeech();cancelSpeech();const sequence=++speechSequence;speechBusy=true;window.HomeBaseShell?.setVoiceStatus?.('Generating AI voice preview…',true);
  try{if(!window.HomeBaseAccounts?.backend)throw Error('Sign in required');const audio=await HomeBaseAccounts.backend.evaluateDispatch({operation:'voice',text:sample,locale:prefs.locale,voice:prefs.aiVoice||((prefs.voiceStyle||'all')==='masculine'?'cedar':(prefs.voiceStyle||'all')==='feminine'?'marin':'cedar'),style:prefs.voiceStyle||'all'});const playable=normalizeVoiceBlob(audio);if(!playable)throw Error('AI voice not configured');window.HomeBaseShell?.setVoiceStatus?.('AI-generated Home Base voice · '+sample,true);await playAiAudio(playable,sequence,()=>{speechBusy=false});return true}catch(error){
   if(!('speechSynthesis' in window)||typeof SpeechSynthesisUtterance==='undefined'){speechBusy=false;window.HomeBaseShell?.setVoiceStatus?.('Voice preview is unavailable. Home Base AI voice backend still needs to be connected.',true);return false}
   const selected=HomeBaseVoice.selectVoice(speechSynthesis.getVoices(),prefs.voiceURI||'',prefs.locale,prefs.voiceStyle||'all');if(!selected){speechBusy=false;window.HomeBaseShell?.setVoiceStatus?.('No compatible phone voice is installed for this language. Home Base AI voice backend still needs to be connected.',true);return false}
   const utterance=new SpeechSynthesisUtterance(sample);utterance.lang=selected.lang||prefs.locale;utterance.voice=selected;utterance.rate=.94;utterance.pitch=.92;utterance.onend=()=>{if(sequence===speechSequence)speechBusy=false};utterance.onerror=()=>{speechBusy=false;window.HomeBaseShell?.setVoiceStatus?.('Phone voice preview could not play. Check sound volume and try again.',true)};try{speechSynthesis.resume?.();speechSynthesis.speak(utterance);window.HomeBaseShell?.setVoiceStatus?.('Phone voice preview · AI voice backend not connected yet.',true);return true}catch{speechBusy=false;return false}
  }
 }
 // iPhone's built-in voice can stay silent on one long utterance after the microphone
 // was in use. Speak sentence-sized pieces and, if nothing starts, try once more, then
 // say so on screen instead of going quiet.
 function speechChunks(text,max=220){
  const sentences=String(text||'').replace(/\s+/g,' ').trim().match(/[^.!?]+(?:[.!?]+|$)/g)||[];const out=[];let cur='';
  for(const raw of sentences){const sentence=raw.trim();if(!sentence)continue;if(sentence.length>max){if(cur){out.push(cur);cur='';}for(let i=0;i<sentence.length;i+=max)out.push(sentence.slice(i,i+max).trim());continue;}if(cur&&(cur+' '+sentence).length>max){out.push(cur);cur=sentence;}else cur=cur?cur+' '+sentence:sentence;}
  if(cur)out.push(cur);return out.filter(Boolean);
 }
 function speakPieces(parts,voice,sequence,finish,failed,wait=3000){
  let tries=0;
  const attempt=()=>{
   let i=0,started=false;tries++;
   const next=()=>{if(sequence!==speechSequence)return;if(i>=parts.length){finish();return;}const u=new SpeechSynthesisUtterance(parts[i++]);u.rate=voice.rate;u.pitch=voice.pitch;u.volume=voice.volume;u.lang=voice.lang;u.voice=voice.voice;u.onstart=()=>{started=true};u.onend=next;u.onerror=e=>{if(sequence!==speechSequence||e?.error==='interrupted'||e?.error==='canceled')return;started=true;failed();};speechSynthesis.speak(u);};
   try{speechSynthesis.cancel?.();speechSynthesis.resume?.();next();}catch{failed();return;}
   setTimeout(()=>{if(sequence!==speechSequence||started||speechSynthesis.speaking)return;if(tries<2){attempt();return;}try{speechSynthesis.cancel?.()}catch{}failed();},wait);
  };
  attempt();
 }
 function save(){const {location,destination,...settings}=state;write('homeBaseDispatchState',settings);}
 function setMode(mode){if(!D.MODES.includes(mode))return;state.mode=mode;q('#copilotMode').value=mode;save();update(true);say('Copy. Switching to '+mode.toLowerCase()+'.');}
 function periodRecords(period='day'){
  const today=HomeBaseEarnings.dayKey(new Date(),marketTimeZone),start=period==='week'?HomeBaseEarnings.periodStart('week',today):today;
  return (window.HomeBaseDriverRecords?.()||[]).filter(r=>{const day=HomeBaseEarnings.recordDay(r,marketTimeZone);return day&&day>=start&&day<=today;});
 }
 function currentTotals(period='day'){return D.ledgerTotals(periodRecords(period),state.vehicle||{});}
 function goalTotals(){return currentTotals(state.goal?.period||'day');}
 function saveTrips(){const legacy=read('homeBaseTripRows',[]).filter(r=>!r?.record_id);write('homeBaseTripRows',[...legacy,...trips]);}
 function refreshTrips(){trips=read('homeBaseTripRows',[]).filter(r=>r?.record_id);}
 function trackedApps(){const HP=window.HomeBasePlatforms,before=Array.isArray(state.platforms)?state.platforms:currentApps.map(a=>a.name);return HP?[...new Set([...availableApps.map(a=>a.name),...before])].filter(n=>HP.choice(n)??before.includes(n)):before.slice();}
 function context(){
  state.location=currentLocation;const vehicle=state.vehicle||{},history=window.HomeBaseDriverRecords?.()||[],rates=[];for(const platform of [...new Set(history.map(r=>r.platform))]){if(window.HomeBasePlatforms?.choice(platform)===false)continue;const rows=history.filter(r=>r.platform===platform&&r.payType==='gross'&&r.hoursType==='online'&&r.hours>0&&String(r.id).startsWith('shift:')&&Number.isFinite(r.miles));const hours=rows.reduce((s,r)=>s+r.hours,0);if(rows.length&&Number.isFinite(vehicle.fuelCostPerMile)&&Number.isFinite(vehicle.reservePerMile)){const net=rows.reduce((sum,r)=>sum+r.earnings-((r.costs>0?r.costs:r.miles*vehicle.fuelCostPerMile)+r.miles*vehicle.reservePerMile),0);rates.push({platform,netHourly:net/hours});}}; // Comparable net online-hour data only; never use booked rates here.
  const events=activeDemandSources.filter(e=>e.eventStart).map(e=>({name:e.name,start:e.eventStart,verified:!!e.tags?.source&&!e.tags?.forecast}));
  const zones=demandAreas.filter(a=>a.areaType==='neighborhood').map(a=>{const bounds=geometryBounds(a.feature.geometry);return{name:a.name,score:demandAreaScore(a,new Date()),location:bounds?[(bounds[0]+bounds[2])/2,(bounds[1]+bounds[3])/2]:null,provenance:'PREDICTED'};});
  // The driver's own choice of apps comes first, then the availability they saved here before, then the market's list. No invented geofence.
  const platforms=trackedApps();
  state.radiusMiles=Number(readProfile().radius)||25;return{locationAt,platforms,rates,events,zones,shiftHours:read('homeBaseActiveShift',null)?.startedAt?(Date.now()-Date.parse(read('homeBaseActiveShift',{}).startedAt))/3600000:null,activeTrip:state.activeTrip===true||read('homeBasePassengerTrip',false)===true,waitMinutes:state.waitStartedAt?(Date.now()-Date.parse(state.waitStartedAt))/60000:0,opportunity:state.opportunity||{},airport:null};
 }
 function log(rec){const row={recommendation_id:crypto.randomUUID(),recorded_at:new Date().toISOString(),model_version:D.VERSION,recommendation:rec,outcome:null};logs.push(row);logs=logs.slice(-500);write('homeBaseDispatchLog',logs);return row;}
 function update(force=false){
  refreshTrips();if(state.homeAfterGoal&&D.goalProgress(state.goal||{},goalTotals()).remaining===0){state.mode='GET ME HOME';state.homeAfterGoal=false;save();}
  if(lastOffer&&last?.recommendation.trip_score!==undefined&&Date.now()-Date.parse(last.recorded_at)<120000&&!force)return;const rec=D.recommend(state,context()),fingerprint=JSON.stringify([rec.action,rec.platform,rec.factors,state.mode]);
  if(force||fingerprint!==lastFingerprint){last=log(rec);lastFingerprint=fingerprint;pendingAction=rec.platform?{platform:rec.platform==='Empower'?'Uber':rec.platform,action:rec.platform==='Empower'?'pause_requests':'resume_requests'}:null;q('#copilotAction').textContent=rec.voice;if(voiceEnabled&&!force&&!state.paused)say(rec.voice);}
  const totals=currentTotals();q('#copilotGross').textContent=money(totals.gross);q('#copilotNet').textContent=money(totals.net);q('#copilotHourly').textContent=money(totals.grossOnlineHourly);
  const goal=D.goalProgress(state.goal||{},goalTotals());q('#copilotGoal').hidden=goal.remaining===null;q('#copilotGoal').textContent=goal.remaining!==null?money(goal.remaining)+' left ('+(state.goal?.period==='week'?'week':'today')+') · '+(goal.eta?'recorded pace: '+new Date(goal.eta).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):'need online hours for ETA'):'No earnings target set';
  q('#copilotExplanation div').innerHTML=(last?.recommendation.factors||[]).map(f=>'<p>'+esc(typeof f==='string'?f:f.why)+'</p>').join('')+'<p>Predicted · confidence '+(last?.recommendation.confidence??0)+'% (evidence heuristic, not a calibrated probability). Platform actions are advisory.</p>';
  q('#copilotMode').value=state.mode;q('#copilotDo').disabled=!pendingAction;queueLayout();
 }
 async function doAction(){if(!pendingAction){say('No platform action is pending.');return;}const result=await new D.PlatformAdapter(pendingAction.platform).execute(pendingAction.action);say(result.message);if(last){last.outcome={...last.outcome,execution:result.status,executed:result.executed};write('homeBaseDispatchLog',logs);}}
 let aiFailure='';
 function command(raw,parsed){
 if(raw&&!parsed)window.HomeBaseShell?.logChat?.('user',raw);
 const prefs=getVoicePrefs();
 // Free plan: the built-in AI answers on the phone. Driving commands (modes,
 // pause, minimums) still go to the command parser first.
 // "Mute safety alerts" / "turn on traffic alerts": spoken weather and traffic warnings.
 const safetyToggle=raw&&!parsed&&String(raw).match(/\b(mute|silence|stop|turn off|disable|unmute|turn on|enable|start)\b.*\b(safety|traffic|weather|accident)\b.*\b(alerts?|warnings?)\b/i);
 if(safetyToggle&&window.HomeBaseSafety){const on=/unmute|turn on|enable|start/i.test(safetyToggle[1]);window.HomeBaseSafety.setEnabled(on);return say(on?'Spoken safety alerts are on. I will warn you about weather alerts and nearby crashes or closures.':'Spoken safety alerts are muted. Say turn on safety alerts to hear them again.');}
 const builtin=window.HomeBaseInternalAI?.plan?.()==='builtin';if(raw&&(parsed||builtin||!state.aiUnderstanding))voiceTrace('routed','r-'+Date.now(),(parsed?'command '+String(parsed.type||''):builtin?'phone answer (plan '+(window.HomeBaseInternalAI?.plan?.()||'')+')':'AI switched off'));
 // "Let's talk" / "go live" opens GPT Live (metered minutes) from the free phone voice.
 const wake=raw&&!parsed&&String(raw).match(/^(.*?)\b(let'?s talk|go live|live mode|talk live|start live)\b[,.!?\s]*(.*)$/i);
 // With GPT Live off, the whole question goes to Claude like any other voice question.
 if(wake&&window.HomeBaseLiveAssistant?.startLive&&window.HomeBaseInternalAI?.gptVoice?.()===true){const question=(wake[3]||'').trim();window.HomeBaseLiveAssistant.startLive({question});return;}
 const spoken=t=>String(t).replace(/^\s*[-*•]\s+/gm,'').replace(/\*\*/g,'').replace(/\n+/g,' ');
 if(raw&&!parsed&&builtin){const cmd=HomeBaseLanguages.parseCommand(raw,prefs.locale)||(prefs.language==='en'?D.parseCommand(raw):null);if(!cmd||cmd.type==='unknown'){const r=window.HomeBaseInternalAI.ask(raw);if(r.handled)return say(spoken(r.answer));}}
 if(raw&&!parsed&&!builtin&&state.aiUnderstanding&&window.HomeBaseAgentBridge){cancelSpeech();const pendingReply=replySequence;speechBusy=true;const turn='v-'+Date.now();try{localStorage.setItem(TRACE_KEY,JSON.stringify({turn}))}catch{}aiThinking=true;const done=()=>{aiThinking=false;try{localStorage.removeItem(TRACE_KEY)}catch{}};const state0=()=>'seq '+(pendingReply===replySequence?'same':'moved')+' · voice '+(voiceEnabled?'on':'off')+' · '+document.visibilityState;const onError=e=>voiceTrace('js_error',turn,String(e?.message||e?.reason?.message||e?.reason||'error'));window.addEventListener('error',onError);window.addEventListener('unhandledrejection',onError);const unwatch=()=>{window.removeEventListener('error',onError);window.removeEventListener('unhandledrejection',onError)};setTimeout(unwatch,90000);const onHidden=()=>{if(document.hidden)voiceTrace('hidden',turn,state0())};document.addEventListener('visibilitychange',onHidden);setTimeout(()=>document.removeEventListener('visibilitychange',onHidden),90000);voiceTrace('asked',turn,state0());q('#copilotStatus').textContent='Home Base AI · thinking…';window.HomeBaseShell?.setVoiceStatus?.('Home Base AI · thinking…',true);let timedOut=false;const request=window.HomeBaseAgentBridge(raw,{...prefs,channel:'voice'});visibleTimeout(request,AI_ANSWER_TIMEOUT_MS,'ai_timeout').catch(error=>{if(error?.code==='ai_timeout'){timedOut=true;voiceTrace('timeout',turn,state0());request.then(late=>{const text=String(late||'').trim();voiceTrace('late_answer',turn,'chars '+text.length);if(text){window.HomeBaseShell?.logChat?.('assistant',text);window.HomeBaseShell?.setVoiceStatus?.(text,true)}}).catch(e=>voiceTrace('late_error',turn,String(e?.code||e?.message||e)))}throw error}).then(answer=>{done();voiceTrace('answer',turn,'chars '+String(answer||'').length+' · '+state0());if(pendingReply!==replySequence){window.HomeBaseShell?.logChat?.('assistant',answer);window.HomeBaseShell?.setVoiceStatus?.(answer,true);return;}speechBusy=false;Promise.resolve().then(()=>say(answer,{answer:true,turn})).catch(e=>{voiceTrace('say_error',turn,String(e?.message||e));window.HomeBaseShell?.logChat?.('assistant',answer);window.HomeBaseShell?.setVoiceStatus?.(answer,true)});}).catch(error=>{done();voiceTrace('error',turn,String(error?.code||'')+' '+String(error?.message||error).slice(0,200)+' · '+state0());if(pendingReply!==replySequence){const why=window.HomeBaseAgentClient?.describeError?.(error)||'Home Base AI could not answer.';window.HomeBaseShell?.logChat?.('assistant',why);window.HomeBaseShell?.setVoiceStatus?.(why,true);return;}speechBusy=false;if(timedOut)window.HomeBaseShell?.setVoiceStatus?.('Home Base AI took too long to answer. Its answer will appear in the chat if it arrives.',true);aiFailure=window.HomeBaseAgentClient?.describeError?.(error)||'Home Base AI could not answer.';const r=window.HomeBaseInternalAI?.ask?.(raw);if(r?.handled){const reason=aiFailure;aiFailure='';window.HomeBaseShell?.setVoiceStatus?.(reason,true);return say(spoken(r.answer));}return command(raw,{type:'model_fallback'});});return;}
 if(raw&&!parsed&&!state.aiUnderstanding&&/(busiest|busy\s+(?:area|zone|neighborhood)|best\s+(?:area|zone|neighborhood)|hotspot|zona\s+(?:más\s+)?(?:activa|ocupada|movida)|área\s+(?:más\s+)?(?:activa|ocupada)|d[oó]nde\s+(?:hay|est[aá])\s+(?:m[aá]s\s+)?demanda)/i.test(raw)){
  const zones=context().zones.filter(z=>Number.isFinite(z.score)).sort((a,b)=>b.score-a.score).slice(0,3);
  if(zones.length)return say('Right now, the highest-scoring demand areas are '+zones.map(z=>z.name).join(', ')+'. This is a Home Base prediction, not a guarantee of ride requests.');
 }
 const c=parsed||HomeBaseLanguages.parseCommand(raw,prefs.locale)||(prefs.language==='en'?D.parseCommand(raw):{type:'unknown'});if(c.type==='offer_query')return say(lastOffer&&last?.recommendation.trip_score!==undefined?last.recommendation.voice:'Enter or import the offer details while parked. I cannot read offers from another app.');if(c.type==='radius'){if(c.anchor)return say('Set '+c.anchor+' as your private base while parked, then ask for a distance limit.');state.maxDistance=c.value;save();update(true);return say('Copy. Stay within '+c.value+' miles of your base.');}if(c.type==='minimum'){state[c.metric==='mile'?'minimumMile':'minimumHourly']=c.value;state.mode='CUSTOM TARGET';save();update(true);return say('Copy. Minimum set to '+money(c.value)+' per '+c.metric+'.');}if(c.type==='deadline'){const deadline=new Date();deadline.setHours(c.hour,c.minute,0,0);if(deadline<Date.now())deadline.setDate(deadline.getDate()+1);state.goal={...state.goal,deadline:deadline.toISOString()};state.mode='GET ME HOME';save();update(true);return say('Copy. Home target '+deadline.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+'.');}if(c.type==='airport_query'){const buckets=providerFlightPoints.filter(p=>p.tags?.flightHour&&Date.parse(p.tags.flightHour)>=Date.now()&&Date.parse(p.tags.flightHour)<Date.now()+2*3600000);const arrivals=buckets.reduce((s,p)=>s+(p.tags.arrivals||0),0);return say(buckets.length?arrivals+' scheduled airport arrivals in the next two hours. Queue wait is unverified; schedules are not ride requests.':'Airport queue and current arrival activity are unverified. Check the driver app before entering.');}if(c.type==='target'){const totals=currentTotals(c.period||'day'),metric=c.kind==='net'?totals.net:totals.gross;if(c.additional&&metric===null)return say('I need recorded '+(c.kind==='net'?'net profit':'earnings')+' before setting an additional target.');state.goal={kind:c.kind||'revenue',period:c.period||'day',amount:c.additional?metric+c.amount:c.amount};state.homeAfterGoal=c.thenHome;if(c.midnight){const deadline=new Date();deadline.setDate(deadline.getDate()+1);deadline.setHours(0,0,0,0);state.goal.deadline=deadline.toISOString();}save();update(true);return say('Copy. Target set to '+money(state.goal.amount)+(c.thenHome?', then home.':'.'));}if(c.type==='mode')return setMode(c.mode);if(c.type==='why')return say((last?.recommendation.factors||[]).slice(0,moving?2:4).map(f=>typeof f==='string'?f:f.why).join('. ')||'No recommendation is available.');if(c.type==='repeat')return say(last?.recommendation.voice||'No current plan.');if(c.type==='do it')return doAction();if(c.type==='pause'){state.paused=true;save();update(true);return say('Copy. Recommendations paused.');}if(c.type==='resume'){state.paused=false;save();update(true);return say('Copy. '+last.recommendation.voice);}if(c.type==='quiet'){quietUntil=Date.now()+c.minutes*60000;cancelSpeech();q('#copilotStatus').textContent='Quiet for '+c.minutes+' minutes';return;}if(c.type==='ignore'){if(last){last.outcome={followed:false};write('homeBaseDispatchLog',logs);}return say('Copy. Recommendation ignored.');}if(c.type==='earnings'){const t=currentTotals(),g=D.goalProgress(state.goal||{},goalTotals());return say(c.remaining?(g.remaining!==null?money(g.remaining)+' remains.':'Set a target while parked.'):(t.gross!==null?money(t.gross)+' recorded today. '+(t.net!==null?money(t.net)+' estimated net.':'Net needs full mileage and vehicle costs.'):'No earnings recorded today.'));}if(c.type==='copy')return say('Copy.');
 if(c.type==='plan'||c.type==='go ahead'){update(true);return say(last.recommendation.voice);}
 if(c.type==='model_fallback'||c.type==='unknown'){
  update(true);
  const zones=context().zones.filter(z=>Number.isFinite(z.score)).sort((a,b)=>b.score-a.score).slice(0,3);
  const best=zones[0], rec=last?.recommendation;
  if(aiFailure){const reason=aiFailure;aiFailure='';window.HomeBaseShell?.setVoiceStatus?.(reason,true);if(rec?.voice)return say(reason+' Meanwhile, the on-phone plan: '+rec.voice);return say(reason);}
  if(rec?.voice)return say(rec.voice+' Home Base is using its local predictive model because live AI or provider data is unavailable.');
  if(best)return say('Home Base model fallback: '+best.name+' is the highest-scoring area right now, followed by '+zones.slice(1).map(z=>z.name).join(' and ')+'. This is predicted demand, not live platform data.');
  return say('Home Base is in model fallback mode. I can still use your saved goals, earnings, demand history and local prediction engine while live services recover.');
 }
 say('Home Base is in model fallback mode. Ask for the plan, demand, earnings, airport strategy, or a route toward your goal.');}
 function stopConversation(message='Voice conversation stopped. Tap the voice button to talk again.'){
  try{const pending=JSON.parse(localStorage.getItem(TRACE_KEY)||'null');if(pending?.turn)voiceTrace('stopped',pending.turn,String(message).slice(0,80))}catch{}
  conversationActive=false;voiceEnabled=false;finishByTap=null;try{recognition?.abort()}catch{}listening=false;cancelSpeech();q('#copilotListen').textContent='Talk';q('#copilotListen').setAttribute('aria-label','Start voice conversation');q('#copilotListen').setAttribute('aria-pressed','false');q('#copilotStatus').textContent=message;window.HomeBaseShell?.setVoiceStatus?.(message);
 }
 // When the phone can't take speech, open the chat with the keyboard ready instead of going silent.
 function typeInstead(){try{window.HomeBaseShell?.openChat?.();window.HomeBaseChat?.focus?.()}catch{}}
 async function listen({resume=false}={}){
  const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!Recognition){conversationActive=false;const message='Voice input is not available in this app view. Type your question in the chat; Home Base AI answers there.';q('#copilotStatus').textContent=message;window.HomeBaseShell?.setVoiceStatus?.(message,true);typeInstead();return;}
  // A second tap on the voice button stops the recording, never the reply. While the microphone is
  // still recording, the words already heard are sent as the question; while Home Base is thinking,
  // the microphone stays off but the answer is still spoken. A tap while it is talking stops the talking.
  if(!resume&&(listening||conversationActive||speechBusy)){if(listening&&finishByTap?.())return;if(!listening&&aiThinking){conversationActive=false;q('#copilotListen').textContent='Talk';q('#copilotListen').setAttribute('aria-pressed','false');window.HomeBaseShell?.setVoiceStatus?.('Microphone off · Home Base AI will answer out loud',true);return;}stopConversation();return;}
  if(listening||speechBusy)return;
  if(!resume){
   cancelSpeech();unlockSpeech();unlockAiAudio();conversationActive=true;voiceEnabled=true;quietUntil=0;speechBusy=false;emptyVoiceTurns=0;
   q('#copilotStatus').textContent='Requesting microphone…';window.HomeBaseShell?.setVoiceStatus?.('Starting microphone…');
   if(!await ensureMicrophone()){conversationActive=false;voiceEnabled=false;q('#copilotStatus').textContent='Microphone permission needed · tap Talk after allowing access';return;}
  }else if(!conversationActive||getVoicePrefs().conversation===false)return;
  recognition=new Recognition();recognition.lang=getVoicePrefs().locale||'en-US';recognition.interimResults=true;recognition.continuous=false;recognition.maxAlternatives=1;
  let failed=false,finalTranscript='',latest='',sent=false,silenceTimer=null;
  // iPhone Safari often never marks speech final, so the latest words are sent
  // after a short pause or when the microphone closes. Each turn is sent once.
  const listenId='l-'+Date.now();voiceTrace('listen',listenId,resume?'resume':'tap');
  const deliver=text=>{text=String(text||'').trim();if(sent||!text)return false;sent=true;finishByTap=null;clearTimeout(silenceTimer);emptyVoiceTurns=0;voiceTrace('heard',listenId,'chars '+text.length);command(text);return true;};
  const session=recognition;finishByTap=()=>{if(sent||!latest||recognition!==session)return false;conversationActive=false;voiceTrace('tap_stop',listenId,'chars '+latest.length);try{session.stop()}catch{}return deliver(latest);};
  const resetButton=()=>{listening=false;q('#copilotListen').textContent='Talk';q('#copilotListen').setAttribute('aria-label','Start voice conversation');q('#copilotListen').setAttribute('aria-pressed','false');};
  recognition.onstart=()=>{listening=true;q('#copilotListen').textContent='Listening';q('#copilotListen').setAttribute('aria-label','Stop voice conversation');q('#copilotListen').setAttribute('aria-pressed','true');q('#copilotStatus').textContent='Listening · speak naturally';window.HomeBaseShell?.setVoiceStatus?.('Listening…',true);};
  recognition.onresult=e=>{let interim='';for(let i=e.resultIndex;i<e.results.length;i++){const text=e.results[i][0]?.transcript||'';if(e.results[i].isFinal)finalTranscript+=text;else interim+=text}const heard=(finalTranscript||interim).trim();if(heard){latest=heard;window.HomeBaseShell?.setVoiceStatus?.('You · '+heard,true);}if(sent)return;if(finalTranscript.trim()){deliver(finalTranscript);try{recognition.stop()}catch{}return;}clearTimeout(silenceTimer);if(latest){const current=recognition;silenceTimer=setTimeout(()=>{if(sent||!latest)return;try{current.stop()}catch{}deliver(latest);},VOICE_SILENCE_MS);}};
  recognition.onerror=e=>{clearTimeout(silenceTimer);voiceTrace('mic_error',listenId,String(e.error||'')+' · sent '+sent+' · heard '+(latest?latest.length:0));if(e.error==='no-speech'&&latest&&!sent){deliver(latest);return;}if(sent)return;failed=true;if(e.error!=='aborted'){conversationActive=false;voiceEnabled=false}const message=({'not-allowed':'Allow microphone access for Home Base, then tap the voice button again.','service-not-allowed':'Speech input is blocked by this browser.','audio-capture':'Microphone unavailable. Check your audio connection, then try again.','no-speech':'I did not hear anything. Tap the voice button and try again.','network':'Speech recognition service is unavailable. Check your connection and try again.','aborted':'Voice conversation stopped.','language-not-supported':'This browser cannot recognize the selected language. Choose another language or browser.'})[e.error]||'Voice input stopped. Tap the voice button to retry.';q('#copilotStatus').textContent=message;window.HomeBaseShell?.setVoiceStatus?.(message,e.error==='not-allowed'||e.error==='service-not-allowed');if(['not-allowed','service-not-allowed','network','language-not-supported'].includes(e.error))typeInstead();};
  recognition.onend=()=>{clearTimeout(silenceTimer);resetButton();if(!failed&&!sent&&latest){deliver(latest);return;}if(!failed&&!sent&&!speechBusy&&conversationActive&&++emptyVoiceTurns>MAX_EMPTY_VOICE_TURNS){stopConversation('I did not catch that. Tap the voice button to try again, or type your question.');return;}if(!failed&&!speechBusy&&conversationActive&&getVoicePrefs().conversation!==false)setTimeout(()=>listen({resume:true}),240);else if(!failed&&!speechBusy)q('#copilotStatus').textContent='Tap Talk for a voice conversation · advisory';};
  q('#copilotStatus').textContent='Starting microphone…';
  let startTimer=setTimeout(()=>{if(!listening&&conversationActive){try{recognition?.abort()}catch{}resetButton();conversationActive=false;voiceEnabled=false;const message='Home Base could not open speech recognition. On iPhone, allow Microphone access and make sure Dictation is enabled, then tap again. You can type your question in the chat meanwhile.';q('#copilotStatus').textContent=message;window.HomeBaseShell?.setVoiceStatus?.(message,true);typeInstead()}},4500);
  const priorStart=recognition.onstart;
  recognition.onstart=()=>{clearTimeout(startTimer);priorStart?.()};
  const priorError=recognition.onerror;
  recognition.onerror=e=>{clearTimeout(startTimer);priorError?.(e)};
  const priorEnd=recognition.onend;
  recognition.onend=()=>{clearTimeout(startTimer);priorEnd?.()};
  try{recognition.start()}catch{clearTimeout(startTimer);resetButton();conversationActive=false;voiceEnabled=false;const message='Microphone could not start. Tap the voice button to retry, or type your question in the chat.';q('#copilotStatus').textContent=message;window.HomeBaseShell?.setVoiceStatus?.(message,true);typeInstead();}
 }
 function enableGps(){if(watch!==null)return;if(!navigator.geolocation)return;say('Starting foreground location updates.');watch=navigator.geolocation.watchPosition(pos=>{if(typeof locationMode!=='undefined'&&locationMode==='custom'){locationAt=null;return}state.location=[pos.coords.latitude,pos.coords.longitude];currentLocation=state.location;if(gpsMarker)gpsMarker.setLatLng(currentLocation);locationAt=new Date(pos.timestamp||Date.now()).toISOString();moving=Number.isFinite(pos.coords.speed)&&pos.coords.speed>2.2;document.getElementById('app').classList.toggle('dispatch-moving',moving);update();},()=>{locationAt=null;q('#copilotStatus').textContent='GPS unavailable. Allow location and retry.';},{enableHighAccuracy:true,maximumAge:10000,timeout:15000});}
 function feeds(){const times=typeof providerFeedTimes==='undefined'?{}:providerFeedTimes;const rows=Object.entries(providerStatuses||{}).map(([name,status])=>({name,sourceStatus:status,provenance:status==='active'?'LIVE':status==='stale'?'RECENT':'PREDICTED',observedAt:['active','stale'].includes(status)?(times[name]||null):null}));if(typeof weatherFeedAt!=='undefined')rows.push({name:'Open-Meteo weather',sourceStatus:weatherFeedAt?'active':'unavailable',provenance:weatherFeedAt?'LIVE':'PREDICTED',observedAt:weatherFeedAt,required:false});rows.push({name:'Demand model refresh',provenance:'PREDICTED',observedAt:null,required:false},{name:'Demand prediction',provenance:'PREDICTED',observedAt:null,required:false});feed=D.feedStatus(rows);renderFeedSignal();q('#copilotLive i').className='dispatch-live '+feed.color;q('#copilotLive span').textContent=feed.color==='green'?'Live feeds connected':feed.color==='yellow'?'Partial/recent feeds':'Offline / model only';}
 q('.dispatch-head').insertBefore(q('#copilotListen'),q('#copilotHide'));
 q('#copilotListen').setAttribute('aria-label','Start voice command');q('#copilotListen').setAttribute('aria-pressed','false');q('#copilotStatus').setAttribute('role','status');
 q('#copilotMode').onchange=e=>setMode(e.target.value);q('#copilotListen').onclick=listen;q('#copilotWhy').onclick=()=>{command('',{type:'why'});if(!moving)q('#copilotExplanation').open=!q('#copilotExplanation').open;};q('#copilotIgnore').onclick=()=>command('',{type:'ignore'});q('#copilotDo').onclick=doAction;
 q('#copilotHide').onclick=()=>{collapsed=!collapsed;card.classList.toggle('collapsed',collapsed);q('#copilotHide').textContent=collapsed?'+':'−';q('#copilotHide').setAttribute('aria-label',collapsed?'Expand Copilot':'Minimize Copilot');};
 function showFeeds(){feeds();collapsed=false;card.classList.remove('collapsed');q('#copilotHide').textContent='−';q('#copilotExplanation').open=true;q('#copilotExplanation div').innerHTML=feed.rows.map(r=>'<p>'+esc(r.name)+' · '+esc(r.status)+' · '+esc(r.sourceStatus||'model')+' · '+esc(r.provenance)+(r.observedAt?' · '+esc(new Date(r.observedAt).toLocaleString()):'')+'</p>').join('');}
 q('#copilotLive').onclick=showFeeds;
 const existingFeed=document.getElementById('feedSignal');if(existingFeed){existingFeed.tabIndex=0;existingFeed.setAttribute('role','button');existingFeed.onclick=showFeeds;existingFeed.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();showFeeds();}};}
 function section(title){const s=document.createElement('section');s.className='dispatch-tools';s.innerHTML='<h3>'+title+'</h3>';workspaceContent.append(s);return s;}
 function attachProfile(){
  refreshTrips();
  const s=section('Copilot preferences & private destination'),v=state.vehicle||{},destination=read('homeBasePrivateDestination',{});
  const field=(name,label,value,type='number')=>'<label>'+label+'<input name="'+name+'" type="'+type+'" '+(type==='number'?'min="0" step="any"':'')+' value="'+esc(value??'')+'"></label>';
  s.innerHTML+='<p>Set these while parked. Home, Work and custom coordinates stay on this device.</p><form>'+field('driverName','Dispatch name',state.driverName||readProfile().name,'text')+'<label>Objective<select name="mode">'+D.MODES.map(m=>'<option '+(m===state.mode?'selected':'')+'>'+m+'</option>').join('')+'</select>'+ '</label><label>Goal type<select name="goalKind"><option value="revenue">Revenue</option><option value="net">Net profit</option></select></label><label>Goal period<select name="goalPeriod"><option value="day">Today</option><option value="week">This week</option></select></label>'+field('goalAmount','Target ($)',state.goal?.amount)+field('deadline','Home / goal deadline',state.goal?.deadline?new Date(Date.parse(state.goal.deadline)-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16):'','datetime-local')+field('minimumHourly','Minimum net $/hour',state.minimumHourly)+field('maxDistance','Maximum miles from base',state.maxDistance)+field('maxShiftHours','Maximum shift hours',state.maxShiftHours)+field('minimumMile','Minimum net $/mile',state.minimumMile)+field('acceptanceTarget','Diamond acceptance target (%)',state.acceptanceTarget)+'<label>Base type<select name="baseType"><option>HOME</option><option>WORK</option><option>CUSTOM DESTINATION</option></select></label>'+field('baseLat','Private base latitude',destination.coords?.[0])+field('baseLon','Private base longitude',destination.coords?.[1])+field('model','Vehicle',v.model||'','text')+field('fuelCostPerMile','Actual fuel $/mile',v.fuelCostPerMile)+field('reservePerMile','Maintenance + replacement $/mile',v.reservePerMile)+field('mpg','Actual MPG',v.mpg)+field('odometer','Odometer miles',v.odometer)+'<label class="wide"><span><input type="checkbox" name="diamond" '+(state.diamond?'checked':'')+'> Preserve Uber acceptance across modes</span></label><label class="wide"><span><input type="checkbox" name="paidRepositioning" '+(state.paidRepositioning!==false?'checked':'')+'> Prefer paid repositioning</span></label><label class="wide"><span><input type="checkbox" name="radioCue" '+(state.radioCue?'checked':'')+'> Subtle dispatcher cue</span></label><label class="wide"><span><input type="checkbox" name="aiUnderstanding" '+(state.aiUnderstanding?'checked':'')+'> Home Base AI answers voice questions (sends spoken requests to the AI)</span></label><button class="wide">Save Copilot settings</button></form><div class="dispatch-controls"><button id="copilotGps">Start foreground GPS</button><button id="copilotVoiceOn">Enable spoken advice</button><button id="copilotVoiceOff">Silence + stop microphone</button><button id="copilotPrivateClear">Clear private destination</button></div><p id="dispatchSaveStatus" role="status"></p><p>Vehicle audio follows your phone’s Bluetooth output. Browser voice support varies; there is no background wake word or Siri App Intent in this PWA.</p>';
  s.insertAdjacentHTML('beforeend','<details><summary>Fuel, maintenance & vehicle records</summary><p>Actual purchases stay separate from estimated reserves. Fuel consumed per mile requires mileage coverage; purchase amounts alone are not MPG.</p><form id="dispatchVehicleLog"><label>Record type<select name="type"><option>fuel</option><option>maintenance</option><option>tires</option><option>brakes</option><option>repair</option><option>charging</option><option>parking</option></select></label><label>Amount ($)<input name="amount" type="number" min="0" step="any" required></label><label>Odometer<input name="odometer" type="number" min="0" required></label><label>Date<input name="date" type="date" required></label><label>Gallons / kWh (optional)<input name="quantity" type="number" min="0" step="any"></label><button>Save vehicle record</button></form><div id="dispatchVehicleHistory"></div></details><details><summary>Vehicle replacement comparison</summary><p>Enter your own assumptions. This compares operating cost only, before acquisition, financing and resale value.</p><form id="dispatchVehicleCompare"><label>Total miles per week<input name="miles" type="number" min="0" required></label><label>Replacement fuel / charging $/mile<input name="energy" type="number" min="0" step="any" required></label><label>Replacement reserve $/mile<input name="reserve" type="number" min="0" step="any" required></label><button>Compare weekly costs</button></form><p id="dispatchVehicleComparison"></p></details>');
  const availability=document.createElement('fieldset');availability.className='wide';availability.innerHTML='<legend>Apps available to me · verify local eligibility</legend>'+[...new Set(['Uber','Empower','Lyft',...availableApps.filter(a=>a.kind==='delivery').map(a=>a.name)])].map(p=>'<label><input type="checkbox" name="availablePlatform" value="'+p+'" '+(trackedApps().includes(p)?'checked':'')+'> '+p+'</label>').join('');s.querySelector('form button').before(availability);
  const voiceField=document.createElement('label');voiceField.className='wide';voiceField.innerHTML='Dispatcher voice<select name="dispatcherVoice" id="dispatcherVoice"></select><span id="dispatcherVoiceStatus" role="status"></span>';s.querySelector('form button').before(voiceField);
  const populateVoices=()=>{if(!s.isConnected)return;const select=s.querySelector('#dispatcherVoice'),saved=select.dataset.loaded?select.value:state.voiceURI||'',voices=HomeBaseVoice.englishVoices(window.speechSynthesis?.getVoices()||[]),chosen=HomeBaseVoice.selectVoice(voices,saved);select.innerHTML='<option value="">Dispatcher · automatic</option>'+voices.map(v=>'<option value="'+esc(v.voiceURI)+'">'+esc(v.name)+' · '+esc(v.lang)+'</option>').join('');if(saved&&!voices.some(v=>v.voiceURI===saved)){const option=document.createElement('option');option.value=saved;option.textContent='Saved voice unavailable · automatic fallback';select.append(option);}select.value=saved;select.dataset.loaded='true';s.querySelector('#dispatcherVoiceStatus').textContent=chosen?'Using '+chosen.name+' with measured pacing and lower pitch.':'Device voices not listed yet. Dispatcher pacing uses the phone default.';};populateVoices();window.speechSynthesis?.addEventListener?.('voiceschanged',populateVoices);const voiceObserver=new MutationObserver(()=>{if(!s.isConnected){window.speechSynthesis?.removeEventListener?.('voiceschanged',populateVoices);voiceObserver.disconnect();}});voiceObserver.observe(workspaceContent,{childList:true});s.querySelector('#dispatcherVoice').onchange=()=>{state.voiceURI=s.querySelector('#dispatcherVoice').value;save();populateVoices();};
  const preview=document.createElement('button');preview.id='previewDispatcher';preview.type='button';preview.textContent='Preview dispatcher';s.querySelector('.dispatch-controls').prepend(preview);preview.onclick=()=>{if(moving)return;voiceEnabled=true;quietUntil=0;say('Standing by. Tell me the objective.',{address:true});};
  const voiceHelp=document.createElement('p');voiceHelp.textContent='Dispatcher delivery uses your available phone voices. Choose a voice and preview it while parked. Selection stays on this device.';voiceField.after(voiceHelp);
  const renderVehicle=()=>{s.querySelector('#dispatchVehicleHistory').innerHTML=(state.vehicle?.logs||[]).slice(-10).reverse().map(r=>'<p>'+esc(r.date)+' · '+esc(r.type)+' · '+money(r.amount)+' · odometer '+r.odometer+'</p>').join('');};renderVehicle();
  s.querySelector('#dispatchVehicleLog').onsubmit=e=>{e.preventDefault();if(moving)return;const f=new FormData(e.target),row={id:crypto.randomUUID(),type:f.get('type'),amount:Number(f.get('amount')),odometer:Number(f.get('odometer')),date:f.get('date'),quantity:f.get('quantity')===''?null:Number(f.get('quantity')),source:'USER-REPORTED'};state.vehicle={...state.vehicle,odometer:row.odometer,logs:[...(state.vehicle?.logs||[]),row].slice(-500)};save();renderVehicle();e.target.reset();};
  s.querySelector('#dispatchVehicleCompare').onsubmit=e=>{e.preventDefault();const f=new FormData(e.target),old=D.vehicleCost({miles:Number(f.get('miles')),fuelCostPerMile:state.vehicle?.fuelCostPerMile,reservePerMile:state.vehicle?.reservePerMile}),replacement=D.vehicleCost({miles:Number(f.get('miles')),fuelCostPerMile:Number(f.get('energy')),reservePerMile:Number(f.get('reserve'))});s.querySelector('#dispatchVehicleComparison').textContent=old!==null?'Current '+money(old)+' / week; replacement '+money(replacement)+' / week; modeled difference '+money(old-replacement)+'.':'Enter current vehicle costs first.';};
  const form=s.querySelector('form');form.elements.baseLat.min='-90';form.elements.baseLon.min='-180';form.elements.goalKind.value=state.goal?.kind||'revenue';form.elements.goalPeriod.value=state.goal?.period||'day';form.elements.baseType.value=destination.type||'HOME';
  form.onsubmit=e=>{e.preventDefault();try{const f=new FormData(form),n=k=>f.get(k)===''?null:Number(f.get(k));state.driverName=String(f.get('driverName'));state.mode=String(f.get('mode'));state.goal={kind:f.get('goalKind'),period:f.get('goalPeriod'),amount:n('goalAmount'),deadline:f.get('deadline')?new Date(f.get('deadline')).toISOString():null};for(const key of ['minimumHourly','maxDistance','maxShiftHours','minimumMile','acceptanceTarget'])state[key]=n(key);state.vehicle={...state.vehicle,model:String(f.get('model')),fuelCostPerMile:n('fuelCostPerMile'),reservePerMile:n('reservePerMile'),mpg:n('mpg'),odometer:n('odometer')};state.diamond=f.has('diamond');state.paidRepositioning=f.has('paidRepositioning');state.costPerMile=state.vehicle.fuelCostPerMile!==null&&state.vehicle.reservePerMile!==null?state.vehicle.fuelCostPerMile+state.vehicle.reservePerMile:null;const chosen=f.getAll('availablePlatform'),changed=[...form.querySelectorAll('[name=availablePlatform]')].map(box=>box.value).filter(n=>trackedApps().includes(n)!==chosen.includes(n));if(!chosen.length)throw Error('Keep at least one app on.');state.platforms=chosen;if(changed.length&&window.HomeBasePlatforms){window.HomeBasePlatforms.setTracked(Object.fromEntries(changed.map(n=>[n,chosen.includes(n)])));document.dispatchEvent(new Event('homebase:apps-changed'));}state.radioCue=f.has('radioCue');state.aiUnderstanding=f.has('aiUnderstanding');const lat=n('baseLat'),lon=n('baseLon');if(lat!==null&&lon!==null){if(Math.abs(lat)>90||Math.abs(lon)>180)throw Error('Invalid destination coordinates.');state.destination=[lat,lon];write('homeBasePrivateDestination',{type:f.get('baseType'),coords:state.destination});}save();update(true);s.querySelector('#dispatchSaveStatus').textContent='Saved on this device.';}catch(e){s.querySelector('#dispatchSaveStatus').textContent=e.message;}};
  s.querySelector('#copilotGps').onclick=enableGps;s.querySelector('#copilotVoiceOn').onclick=()=>{voiceEnabled=true;say('Standing by. Tap Talk when you are ready.',{address:true});};s.querySelector('#copilotVoiceOff').onclick=()=>{voiceEnabled=false;cancelSpeech();recognition?.abort();q('#copilotStatus').textContent='Voice off · microphone stopped';};s.querySelector('#copilotPrivateClear').onclick=()=>{state.destination=null;localStorage.removeItem('homeBasePrivateDestination');attachRefresh();};
 }
 function attachRefresh(){renderProfile();update(true);}
 function attachEarnings(){
  refreshTrips();
  const s=section('Trip intelligence · enter offers while parked');
  s.innerHTML+='<p>Offers are estimates until marked completed. Times are minutes; distances are miles. Screenshot coverage defaults to unknown.</p><form id="dispatchOffer"><label>Platform<select name="platform"><option>Uber</option><option>Empower</option><option>Lyft</option></select></label><label>Source<select name="source"><option value="manual">Manual</option><option value="screenshot">Screenshot</option><option value="csv">CSV reviewed entry</option></select></label>'+['fare','pickup_time','pickup_distance','trip_time','trip_distance','tip','bonus','unreimbursed_tolls'].map(k=>'<label>'+esc(k.replace(/_/g,' '))+'<input name="'+k+'" type="number" min="0" step="any" '+(['fare','pickup_time','pickup_distance','trip_time','trip_distance'].includes(k)?'required':'')+'></label>').join('')+'<label>Origin<input name="origin"></label><label>Destination<input name="destination"></label><label>Actual trip timestamp<input name="request_time" type="datetime-local"></label><label>Coverage<select name="completeness"><option>unknown</option><option>partial</option><option>complete</option></select></label><label class="wide"><span><input name="mapDestination" type="checkbox"> Use selected map destination coordinates for reposition scoring</span></label><button class="wide">Score offer</button></form><p id="dispatchScore" role="status"></p><div class="dispatch-controls"><button id="dispatchComplete" disabled>Record completed trip</button><button id="dispatchTripStart">Passenger trip started</button><button id="dispatchOutcome">Record recommendation outcome</button></div><details><summary>Import reviewed trip/evidence JSON</summary><p>Import normalized trip JSON or a Home Base evidence pack. Image OCR and private platform APIs are not connected. Do not invent missing timestamps or pickup miles.</p><input id="dispatchImport" type="file" accept=".json,application/json"></details><div class="dispatch-controls"><button id="dispatchExport">Export private dispatch data</button><button id="dispatchServerScore">Validate offer with account engine</button><button id="dispatchCloudSave">Save private dispatch data to account</button><button id="dispatchCloudLoad">Load account dispatch data</button></div><p id="dispatchDataStatus" role="status"></p><div id="dispatchEvidence"></div>';
  s.querySelector('#dispatchOffer').onsubmit=e=>{e.preventDefault();if(moving)return;try{const f=new FormData(e.target),raw=Object.fromEntries(f);for(const k of ['fare','pickup_time','pickup_distance','trip_time','trip_distance','tip','bonus','unreimbursed_tolls'])raw[k]=raw[k]===''?null:Number(raw[k]);raw.record_id=crypto.randomUUID();raw.request_time=raw.request_time?new Date(raw.request_time).toISOString():null;raw.pickup_location=locationMode==='current'&&locationAt&&Date.now()-Date.parse(locationAt)<120000&&currentLocation?currentLocation.slice():null;state.location=raw.pickup_location;raw.dropoff_location=f.has('mapDestination')&&selectedDestination?selectedDestination.slice():null;raw.confidence=raw.source==='screenshot'?.6:.8;raw.status='offer';lastOffer=D.normalizeTrip(raw);const learned=D.learn(logs.flatMap(l=>l.outcome?[l.outcome]:[])),score=D.scoreTrip(lastOffer,state,{...learned.weights,...state.weights});lastOfferEvaluation=score;last=log({...score,action:score.action,voice:score.voice});lastFingerprint='offer';pendingAction=score.trip_score===null?null:{platform:lastOffer.platform,action:score.action==='consider_skip'?'decline_trip':'accept_trip'};say(score.voice);s.querySelector('#dispatchScore').textContent='Score '+(Number.isFinite(score.trip_score)?Math.round(score.trip_score):'unavailable')+' · '+money(score.net_offer_hourly)+'/pickup + trip hour · '+(score.home_progress!==null?score.home_progress.toFixed(1)+' straight-line miles toward destination':'destination progress unknown')+' · '+(score.paid_miles_to_destination_percent!==null?score.paid_miles_to_destination_percent.toFixed(0)+'% paid miles toward destination':'paid-mile direction unknown');q('#copilotExplanation div').innerHTML=score.factors.map(f=>'<p>'+esc(f.why)+' · '+f.value.toFixed(1)+'</p>').join('');q('#copilotDo').disabled=!pendingAction;s.querySelector('#dispatchComplete').disabled=false;}catch(err){s.querySelector('#dispatchScore').textContent=err.message;}};
  s.querySelector('#dispatchComplete').onclick=()=>{if(!lastOffer||moving)return;const progress=lastOfferEvaluation||D.reposition(lastOffer,state);if(state.paidRepositioning!==false&&state.destination&&((progress.home_progress!==null&&progress.home_progress<-5)||(state.maxDistance>0&&progress.distance_after>state.maxDistance))){state.recovery={active:true,tripId:lastOffer.record_id};}else if(state.recovery?.active&&progress.distance_after!==null&&progress.distance_after<=(state.maxDistance||5)){state.recovery=null;}const merged=D.mergeTrips(trips,[{...lastOffer,status:'completed'}]);trips=merged.rows;saveTrips();s.querySelector('#dispatchDataStatus').textContent='Completed trip saved. Keep actual tips and final fare accurate; offers are not API records.';s.querySelector('#dispatchComplete').disabled=true;lastOffer=null;lastOfferEvaluation=null;state.activeTrip=false;save();update(true);};
  s.querySelector('#dispatchTripStart').onclick=()=>{state.activeTrip=true;save();say('Copy. Finish the current trip. I will reassess after drop-off.');};
  s.querySelector('#dispatchOutcome').onclick=()=>{if(moving||!last)return;const form=document.createElement('form');form.innerHTML='<label>Followed recommendation?<select name="followed"><option value="true">Yes</option><option value="false">No</option></select></label>'+['net','minutes','miles','nextWaitMinutes','nextEarnings'].map(k=>'<label>'+k+'<input name="'+k+'" type="number" '+(k==='net'?'':'min="0"')+' step="any" required></label>').join('')+'<button>Save actual outcome</button>';s.append(form);const rec=last;form.onsubmit=e=>{e.preventDefault();const f=new FormData(form);rec.outcome={followed:f.get('followed')==='true',...Object.fromEntries(['net','minutes','miles','nextWaitMinutes','nextEarnings'].map(k=>[k,Number(f.get(k))]))};write('homeBaseDispatchLog',logs);form.remove();s.querySelector('#dispatchDataStatus').textContent='Outcome saved. '+D.learn(logs.flatMap(l=>l.outcome?[l.outcome]:[])).status;};};
  s.querySelector('#dispatchImport').onchange=async e=>{try{const file=e.target.files[0];if(!file||file.size>10*1024*1024)throw Error('Choose JSON smaller than 10 MB.');const payload=JSON.parse(await file.text()),incoming=Array.isArray(payload)?payload:payload.trips||[];if(incoming.some(r=>r.source==='provider'))throw Error('Provider authority requires a server integration.');const merged=D.mergeTrips(trips,incoming);trips=merged.rows;saveTrips();if(payload.format==='home-base-driver-evidence'){evidence=payload;write('homeBaseDriverEvidence',payload);}if(payload.driverPreferences){const preferences=payload.driverPreferences;for(const key of ['mode','driverName','diamond','paidRepositioning'])if(preferences[key]!==undefined)state[key]=preferences[key];if(preferences.vehicle)state.vehicle={...state.vehicle,...preferences.vehicle};save();}s.querySelector('#dispatchDataStatus').textContent=merged.added+' trips added; '+merged.duplicates+' duplicates skipped. Evidence summaries stay separate from the earnings ledger.';renderEvidence(s);update(true);}catch(err){s.querySelector('#dispatchDataStatus').textContent=err.message;}};
  s.querySelector('#dispatchExport').onclick=()=>hbDownload('home-base-dispatch-private.json','application/json',JSON.stringify({format:'home-base-dispatch',trips,recommendations:logs,evidence,settings:read('homeBaseDispatchState',{})},null,2));
  s.querySelector('#dispatchServerScore').onclick=async()=>{try{if(!lastOffer)throw Error('Score an offer first.');const r=await HomeBaseAccounts.backend.evaluateDispatch({operation:'score',trip:lastOffer,state:{mode:state.mode,vehicle:state.vehicle,fuelCostPerMile:state.vehicle?.fuelCostPerMile,reservePerMile:state.vehicle?.reservePerMile}});s.querySelector('#dispatchDataStatus').textContent='Account engine score: '+(r.trip_score??'unavailable')+' · advisory · destination withheld for privacy.';}catch(err){s.querySelector('#dispatchDataStatus').textContent=err.message;}};
  s.querySelector('#dispatchCloudSave').onclick=async()=>{try{const b=HomeBaseAccounts.backend;const me=await b.getUser();if(localStorage.getItem('homeBaseCloudOwner')!==me.id)throw Error('Link this device in Profile before saving dispatch data.');const settings=Object.fromEntries(['mode','goal','minimumHourly','minimumMile','maxDistance','maxShiftHours','acceptanceTarget','driverName','vehicle','diamond','paidRepositioning','weights','platforms','radioCue'].filter(k=>state[k]!==undefined).map(k=>[k,state[k]]));await b.saveDispatchState(settings);const result=await b.saveDispatchTrips(trips);for(const row of logs)await b.saveDispatchRecommendation(row);s.querySelector('#dispatchDataStatus').textContent='Private account saved: '+result.added+' trips, '+result.duplicates+' duplicates.';}catch(err){s.querySelector('#dispatchDataStatus').textContent=err.message;}};
  s.querySelector('#dispatchCloudLoad').onclick=async()=>{try{const b=HomeBaseAccounts.backend,me=await b.getUser();if(localStorage.getItem('homeBaseCloudOwner')!==me.id)throw Error('Link this device in Profile first.');const [rows,settings,history]=await Promise.all([b.listDispatchTrips(),b.getDispatchState(),b.listDispatchRecommendations()]);trips=D.mergeTrips(trips,rows).rows;saveTrips();if(settings)Object.assign(state,settings.settings);const existing=new Map(logs.map(r=>[r.recommendation_id,r]));history.forEach(r=>existing.set(r.recommendation_id,r));logs=[...existing.values()].slice(-500);write('homeBaseDispatchLog',logs);save();update(true);s.querySelector('#dispatchDataStatus').textContent='Private account dispatch data loaded.';}catch(err){s.querySelector('#dispatchDataStatus').textContent=err.message;}};
  const economics=document.createElement('details');economics.innerHTML='<summary>Wait versus reposition economics</summary><p>Enter observed or estimated inputs while parked. No fixed eight-minute timer is assumed.</p><form>'+['hourlyRate','waitMinutes','moveMinutes','moveCost','nextZoneHourlyRate','expectedWaitBenefit'].map(k=>'<label>'+k+'<input name="'+k+'" type="number" '+(k==='net'?'':'min="0"')+' step="any" required></label>').join('')+'<button>Calculate wait threshold</button></form><p role="status"></p>';s.append(economics);economics.querySelector('form').onsubmit=e=>{e.preventDefault();const f=new FormData(e.target),inputs=Object.fromEntries([...f].map(([k,v])=>[k,Number(v)])),result=D.opportunity(inputs);state.opportunity=inputs;state.waitStartedAt=new Date(Date.now()-inputs.waitMinutes*60000).toISOString();save();economics.querySelector('p[role]').textContent='Wait cost '+money(result.wait_cost)+'; move cost including time '+money(result.reposition_cost)+'; modeled wait limit '+(result.wait_threshold_minutes?.toFixed(1)||'unknown')+' minutes. Inputs are driver-reported assumptions.';update(true);};
  const metrics={...D.profitability(trips.filter(t=>t.request_time&&HomeBaseEarnings.dayKey(t.request_time,marketTimeZone)===HomeBaseEarnings.dayKey(new Date(),marketTimeZone))),...currentTotals()};const metricsNode=document.createElement('div');metricsNode.innerHTML='<p>Completed-trip coverage: '+esc(metrics.coverage)+' · includes only recorded completed trips.</p>'+['grossActiveHourly','grossOnlineHourly','grossPassengerMile','grossTotalMile','netOnlineHourly','netShiftHourly','netTotalMile'].map(k=>'<p>'+k.replace(/([A-Z])/g,' $1')+': '+money(metrics[k])+'</p>').join('');s.append(metricsNode);
  const coverage=document.createElement('p');coverage.textContent='Completed reviewed trips also appear in the existing earnings ledger. Platform/day summaries take precedence when their trip coverage could overlap. Shift duration is not online time; enter online hours explicitly.';s.append(coverage);renderEvidence(s);
 }
 function renderEvidence(s){const node=s.querySelector('#dispatchEvidence');if(!evidence){node.textContent='No first-party evidence pack imported.';return;}const summaries=evidence.summaries||[];const empower=summaries.filter(r=>r.platform==='Empower'),gross=empower.reduce((s,r)=>s+(Number(r.gross)||0),0),minutes=empower.reduce((s,r)=>s+(Number(r.bookedMinutes)||0),0),miles=empower.reduce((s,r)=>s+(Number(r.passengerMiles)||0),0);node.innerHTML='<p>First-party evidence · '+summaries.length+' weekly summaries · coverage '+esc(evidence.completeness||'unknown')+'</p><p>Empower: '+money(gross)+' / '+minutes+' booked minutes / '+miles.toFixed(1)+' passenger miles. '+money(minutes>0?gross/(minutes/60):null)+'/BOOKED hour; online and net hourly remain unknown.</p><p>Summaries are comparison evidence, excluded from daily totals and online-hour rankings.</p>';}
 const recurrenceCache=new Map();const oldDemand=demandAreaScore;demandAreaScore=function(area,when){const base=oldDemand(area,when),bounds=geometryBounds(area?.feature?.geometry);if(!bounds||!trips.length)return base;const key=area.id+'|'+Math.floor(+new Date(when)/1800000)+'|'+trips.length+'|'+trips.at(-1)?.record_id;if(!recurrenceCache.has(key)){if(recurrenceCache.size>2000)recurrenceCache.clear();recurrenceCache.set(key,D.recurringTripSignal(trips,[(bounds[0]+bounds[2])/2,(bounds[1]+bounds[3])/2],when).boost);}return Math.min(1,base+recurrenceCache.get(key));};
 const oldProfile=renderProfile;renderProfile=function(...args){oldProfile(...args);attachProfile();};
 const oldEarnings=renderEarningsPanel;renderEarningsPanel=function(...args){oldEarnings(...args);attachEarnings();};
 const oldAlerts=renderAlerts;renderAlerts=function(...args){oldAlerts(...args);const s=section('Dispatch decisions');s.innerHTML+='<p>Recommendations are predicted. Feedback measures your outcomes; it does not prove that advice caused an improvement.</p><div class="dispatch-log">'+logs.slice(-20).reverse().map(r=>'<article><b>'+esc(r.recommendation.action)+'</b> · '+esc(new Date(r.recorded_at).toLocaleTimeString())+'<p>'+esc(r.recommendation.voice)+'</p><small>'+esc(r.outcome?'Outcome recorded':'Awaiting outcome')+'</small></article>').join('')+'</div>';};
 const oldSupport=renderSupport;renderSupport=function(...args){oldSupport(...args);const s=section('Copilot & platform capabilities');s.innerHTML+='<p>Advisor mode is active. Platform request controls require a confirmed official integration. “Do it” gives instructions when execution is unsupported.</p>'+Object.keys(D.CAPABILITIES).map(p=>'<p><b>'+p+'</b>: trip/earnings/status reads, pause/resume, accept/decline — unverified / unavailable.</p>').join('')+'<p>Empower DC / Northern Virginia expansion: effective October 1, 2026, driver-reported. Exact service boundary unverified.</p><p>Installed-app shortcuts open Home Base modes where supported. You can also use an OS shortcut with Open URL: '+esc(new URL('./?copilot=get-me-home',location.href).href)+'. It changes only Home Base strategy; it never accepts or declines a platform trip. Speech uses browser recognition and OS speech output. A native iOS/Android wrapper is needed for approved system voice intents, reliable background audio and OS-level hands-free activation.</p>';};
 document.addEventListener('visibilitychange',()=>{if(document.hidden){conversationActive=false;voiceEnabled=false;recognition?.abort();cancelSpeech();if(watch!==null){navigator.geolocation.clearWatch(watch);watch=null;}locationAt=null;moving=false;document.getElementById('app').classList.remove('dispatch-moving');}else update(true);});
 // Cloud sync fires a data refresh every time it saves (it can run every 30 seconds). That refresh
 // used to stop the microphone and drop the AI answer in flight, so spoken questions got nothing.
 // While a voice conversation or answer is running, only the data is refreshed.
 function reload(){const live=conversationActive||listening||speechBusy,here=state.location;if(live){try{const pending=JSON.parse(localStorage.getItem(TRACE_KEY)||'null');voiceTrace('reload_kept',pending?.turn||'l-'+Date.now(),'listening '+listening+' · busy '+speechBusy)}catch{}}else{radioAddressed=false;voiceEnabled=false;conversationActive=false;recognition?.abort();cancelSpeech();}for(const key of Object.keys(state))delete state[key];Object.assign(state,D.DriverState.create({...read('homeBaseDispatchState',{}),destination:read('homeBasePrivateDestination',null)?.coords}));if(here)state.location=here;
  // Synced settings (from the cloud or another phone) carry no AI switch; keep Home Base AI on
  // unless the driver turned it off, or every voice question after a sync gets an on-phone answer.
  if(state.aiUnderstanding===undefined)state.aiUnderstanding=true;refreshTrips();logs=read('homeBaseDispatchLog',[]);evidence=read('homeBaseDriverEvidence',null);lastOffer=null;lastOfferEvaluation=null;last=null;lastFingerprint='';update(true);}
 document.addEventListener('homebase:device-data-changed',reload);
 q('#copilotMode').value=state.mode;window.HomeBaseCopilot={voiceActive:()=>conversationActive||listening||speechBusy,announce:text=>{let tries=0;const go=()=>{if(speechBusy&&tries++<20)return setTimeout(go,1500);say(text);};go();},command,update,reload,showFeeds,enableGps,toggleConversation:()=>listen(),stopConversation,previewAiVoice,liveContext:()=>{const ctx=context(),totals=currentTotals(),profile=readProfile();return{...ctx,mode:state.mode,goal:state.goal||null,location:currentLocation,market:typeof currentMarketName==='undefined'?null:currentMarketName,driverPreferences:{diamond:!!state.diamond,paidRepositioning:state.paidRepositioning!==false,maxDistance:state.maxDistance||null,maxShiftHours:state.maxShiftHours||null,minimumHourly:state.minimumHourly||null,minimumMile:state.minimumMile||null},vehicle:state.vehicle||null,currentTotals:{gross:totals.gross,net:totals.net,grossOnlineHourly:totals.grossOnlineHourly},profile:{radius:profile.radius||null},driverProfile:(()=>{try{return window.HomeBaseInternalAI?.driverProfile?.()||null}catch{return null}})(),safety:(()=>{try{return window.HomeBaseSafety?.context?.()||null}catch{return null}})()}},observePosition:pos=>{locationAt=new Date(pos.timestamp||Date.now()).toISOString();moving=Number.isFinite(pos.coords.speed)&&pos.coords.speed>2.2;document.getElementById('app').classList.toggle('dispatch-moving',moving);},stop:()=>stopConversation(),state};
 const launchUrl=new URL(location.href),intent=D.shortcutCommand(launchUrl.searchParams.get('copilot'));if(intent){command('',intent);launchUrl.searchParams.delete('copilot');history.replaceState(null,'',launchUrl.href);}
 update();feeds();setInterval(()=>{if(document.visibilityState==='visible'){update();feeds();}},30000);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
})();

/* HB_CLEAN_SHELL_V1 */
(function(){'use strict';
function bootHomeBaseShell(){
 const app=document.getElementById('app');
 if(!app||document.getElementById('hbMenuToggle'))return;
 const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}};
 const write=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value))}catch{}};
 const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
 const defaults={conditions:false,platforms:false,forecast:false,route:false,legend:false,briefing:false};
 let modules={...defaults,...read('homeBaseHomeModules',{})};
 let navVisible=read('homeBaseNavVisible',false)===true,referenceNavVisible=read('homeBaseReferenceNavVisible',true)!==false,menuRestoreState=read('homeBaseMenuRestoreState',null);
 let drivingViewActive=read('homeBaseDrivingViewActive',!referenceNavVisible&&!Object.keys(defaults).some(key=>modules[key]))===true,drivingRestoreState=read('homeBaseDrivingRestoreState',menuRestoreState);
 app.classList.toggle('hb-show-nav',navVisible);
 let showText=read('homeBaseCopilotShowText',false)===true;
 let voiceColor=read('homeBaseCopilotColor','#1769ff');
 let voicePrefs=HomeBaseLanguages.preferences(read('homeBaseVoicePrefs',{}),navigator.languages||[navigator.language]);
 let voiceNoticeTimer=null;
 const moduleMeta=[
  ['conditions','Local conditions'],['platforms','Driver apps + forecasts'],['forecast','12-hour selector'],['route','Events + route'],['legend','Demand key'],['briefing','Bottom briefing']
 ];
 app.classList.add('hb-shell-active');
 app.style.setProperty('--hb-voice-color',voiceColor);
 const menuButton=document.createElement('button');
 menuButton.id='hbMenuToggle';menuButton.className='hb-menu-toggle';menuButton.type='button';menuButton.setAttribute('aria-label','Open Home Base menu');menuButton.setAttribute('aria-expanded','false');
 menuButton.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
 const homeWord=document.createElement('div');homeWord.id='hbHomeWord';homeWord.className='hb-home-word';homeWord.setAttribute('aria-label','Homebase — Drive. Earn. Connect.');homeWord.innerHTML='<img class="hb-home-logo" src="homebase-logo.png" alt="" aria-hidden="true"><span class="hb-home-text"><strong>Homebase</strong><small>Drive. Earn. Connect.</small></span>';
 const backdrop=document.createElement('button');backdrop.id='hbMenuBackdrop';backdrop.className='hb-menu-backdrop';backdrop.type='button';backdrop.hidden=true;backdrop.setAttribute('aria-label','Close Home Base menu');
 const drawer=document.createElement('aside');drawer.id='hbSideMenu';drawer.className='hb-side-menu';drawer.setAttribute('aria-label','Home Base menu');drawer.setAttribute('aria-hidden','true');drawer.inert=true;
 drawer.innerHTML='<div class="hb-menu-head"><div class="hb-menu-brand"><img src="homebase-logo.png" alt="" aria-hidden="true"><div><span>HOMEBASE</span><b>Drive. Earn. Connect.</b></div></div><button id="hbMenuClose" type="button" aria-label="Close menu">×</button></div>'+
  '<div class="hb-menu-scroll">'+
  '<div id="hbMenuMain" class="hb-menu-view" data-menu-view="main">'+
   '<button class="hb-driver-row" type="button" data-nav="navProfile"><span class="hb-driver-initial" id="hbMenuDriverInitial">D</span><span><b id="hbMenuDriverName">Driver</b><small>Driver account</small></span><i>›</i></button>'+
   '<section class="hb-list-section"><h3>DRIVE & EARN</h3><div class="hb-list-menu">'+
    '<button type="button" data-nav="navProfile"><span>Account</span><i>›</i></button>'+
    '<button type="button" data-nav="navEarn"><span>Earnings & Goals</span><i>›</i></button>'+
    '<button type="button" data-menu-panel="driving"><span>Driving Preferences</span><i>›</i></button>'+
   '</div></section>'+
   '<section class="hb-list-section"><h3>MAP & DISPLAY</h3><div class="hb-list-menu">'+
    '<button type="button" data-menu-panel="map"><span>Home & Map Preferences</span><i>›</i></button>'+
    '<button type="button" data-menu-panel="voice"><span>Voice Copilot</span><i>›</i></button>'+
    '<button type="button" data-nav="navAlerts"><span>Notifications & Alerts</span><i>›</i></button>'+
   '</div></section>'+
   '<section class="hb-list-section"><h3>SAFETY & SUPPORT</h3><div class="hb-list-menu">'+
    '<button type="button" data-menu-panel="safety"><span>Safety</span><i>›</i></button>'+
    '<button type="button" data-nav="navSupport"><span>Help & Support</span><i>›</i></button>'+
   '</div></section>'+
   '<section class="hb-list-section"><h3>APP SETTINGS</h3><div class="hb-list-menu">'+
    '<button type="button" data-menu-panel="settings"><span>Settings</span><i>›</i></button>'+
    '<button type="button" data-menu-panel="about"><span>About Homebase</span><i>›</i></button>'+
   '</div></section>'+
   '<button class="hb-signout-row" type="button" data-menu-action="signout"><span>Sign Out</span><i>›</i></button>'+
  '</div>'+
  '<div class="hb-menu-view" data-menu-view="driving" hidden><div class="hb-submenu-head"><button type="button" data-menu-back aria-label="Back">‹</button><div><small>DRIVE & EARN</small><b>Driving Preferences</b></div></div><div class="hb-list-menu hb-submenu-list">'+
   '<button type="button" id="hbDrivingViewToggle" class="hb-driving-toggle" data-control="driveViewToggle" data-keep-menu-open="true" aria-label="Driving view" aria-pressed="false"><span><b>Driving view</b><small id="hbDrivingViewHint">Reduce map panels while driving</small></span><i id="hbDrivingViewState" aria-hidden="true">OFF</i></button>'+
   '<button type="button" data-menu-panel="panels"><span><b>Full view / panels</b><small>Open all panels together over your map</small></span><i>›</i></button>'+
   '<button type="button" data-control="demandDetails"><span><b>Demand details</b><small>Open the current demand explanation</small></span><i>›</i></button>'+
   '<button type="button" data-control="showPickupCard"><span><b>Pickup card</b><small>Show the active pickup information</small></span><i>›</i></button>'+
   '<button type="button" data-control="refreshBtn"><span><b>Refresh GPS</b><small>Update your map position now</small></span><i>›</i></button>'+
  '</div></div>'+
  '<div class="hb-menu-view" data-menu-view="map" hidden><div class="hb-submenu-head"><button type="button" data-menu-back aria-label="Back">‹</button><div><small>MAP & DISPLAY</small><b>Home & Map Preferences</b></div></div><div class="hb-list-menu hb-submenu-list">'+
   '<button type="button" data-menu-panel="heat"><span><b>Heat Map</b><small>Colors, palette and visibility</small></span><i>›</i></button>'+
   '<button type="button" data-control="layerBtn"><span><b>Layers</b><small>Adjust heat map colors and visibility</small></span><i>›</i></button>'+
   '<button type="button" data-menu-panel="panels"><span><b>Information panels</b><small>Open all panels together over your map</small></span><i>›</i></button>'+
  '</div><div class="hb-submenu-block"><h3>CUSTOMIZE HOME</h3><p>Choose what stays visible over the map.</p><div id="hbModuleList" class="hb-module-list"></div></div></div>'+
  '<div class="hb-menu-view" data-menu-view="heat" hidden><div class="hb-submenu-head"><button type="button" data-menu-back="map" aria-label="Back">‹</button><div><small>HOME & MAP</small><b>Heat Map</b></div></div>'+
   '<div class="hb-heat-toggle-row"><span><b>Show Heat Map</b><small>Display demand colors over the street map</small></span><button type="button" id="hbHeatVisibility" aria-pressed="true">ON</button></div>'+
   '<div class="hb-palette-section hb-surge-apps"><h3>SURGE HISTORY</h3><p>Choose whose past surges shape the heat. Uber and Empower are never mixed into one number.</p><div class="hb-surge-app-list" role="group" aria-label="Surge history app">'+
    '<button type="button" data-surge-apps="both" aria-pressed="true"><span><b>Both apps</b><small>Uber and Empower</small></span></button>'+
    '<button type="button" data-surge-apps="uber" aria-pressed="false"><span><b>Uber</b><small>Uber +$ surges only</small></span></button>'+
    '<button type="button" data-surge-apps="empower" aria-pressed="false"><span><b>Empower</b><small>Empower $ alerts only</small></span></button>'+
   '</div></div>'+
   '<div class="hb-palette-section"><h3>COLOR PALETTES</h3><p>Choose the color blend used for demand intensity.</p><div class="hb-palette-list">'+
    '<button type="button" data-heat-palette="custom" aria-controls="hbCustomHeat" aria-expanded="false"><span><b>Custom</b><small>Create your own color blend</small></span><span class="hb-palette-dots" id="hbCustomDots" aria-hidden="true"><i style="--dot:#6838c4"></i><i style="--dot:#1f92ff"></i><i style="--dot:#ffffff"></i></span><em>✓</em></button>'+
    '<div id="hbCustomHeat" class="hb-custom-heat" hidden><h4>Your color blend</h4><p>Pick a color for each demand level, then tap Apply.</p><div id="hbCustomHeatPreview" class="hb-custom-gradient" role="img" aria-label="Custom colors from low to high demand"></div><div class="hb-custom-colors"><label><span>Low</span><input type="color" id="hbHeatLow" value="#6838c4" aria-label="Low demand color"><small>#6838C4</small></label><label><span>Medium</span><input type="color" id="hbHeatMedium" value="#1f92ff" aria-label="Medium demand color"><small>#1F92FF</small></label><label><span>High</span><input type="color" id="hbHeatHigh" value="#ffffff" aria-label="High demand color"><small>#FFFFFF</small></label></div><button type="button" id="hbApplyCustomHeat">Apply custom colors</button><p id="hbCustomHeatStatus" role="status" aria-live="polite">Your applied colors are saved on this device.</p></div>'+
    '<button type="button" data-heat-palette="purple_blue_white"><span><b>Purple · Blue · White</b><small>Cool Homebase blend</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#6838c4"></i><i style="--dot:#1f92ff"></i><i style="--dot:#ffffff"></i></span><em>✓</em></button>'+
    '<button type="button" data-heat-palette="aurora"><span><b>Aurora</b><small>Indigo · Teal · Mint</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#35245c"></i><i style="--dot:#168c91"></i><i style="--dot:#b5ffe1"></i></span><em>✓</em></button>'+
    '<button type="button" data-heat-palette="violet_rose"><span><b>Violet Rose</b><small>Violet · Rose · Pearl</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#382359"></i><i style="--dot:#bc559f"></i><i style="--dot:#fff0f7"></i></span><em>✓</em></button>'+
    '<button type="button" data-heat-palette="blue_gold"><span><b>Blue & Gold</b><small>Navy · Blue · Gold</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#153965"></i><i style="--dot:#3099cb"></i><i style="--dot:#fff0a6"></i></span><em>✓</em></button>'+
    '<button type="button" data-heat-palette="coral_sand"><span><b>Coral Sand</b><small>Plum · Coral · Sand</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#522d4d"></i><i style="--dot:#e77b66"></i><i style="--dot:#fff0c4"></i></span><em>✓</em></button>'+
    '<button type="button" data-heat-palette="teal_lime"><span><b>Teal & Lime</b><small>Teal · Green · Lime</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#074e59"></i><i style="--dot:#2ab892"></i><i style="--dot:#edffa8"></i></span><em>✓</em></button>'+
    '<button type="button" data-heat-palette="royal_ice"><span><b>Royal Ice</b><small>Royal Blue · Lilac · White</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#272b73"></i><i style="--dot:#8d93e6"></i><i style="--dot:#f8faff"></i></span><em>✓</em></button>'+
    '<button type="button" data-heat-palette="city_heat"><span><b>City Heat</b><small>Blue · Purple · Red</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#4257a5"></i><i style="--dot:#8d3f74"></i><i style="--dot:#de3137"></i></span><em>✓</em></button>'+
    '<button type="button" data-heat-palette="classic"><span><b>Classic Demand</b><small>Green · Yellow · Magenta</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#10a878"></i><i style="--dot:#ffdc2a"></i><i style="--dot:#eb2680"></i></span><em>✓</em></button>'+
    '<button type="button" data-heat-palette="ocean"><span><b>Ocean</b><small>Navy · Cyan · Mint</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#055ca5"></i><i style="--dot:#00b8d9"></i><i style="--dot:#e1fffa"></i></span><em>✓</em></button>'+
    '<button type="button" data-heat-palette="sunset"><span><b>Sunset</b><small>Gold · Coral · Purple</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#ffdc4a"></i><i style="--dot:#ff6936"></i><i style="--dot:#6f37d4"></i></span><em>✓</em></button>'+
    '<button type="button" data-heat-palette="ember"><span><b>Ember</b><small>Purple · Red · Gold</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#6f319c"></i><i style="--dot:#e0495e"></i><i style="--dot:#ffe670"></i></span><em>✓</em></button>'+
    '<button type="button" data-heat-palette="mint"><span><b>Mint</b><small>Teal · Green · Cream</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#087d7e"></i><i style="--dot:#4cd585"></i><i style="--dot:#ebffd5"></i></span><em>✓</em></button>'+
    '<button type="button" data-heat-palette="ice"><span><b>Ice</b><small>Navy · Sky · White</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#184a8e"></i><i style="--dot:#65b9f0"></i><i style="--dot:#ffffff"></i></span><em>✓</em></button>'+
    '<button type="button" data-heat-palette="monochrome"><span><b>Monochrome</b><small>Charcoal · Silver · White</small></span><span class="hb-palette-dots" aria-hidden="true"><i style="--dot:#2b363f"></i><i style="--dot:#97a6b0"></i><i style="--dot:#ffffff"></i></span><em>✓</em></button>'+
   '</div></div>'+
  '</div>'+  '<div class="hb-menu-view" data-menu-view="voice" hidden><div class="hb-submenu-head"><button type="button" data-menu-back aria-label="Back">‹</button><div><small>HOMEBASE AI</small><b>Voice Copilot</b></div></div>'+
   '<button id="hbChatOpen" class="hb-list-action" type="button"><span><b>Chat with Home Base AI</b><small>Type or attach a screenshot · your past chats</small></span><i>›</i></button>'+
   '<div class="hb-voice-preferences"><label><span>Language</span><select id="hbVoiceLanguage" aria-label="Copilot language"></select></label><label><span>Accent / region</span><select id="hbVoiceAccent" aria-label="Copilot accent or region"></select></label><label><span>Voice style</span><select id="hbVoiceStyle" aria-label="Voice style"><option value="all">All voices</option><option value="masculine">Masculine</option><option value="feminine">Feminine</option></select></label><label><span>Voice</span><select id="hbVoiceChoice" aria-label="Home Base AI voice"></select></label><button id="hbVoicePreview" type="button">Preview AI voice</button><p id="hbVoiceAvailability" role="status"></p><p id="hbVoiceCommands" dir="auto"></p><small>Home Base AI voice is AI-generated. Your phone voice is used only as a fallback if AI audio is unavailable.</small></div>'+
   '<label class="hb-setting-row"><span><b>Continuous conversation</b><small>Tap once, then keep talking hands-free</small></span><input id="hbConversationMode" type="checkbox"></label>'+
   '<label class="hb-setting-row"><span><b>Voice + text on map</b><small>Optional live transcript; voice-only is the default</small></span><input id="hbShowText" type="checkbox"></label>'+
   '<div class="hb-color-row"><span><b>Voice button color</b><small>Blue is the Homebase default</small></span><div class="hb-swatches"><button data-color="#1769ff" aria-label="Blue"></button><button data-color="#08a9ff" aria-label="Cyan"></button><button data-color="#7047ff" aria-label="Purple"></button><button data-color="#ff2aa7" aria-label="Pink"></button><input id="hbVoiceColor" type="color" aria-label="Custom voice button color"></div></div>'+
  '</div>'+
  '<div class="hb-menu-view" data-menu-view="safety" hidden><div class="hb-submenu-head"><button type="button" data-menu-back aria-label="Back">‹</button><div><small>SAFETY & SUPPORT</small><b>Safety</b></div></div><div class="hb-list-menu hb-submenu-list">'+
   '<button type="button" data-menu-action="share-location"><span><b>Share current location</b><small>Use your phone GPS and share a map link</small></span><i>›</i></button>'+
   '<button type="button" data-menu-action="navigate"><span><b>Open navigation</b><small>Continue the current Homebase route in Maps</small></span><i>›</i></button>'+
   '<button type="button" data-control="refreshBtn"><span><b>Refresh my location</b><small>Request a fresh GPS position</small></span><i>›</i></button>'+
   '<button type="button" data-nav="navSupport"><span><b>Safety help & support</b><small>Open Homebase support and diagnostics</small></span><i>›</i></button>'+
  '</div></div>'+
  '<div class="hb-menu-view" data-menu-view="settings" hidden><div class="hb-submenu-head"><button type="button" data-menu-back aria-label="Back">‹</button><div><small>APP SETTINGS</small><b>Settings</b></div></div><div class="hb-list-menu hb-submenu-list">'+
   '<button type="button" data-control="installBtn"><span><b>Add to Home Screen</b><small>Install Homebase as an app on this device</small></span><i>›</i></button>'+
   '<button type="button" data-control="toggleMapTabs"><span><b>Navigation tabs</b><small>Show or hide the app navigation tabs</small></span><i>›</i></button>'+
   '<button type="button" data-control="showMapControls"><span><b>Restore Home controls</b><small>Bring back saved map controls and panels</small></span><i>›</i></button>'+
   '<button type="button" data-control="hideMapControls"><span><b>Map-only view</b><small>Hide controls for a distraction-reduced map</small></span><i>›</i></button>'+
  '</div></div>'+
  '<div class="hb-menu-view" data-menu-view="about" hidden><div class="hb-submenu-head"><button type="button" data-menu-back aria-label="Back">‹</button><div><small>APP SETTINGS</small><b>About Homebase</b></div></div><div class="hb-about-card"><b>Homebase</b><span>Drive. Earn. Connect.</span><p>Driver-focused navigation, demand guidance, earnings tools and voice assistance.</p></div><div class="hb-list-menu hb-submenu-list">'+
   '<button type="button" data-nav="navProfile"><span><b>Privacy & account</b><small>Review account and data preferences</small></span><i>›</i></button>'+
   '<button type="button" data-nav="navSupport"><span><b>Diagnostics & support</b><small>Check app status and support options</small></span><i>›</i></button>'+
  '</div></div>'+
  '<p id="hbMenuStatus" class="hb-menu-status" role="status" aria-live="polite"></p>'+
  '</div>'; const menuIcons={
  navMap:'<path d="M4 6.5 9 4l6 2.5L20 4v13.5L15 20l-6-2.5L4 20V6.5Z"/><path d="M9 4v13.5M15 6.5V20"/>',
  navEarn:'<path d="M12 3v18M16.5 7.2c0-1.8-1.8-3-4.4-3S7.8 5.4 7.8 7.3c0 4.1 8.7 2.2 8.7 6.6 0 2-1.8 3.5-4.6 3.5s-4.7-1.4-4.7-3.5"/>',
  navAlerts:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4"/>',
  navProfile:'<circle cx="12" cy="8" r="4"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>',
  navSupport:'<path d="M4 13v-2a8 8 0 0 1 16 0v2"/><path d="M4 12H2v5h4v-5H4Zm16 0h2v5h-4v-5h2ZM18 19c-1 1.3-2.8 2-5 2"/>',
  hbChatOpen:'<path d="M4 5h16v11H9l-5 4V5Z"/><path d="M8 9h8M8 12h5"/>',
  heatToggle:'<path d="M12 3c1.2 3-1 4.3-1 6.4 0 1.2.8 2.1 1.9 2.1 1.8 0 2.9-1.6 2.5-3.7 2.8 2 4.1 4.4 4.1 7A7.5 7.5 0 0 1 4.5 15c0-3.2 1.8-6 4.7-7.8-.3 2.4.8 3.6 2 3.6"/>',
  paletteToggle:'<path d="M12 3a9 9 0 1 0 0 18h1.5a2 2 0 0 0 0-4H12a1.5 1.5 0 0 1 0-3h2.5A6.5 6.5 0 0 0 21 7.5C21 5 17 3 12 3Z"/><circle cx="7.5" cy="9" r=".8"/><circle cx="10" cy="6.5" r=".8"/><circle cx="14" cy="6.5" r=".8"/>',
  layerBtn:'<path d="m4 8 8-4 8 4-8 4-8-4Zm0 4 8 4 8-4M4 16l8 4 8-4"/>',
  refreshBtn:'<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  panelsBtn:'<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M12 4v16M4 11h8"/>',
  installBtn:'<path d="M12 3v12m-4-4 4 4 4-4M5 19h14"/>',
  driveViewToggle:'<path d="M5 16h14l-1.5-6h-11L5 16Z"/><path d="m7 10 1.5-3h7L17 10M7 16v3M17 16v3"/><circle cx="8" cy="14" r="1"/><circle cx="16" cy="14" r="1"/>',
  demandDetails:'<path d="M4 20V12h3v8H4Zm6 0V8h3v12h-3Zm6 0V4h3v16h-3Z"/>',
  toggleMapTabs:'<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16M9 10v9"/>',
  showPickupCard:'<path d="M12 21s6-5.3 6-11a6 6 0 1 0-12 0c0 5.7 6 11 6 11Z"/><circle cx="12" cy="10" r="2"/>',
  hideMapControls:'<path d="M4 6.5 9 4l6 2.5L20 4v13.5L15 20l-6-2.5L4 20V6.5Z"/><path d="M3 3l18 18"/>',
  showMapControls:'<path d="M4 6.5 9 4l6 2.5L20 4v13.5L15 20l-6-2.5L4 20V6.5Z"/><path d="m8 12 2.4 2.4L16 9"/>',
  fullscreen:'<path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/><path d="m3 8 5-5m8 0 5 5M3 16l5 5m8 0 5-5"/>',
  navigate:'<path d="m4 12 16-8-7 16-2-7-7-1Z"/>',
  more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  online:'<circle cx="12" cy="12" r="7"/>',
  today:'<path d="M5 5h14v15H5V5Zm3-2v4m8-4v4M5 9h14"/>',
  eventRoute:'<path d="M6 4v3M18 4v3M4 9h16M5 6h14v14H5V6Z"/><circle cx="9" cy="13" r="1"/><path d="M12 17c2.8-4 4.8-4 7-2M16 13l3 2-2 3"/>'
 };
 drawer.querySelectorAll('.hb-menu-grid button').forEach(button=>{
  const key=button.dataset.nav||button.dataset.control||button.id,path=menuIcons[key];if(!path)return;
  const label=button.textContent.trim();button.innerHTML='<span class="hb-menu-icon" aria-hidden="true"><svg viewBox="0 0 24 24">'+path+'</svg></span><span class="hb-menu-label">'+esc(label)+'</span>';
 });
 const iconSvg=key=>'<svg viewBox="0 0 24 24" aria-hidden="true">'+(menuIcons[key]||'')+'</svg>';
 const homeControls=document.createElement('div');homeControls.className='hb-reference-controls';homeControls.setAttribute('aria-label','Home map controls');
 homeControls.innerHTML=
  '<div class="hb-ref-left"><button data-home-target="heatToggle">'+iconSvg('heatToggle')+'<span>Heat Map</span></button><button data-home-target="layerBtn">'+iconSvg('layerBtn')+'<span>Layers</span></button><button data-home-action="eventRoute" aria-label="Events and routes">'+iconSvg('eventRoute')+'<span>Events + Routes</span></button><button data-home-target="refreshBtn" class="active">'+iconSvg('navigate')+'<span>My Location</span></button></div>'+
  '<div class="hb-ref-right"><button data-home-target="refreshBtn" aria-label="Recenter">'+iconSvg('refreshBtn')+'</button><button data-home-target="mapsBtn" aria-label="Navigate">'+iconSvg('navigate')+'</button><button data-home-target="driveViewToggle" aria-label="Drive view">'+iconSvg('driveViewToggle')+'</button><button data-home-target="layerBtn" aria-label="Layers">'+iconSvg('layerBtn')+'</button></div>'+

  '<nav class="hb-ref-bottom" aria-label="Home navigation"><button data-home-target="navMap" class="active">'+iconSvg('navMap')+'<span>Map</span></button><button data-home-target="navEarn">'+iconSvg('navEarn')+'<span>Earnings</span></button><button data-home-target="navAlerts">'+iconSvg('navAlerts')+'<span>Alerts</span><i>3</i></button><button data-home-action="voice" class="ask">'+iconSvg('hbChatOpen')+'<span>Ask Homebase</span></button><button data-home-target="navProfile">'+iconSvg('navProfile')+'<span>Profile</span></button><button data-home-target="driveViewToggle">'+iconSvg('driveViewToggle')+'<span>Drive</span></button><button data-home-action="menu">'+iconSvg('more')+'<span>More</span></button></nav>';
 const platformBar=document.createElement('div');platformBar.id='hbPlatformBar';platformBar.className='hb-platform-bar';platformBar.setAttribute('aria-label','Current driver platform forecasts');
 const platformBarVisible=()=>read('homeBaseCompactPlatformsVisible',true)!==false;
 platformBar.innerHTML='<div class="hb-platform-values" id="hbPlatformValues"></div><button class="hb-platform-toggle" id="hbPlatformToggle" type="button" aria-label="Hide platform prices" aria-pressed="true">'+
  '<svg class="hb-platform-eye" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/></svg></button>';
 function syncCompactPlatforms(){
  const values=platformBar.querySelector('#hbPlatformValues');if(!values)return;
  const rows=currentApps.map((item,i)=>({slot:i,own:item.kind==='delivery'?item.color:null,name:document.getElementById('app'+i+'Name')?.textContent?.trim(),price:document.getElementById('app'+i+'Earn')?.textContent?.trim(),note:document.getElementById('app'+i+'Range')?.textContent?.trim()})).filter(row=>row.name&&row.price);values.classList.toggle('many',rows.length>3||rows.some(row=>row.own));
  values.innerHTML=rows.map(row=>'<div class="hb-platform-mini hb-platform-mini-'+row.slot+(row.own?' hb-platform-own" style="--own:'+esc(row.own):'')+'"><span class="hb-platform-copy"><b>'+esc(row.name)+'</b><span class="hb-platform-price" title="'+esc(row.own?row.price+' · '+row.note:row.price==='—'?'Estimate unavailable':row.price+' · hourly estimate')+'">'+esc(row.own&&/on jobs/.test(row.note||'')?row.price.replace('/hr',''):row.price)+(row.own&&/on jobs/.test(row.note||'')?' <small>/hr on jobs</small>':'')+'</span></span><button type="button" class="hb-platform-open" data-open-platform="'+row.slot+'" data-platform-name="'+esc(row.name)+'" aria-label="Open '+esc(row.name)+' driver app" title="Open '+esc(row.name)+' driver app"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4 10 14M10 5H5v14h14v-5"/></svg></button></div>').join('');
 }
 platformBar.addEventListener('click',event=>{const button=event.target.closest('[data-open-platform]');if(button&&typeof launchDriverApp==='function')launchDriverApp(button.dataset.platformName)});
 function setCompactPlatformsVisible(visible){
  platformBar.classList.toggle('collapsed',!visible);const toggle=platformBar.querySelector('#hbPlatformToggle');toggle.setAttribute('aria-pressed',String(visible));toggle.setAttribute('aria-label',visible?'Hide platform prices':'Show platform prices');write('homeBaseCompactPlatformsVisible',visible);
 }
 platformBar.querySelector('#hbPlatformToggle').addEventListener('click',()=>setCompactPlatformsVisible(platformBar.classList.contains('collapsed')));
 setCompactPlatformsVisible(platformBarVisible());syncCompactPlatforms();
 // The same choice can be made elsewhere on this screen; an older tick here must not undo it.
 document.addEventListener('homebase:apps-changed',()=>{const on=trackedApps();document.querySelectorAll('[name=availablePlatform]').forEach(box=>{box.checked=on.includes(box.value);});});
 // One watcher on the whole tile row: tiles are added when the driver tracks more apps.
 const tileRow=document.querySelector('.platforms');let tileSync=0;if(tileRow)new MutationObserver(()=>{if(!tileSync)tileSync=setTimeout(()=>{tileSync=0;syncCompactPlatforms();},0);}).observe(tileRow,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['hidden']});
 const weatherCard=document.createElement('div');weatherCard.className='hb-home-weather';weatherCard.setAttribute('aria-label','Current temperature');weatherCard.innerHTML='<div class="hb-weather-icon" aria-hidden="true">☀️</div><strong id="hbWeatherTemp">--°</strong>';
 const moonPhaseIcon=(date=new Date())=>{const synodic=29.53058867,epoch=Date.UTC(2000,0,6,18,14),days=(date.getTime()-epoch)/86400000,phase=((days%synodic)+synodic)%synodic/synodic;if(phase<.0625||phase>=.9375)return'🌑';if(phase<.1875)return'🌒';if(phase<.3125)return'🌓';if(phase<.4375)return'🌔';if(phase<.5625)return'🌕';if(phase<.6875)return'🌖';if(phase<.8125)return'🌗';return'🌘'};
 const weatherIcon=(code,isDay=true)=>{code=Number(code);if(code===0)return isDay?'☀️':moonPhaseIcon();if([1,2].includes(code))return isDay?'🌤️':'☁️';if(code===3)return'☁️';if([45,48].includes(code))return'🌫️';if(code>=51&&code<=67)return'🌧️';if(code>=71&&code<=77)return'❄️';if(code>=80&&code<=82)return'🌦️';if(code>=85&&code<=86)return'🌨️';if(code>=95)return'⛈️';return isDay?'☀️':moonPhaseIcon()};
 const updateHomeWeather=({temp,code,isDay=true,available=true}={})=>{const tempEl=weatherCard.querySelector('#hbWeatherTemp'),iconEl=weatherCard.querySelector('.hb-weather-icon');if(tempEl){const raw=temp==null?'':String(temp).trim();tempEl.textContent=available&&raw?(raw.includes('°')?raw:raw+'°'):'--°';}if(iconEl)iconEl.textContent=available?weatherIcon(code,isDay):'◌';};
 window.HomeBaseShell=window.HomeBaseShell||{};window.HomeBaseShell.updateWeather=updateHomeWeather;if(window.HomeBaseWeatherState)updateHomeWeather(window.HomeBaseWeatherState);
 const voice=document.createElement('button');voice.id='hbVoiceBubble';voice.className='hb-voice-bubble';voice.type='button';voice.setAttribute('aria-label','Talk to Home Base');voice.setAttribute('aria-pressed','false');voice.innerHTML='<span class="hb-voice-ring"></span><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6"/></svg>';
 const liveText=document.createElement('div');liveText.id='hbVoiceText';liveText.className='hb-voice-text';liveText.setAttribute('aria-live','polite');liveText.setAttribute('dir','auto');
 const chat=document.createElement('section');chat.id='hbChatPanel';chat.className='hb-chat-panel';chat.hidden=true;chat.innerHTML='<div class="hb-chat-head"><button id="hbChatClose" type="button" aria-label="Close Copilot history">‹</button><div><span>HOME BASE COPILOT</span><b>Conversation history</b></div><button id="hbNewChat" type="button">New</button></div><div class="hb-chat-tools"><input id="hbChatSearch" type="search" placeholder="Search conversations" aria-label="Search conversations"></div><div id="hbChatContent" class="hb-chat-content"></div>';
 const panelsBrowser=document.createElement('section');panelsBrowser.id='hbPanelsBrowser';panelsBrowser.className='hb-panels-browser';panelsBrowser.hidden=true;panelsBrowser.setAttribute('role','dialog');panelsBrowser.setAttribute('aria-modal','false');panelsBrowser.setAttribute('aria-labelledby','hbPanelsTitle');
 panelsBrowser.innerHTML='<div class="hb-panels-head"><div><small>HOME PANELS</small><b id="hbPanelsTitle">Full view</b></div><button type="button" id="hbPanelsClose" aria-label="Close full view">×</button></div><div class="hb-panel-picker"><label for="hbPanelSelect">Show</label><select id="hbPanelSelect" aria-label="Choose information panel"><option value="all">All panels</option>'+moduleMeta.map(([key,label])=>'<option value="'+key+'">'+esc(label)+'</option>').join('')+'</select></div><div class="hb-panel-actions"><button type="button" id="hbPanelsExpand">Expand all</button><button type="button" id="hbPanelsMinimize">Minimize all</button></div><div id="hbPanelStack"></div>';
 app.append(backdrop,drawer,homeWord,menuButton,homeControls,platformBar,weatherCard,voice,liveText,chat,panelsBrowser);
 function syncBottomNav(){
  const current=document.querySelector('.nav-btn[aria-current="page"]')?.id||'navMap';
  homeControls.querySelectorAll('.hb-ref-bottom [data-home-target]').forEach(button=>button.classList.toggle('active',button.dataset.homeTarget===current));
 }
 function syncHomeHud(){
  const workspace=document.getElementById('workspaceView'),workspaceOpen=!!(workspace&&!workspace.hidden),menuOpen=drawer.classList.contains('open'),onMap=app.classList.contains('map-mode');
  if((workspaceOpen||!onMap||!chat.hidden||menuOpen)&&!panelsBrowser.hidden)closeHomePanels();
  const mapHudShow=onMap&&!workspaceOpen&&chat.hidden&&!menuOpen,bottomNavShow=chat.hidden&&!menuOpen&&(!onMap||workspaceOpen||referenceNavVisible);
  for(const node of [homeWord,menuButton,weatherCard,platformBar])node.hidden=!mapHudShow;
  homeControls.hidden=!bottomNavShow;voice.hidden=!bottomNavShow;liveText.hidden=!bottomNavShow;
  app.classList.toggle('hb-home-hud-visible',mapHudShow);
  app.classList.toggle('hb-bottom-nav-visible',bottomNavShow);
  app.classList.toggle('hb-workspace-open',workspaceOpen);
  syncBottomNav();
 }
 const workspaceObserverTarget=document.getElementById('workspaceView');if(workspaceObserverTarget)new MutationObserver(syncHomeHud).observe(workspaceObserverTarget,{attributes:true,attributeFilter:['hidden']});
 document.querySelectorAll('.nav-btn').forEach(button=>new MutationObserver(syncBottomNav).observe(button,{attributes:true,attributeFilter:['aria-current']}));
 new MutationObserver(syncHomeHud).observe(app,{attributes:true,attributeFilter:['class']});
 syncHomeHud();
 function applyModules(){
  for(const [key] of moduleMeta)app.classList.toggle('hb-show-'+key,!!modules[key]);
  const eventRouteButton=homeControls.querySelector('[data-home-action="eventRoute"]');if(eventRouteButton){eventRouteButton.classList.toggle('active',!!modules.route);eventRouteButton.setAttribute('aria-pressed',String(!!modules.route));}
  write('homeBaseHomeModules',modules);
  renderModuleList();
 }
 function renderModuleList(){
  const list=drawer.querySelector('#hbModuleList');if(!list)return;
  list.innerHTML=moduleMeta.map(([key,label])=>'<label class="hb-setting-row"><span><b>'+esc(label)+'</b><small>'+(modules[key]?'Visible on Home':'Saved in menu')+'</small></span><input type="checkbox" data-module="'+key+'" '+(modules[key]?'checked':'')+'></label>').join('');
  list.querySelectorAll('[data-module]').forEach(input=>input.addEventListener('change',()=>{modules[input.dataset.module]=input.checked;applyModules()}));
 }
 const customHeatInputs=['hbHeatLow','hbHeatMedium','hbHeatHigh'].map(id=>drawer.querySelector('#'+id));
 const customHeatEditor=drawer.querySelector('#hbCustomHeat'),customHeatStatus=drawer.querySelector('#hbCustomHeatStatus');
 function previewCustomHeat(){const colors=customHeatInputs.map(input=>input.value);drawer.querySelector('#hbCustomHeatPreview').style.background='linear-gradient(90deg,'+colors.join(',')+')';customHeatInputs.forEach(input=>{input.parentElement.querySelector('small').textContent=input.value.toUpperCase()})}
 function openCustomHeat(){const colors=window.HomeBaseHeatControls?.getCustomColors?.()||['#6838c4','#1f92ff','#ffffff'];customHeatInputs.forEach((input,index)=>{input.value=colors[index]});previewCustomHeat();customHeatEditor.hidden=false;drawer.querySelector('[data-heat-palette="custom"]').setAttribute('aria-expanded','true');customHeatStatus.textContent='Choose your colors, then tap Apply.';customHeatEditor.scrollIntoView?.({behavior:'smooth',block:'nearest'})}
 function syncSurgeApps(){const view=window.HomeBaseHeatControls?.getSurgeApps?.()||'both';drawer.querySelectorAll('[data-surge-apps]').forEach(button=>{const active=button.dataset.surgeApps===view;button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active))});}
 function syncHeatMenu(){syncSurgeApps();let palette='classic',visible=true;try{palette=window.HomeBaseHeatControls?.getPalette?.()||localStorage.getItem('homeBaseHeatPalette')||'classic';visible=window.HomeBaseHeatControls?.isVisible?.()??localStorage.getItem('homeBaseHeatVisible')!=='false'}catch{}drawer.querySelectorAll('[data-heat-palette]').forEach(button=>{const active=button.dataset.heatPalette===palette;button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active))});const customActive=palette==='custom';customHeatEditor.hidden=!customActive;drawer.querySelector('[data-heat-palette="custom"]').setAttribute('aria-expanded',String(customActive));const customColors=window.HomeBaseHeatControls?.getCustomColors?.()||['#6838c4','#1f92ff','#ffffff'];drawer.querySelectorAll('#hbCustomDots i').forEach((dot,index)=>dot.style.setProperty('--dot',customColors[index]));if(customActive){customHeatInputs.forEach((input,index)=>{input.value=customColors[index]});previewCustomHeat()}const toggle=drawer.querySelector('#hbHeatVisibility');if(toggle){toggle.textContent=visible?'ON':'OFF';toggle.setAttribute('aria-pressed',String(visible));toggle.classList.toggle('active',visible)}}
 let panelSources=[];
 function setPanelExpanded(card,expanded){
  const button=card.querySelector('.hb-panel-heading'),body=card.querySelector('.hb-panel-body');
  body.hidden=!expanded;button.setAttribute('aria-expanded',String(expanded));
  button.setAttribute('aria-label',(expanded?'Minimize ':'Expand ')+card.dataset.panelLabel);
  button.querySelector('i').textContent=expanded?'−':'+';
 }
 function mountHomePanels(){
  if(panelSources.length)return;
  const stack=panelsBrowser.querySelector('#hbPanelStack');stack.replaceChildren();
  const sources={conditions:['.conditions'],platforms:['#compareSourceRow','.platforms','#forecastNote'],forecast:['#timeRow'],route:['#routePlan'],legend:['#legend'],briefing:['#bottomSheet']};
  for(const [key,label] of moduleMeta){
   const card=document.createElement('section');card.className='hb-info-panel';card.dataset.panelKey=key;card.dataset.panelLabel=label;
   card.innerHTML='<button type="button" class="hb-panel-heading" aria-expanded="true" aria-controls="hbPanelBody-'+key+'" aria-label="Minimize '+esc(label)+'"><b>'+esc(label)+'</b><i aria-hidden="true">−</i></button><div class="hb-panel-body" id="hbPanelBody-'+key+'"></div>';
   const body=card.querySelector('.hb-panel-body');
   for(const selector of sources[key]){
    const node=document.querySelector(selector);if(!node)continue;
    const anchor=document.createComment('Home panel: '+key);node.before(anchor);body.append(node);panelSources.push({node,anchor});
   }
   if(key==='forecast'){const hint=document.createElement('p');hint.className='hb-panel-empty';hint.textContent='Hourly options appear when your local forecast is ready.';body.append(hint);}
   card.querySelector('.hb-panel-heading').addEventListener('click',()=>setPanelExpanded(card,body.hidden));
   stack.append(card);
  }
  panelsBrowser.querySelector('#hbPanelSelect').value='all';
 }
 function restoreHomePanels(){
  for(const {node,anchor} of panelSources)anchor.replaceWith(node);
  panelSources=[];panelsBrowser.querySelector('#hbPanelStack').replaceChildren();
 }
 function filterHomePanels(key){
  panelsBrowser.querySelectorAll('.hb-info-panel').forEach(card=>{card.hidden=key!=='all'&&card.dataset.panelKey!==key;if(!card.hidden&&key!=='all')setPanelExpanded(card,true)});
  panelsBrowser.querySelector('#hbPanelStack').scrollTop=0;
 }
 panelsBrowser.querySelector('#hbPanelSelect').addEventListener('change',event=>filterHomePanels(event.target.value));
 panelsBrowser.querySelector('#hbPanelsExpand').addEventListener('click',()=>panelsBrowser.querySelectorAll('.hb-info-panel').forEach(card=>setPanelExpanded(card,true)));
 panelsBrowser.querySelector('#hbPanelsMinimize').addEventListener('click',()=>panelsBrowser.querySelectorAll('.hb-info-panel').forEach(card=>setPanelExpanded(card,false)));
 function openHomePanels(){
  closeMenu();document.getElementById('navMap')?.click();mountHomePanels();
  panelsBrowser.hidden=false;app.classList.add('hb-panels-open');panelsBrowser.querySelector('#hbPanelsClose').focus();
 }
 function closeHomePanels(){
  if(panelSources.length)restoreHomePanels();panelsBrowser.hidden=true;app.classList.remove('hb-panels-open');
 }
 panelsBrowser.querySelector('#hbPanelsClose').addEventListener('click',()=>{closeHomePanels();menuButton.focus()});
 panelsBrowser.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();closeHomePanels();menuButton.focus()}});
 function showMenuView(name='main'){if(name==='panels'){openHomePanels();return}drawer.querySelectorAll('[data-menu-view]').forEach(view=>{view.hidden=view.dataset.menuView!==name});if(name==='heat'||name==='map')syncHeatMenu();if(name==='driving')syncDrivingPreferences();const scroll=drawer.querySelector('.hb-menu-scroll');if(scroll)scroll.scrollTop=0}
 async function syncMenuIdentity(){const profile=read('homeBaseDriverProfile',{})||{},nameNode=drawer.querySelector('#hbMenuDriverName'),initialNode=drawer.querySelector('#hbMenuDriverInitial');let name=profile.name||profile.driverName||'Driver';try{const user=await window.HomeBaseAccounts?.backend?.getUser?.();name=profile.name||profile.driverName||user?.user_metadata?.full_name||user?.user_metadata?.name||user?.email?.split('@')[0]||name}catch{}if(nameNode)nameNode.textContent=name;if(initialNode)initialNode.textContent=String(name||'D').trim().charAt(0).toUpperCase()||'D'}
 function openMenu(){closeHomePanels();showMenuView('main');syncMenuIdentity();drawer.inert=false;backdrop.hidden=false;drawer.classList.add('open');backdrop.classList.add('open');drawer.setAttribute('aria-hidden','false');menuButton.setAttribute('aria-expanded','true');syncHomeHud()}
 document.addEventListener('homebase:open-layers',()=>{openMenu();showMenuView('heat');drawer.querySelector('#hbMenuClose')?.focus()});
 function closeMenu(){drawer.classList.remove('open');drawer.inert=true;backdrop.classList.remove('open');backdrop.hidden=true;drawer.setAttribute('aria-hidden','true');menuButton.setAttribute('aria-expanded','false');syncHomeHud()}
 function syncHomeHeatButton(){
  const button=homeControls.querySelector('[data-home-target="heatToggle"]');if(!button)return;
  const visible=!app.classList.contains('heat-hidden');
  button.classList.toggle('active',visible);button.setAttribute('aria-pressed',String(visible));
  button.setAttribute('aria-label',visible?'Hide heat map':'Show heat map');
  const label=button.querySelector('span');if(label)label.textContent=visible?'Heat · ON':'Heat · OFF';
 }
 syncHomeHeatButton();
 new MutationObserver(syncHomeHeatButton).observe(app,{attributes:true,attributeFilter:['class']});
 homeControls.addEventListener('click',event=>{
  const button=event.target.closest('button');if(!button)return;
  if(button.dataset.homeTarget==='heatToggle'){
   if(window.HomeBaseHeatControls?.toggleVisible)window.HomeBaseHeatControls.toggleVisible();
   else document.getElementById('heatToggle')?.click();
   syncHomeHeatButton();return;
  }
  if(button.dataset.homeTarget){const id=button.dataset.homeTarget,attribute=id.startsWith('nav')?'nav':'control';runMenuCommand({dataset:{[attribute]:id}},attribute);return}
  const action=button.dataset.homeAction;
  if(action==='menu'){openMenu();return}
  if(action==='voice'){voice.click();return}
  if(action==='fullscreen'){const root=document.documentElement;if(!document.fullscreenElement)root.requestFullscreen?.().catch(()=>{});else document.exitFullscreen?.();return}
  if(action==='eventRoute'){modules.route=!modules.route;applyModules();button.classList.toggle('active',modules.route);button.setAttribute('aria-pressed',String(modules.route));return}
  if(action==='today'){document.getElementById('time0')?.click();return}
  if(action==='online'){menuNotice('Homebase is online.');return}
 });
 menuButton.addEventListener('click',()=>drawer.classList.contains('open')?closeMenu():openMenu());
 backdrop.addEventListener('click',closeMenu);drawer.querySelector('#hbMenuClose').addEventListener('click',closeMenu);
 const menuStatus=drawer.querySelector('#hbMenuStatus');
 function syncDrivingPreferences(){
  const toggle=drawer.querySelector('#hbDrivingViewToggle');
  if(toggle)toggle.setAttribute('aria-pressed',String(drivingViewActive));
  const state=drawer.querySelector('#hbDrivingViewState'),hint=drawer.querySelector('#hbDrivingViewHint');
  if(state)state.textContent=drivingViewActive?'ON':'OFF';
  if(hint)hint.textContent=drivingViewActive?'Tap to restore your saved panels and navigation':'Tap to reduce panels and navigation while driving';
 }
 function setDrivingView(active){
  if(active===drivingViewActive)return;
  if(active){
   drivingRestoreState={modules:{...modules},navVisible:referenceNavVisible};
   write('homeBaseDrivingRestoreState',drivingRestoreState);
   setAllModules(false);setNavVisible(false);
  }else{
   const saved=drivingRestoreState;
   modules={...defaults,...(saved?.modules||{})};applyModules();setNavVisible(saved?.navVisible!==false);
  }
  drivingViewActive=active;write('homeBaseDrivingViewActive',active);syncDrivingPreferences();
 }
 function setNavVisible(value){navVisible=referenceNavVisible=!!value;app.classList.toggle('hb-show-nav',navVisible);write('homeBaseNavVisible',navVisible);write('homeBaseReferenceNavVisible',referenceNavVisible);syncHomeHud()}
 function setAllModules(value){for(const [key] of moduleMeta)modules[key]=!!value;applyModules()}
 function menuNotice(text){if(menuStatus)menuStatus.textContent=text;setVoiceStatus(text);}
 function runMenuCommand(button,attribute){
  const targetId=button.dataset[attribute];if(menuStatus)menuStatus.textContent='';
  if(attribute==='control'&&targetId!=='installBtn')document.getElementById('navMap')?.click();
  if(attribute==='control'&&targetId==='panelsBtn'){const anyVisible=moduleMeta.some(([key])=>modules[key]);setAllModules(!anyVisible);menuNotice(anyVisible?'Home panels hidden.':'Home panels shown.');closeMenu();return true}
  if(attribute==='control'&&targetId==='toggleMapTabs'){setNavVisible(!referenceNavVisible);menuNotice(referenceNavVisible?'Navigation tabs shown.':'Navigation tabs hidden.');closeMenu();return true}
  if(attribute==='control'&&targetId==='hideMapControls'){menuRestoreState={modules:{...modules},navVisible:referenceNavVisible};write('homeBaseMenuRestoreState',menuRestoreState);setAllModules(false);setNavVisible(false);document.getElementById('workspaceClose')?.click();menuNotice('Map-only view on.');closeMenu();return true}
  if(attribute==='control'&&targetId==='showMapControls'){if(drivingViewActive){setDrivingView(false);menuNotice('Driving view is OFF. Your saved layout is restored.');closeMenu();return true}const saved=menuRestoreState||read('homeBaseMenuRestoreState',null);if(saved?.modules){modules={...defaults,...saved.modules};applyModules();setNavVisible(saved.navVisible!==false)}else{setAllModules(true);setNavVisible(true)}menuNotice('Home controls restored.');closeMenu();return true}
  if(attribute==='control'&&targetId==='driveViewToggle'){setDrivingView(!drivingViewActive);menuNotice(drivingViewActive?'Driving view is ON. Close the menu to see your map.':'Driving view is OFF. Your saved layout is restored.');if(button.dataset.keepMenuOpen!=='true')closeMenu();return true}
  if(attribute==='control'&&targetId==='installBtn'&&(matchMedia('(display-mode: standalone)').matches||navigator.standalone===true)){menuNotice('Home Base is already installed on this device.');closeMenu();return true}
  const target=document.getElementById(targetId);if(!target){menuNotice('That control is temporarily unavailable.');return false}
  closeMenu();queueMicrotask(()=>{target.click();target.focus?.({preventScroll:true})});return true;
 }
 drawer.querySelectorAll('[data-nav]').forEach(button=>button.addEventListener('click',()=>runMenuCommand(button,'nav')));
 drawer.querySelectorAll('[data-control]').forEach(button=>button.addEventListener('click',()=>runMenuCommand(button,'control')));
 drawer.querySelectorAll('[data-menu-panel]').forEach(button=>button.addEventListener('click',()=>showMenuView(button.dataset.menuPanel)));
 drawer.querySelectorAll('[data-menu-back]').forEach(button=>button.addEventListener('click',()=>showMenuView(button.dataset.menuBack||'main')));
 drawer.querySelectorAll('[data-surge-apps]').forEach(button=>button.addEventListener('click',()=>{window.HomeBaseHeatControls?.setSurgeApps?.(button.dataset.surgeApps);syncSurgeApps();}));
 drawer.querySelectorAll('[data-heat-palette]').forEach(button=>button.addEventListener('click',()=>{const name=button.dataset.heatPalette;if(name==='custom'){openCustomHeat();return}if(window.HomeBaseHeatControls?.setPalette){window.HomeBaseHeatControls.setPalette(name);syncHeatMenu();menuNotice('Heat Map palette updated.')}else{menuNotice('Heat Map colors are still loading. Try again in a moment.')}}));
 customHeatInputs.forEach(input=>input.addEventListener('input',()=>{previewCustomHeat();customHeatStatus.textContent='Preview updated. Tap Apply to use these colors.'}));
 drawer.querySelector('#hbApplyCustomHeat').addEventListener('click',()=>{const colors=customHeatInputs.map(input=>input.value);if(!window.HomeBaseHeatControls?.setCustomColors){customHeatStatus.textContent='Heat Map is still loading. Try again in a moment.';return}const applied=window.HomeBaseHeatControls.setCustomColors(colors);if(!applied){customHeatStatus.textContent='Choose three valid colors and try again.';return}syncHeatMenu();customHeatStatus.textContent='Custom colors applied and saved on this device.';menuNotice('Your custom Heat Map is ready.');});
 const heatVisibility=drawer.querySelector('#hbHeatVisibility');heatVisibility?.addEventListener('click',()=>{if(window.HomeBaseHeatControls?.toggleVisible){window.HomeBaseHeatControls.toggleVisible();syncHeatMenu();menuNotice(heatVisibility.getAttribute('aria-pressed')==='true'?'Heat Map shown.':'Heat Map hidden.')}else{document.getElementById('heatToggle')?.click();syncHeatMenu()}});
 drawer.querySelectorAll('[data-menu-action]').forEach(button=>button.addEventListener('click',async()=>{
  const action=button.dataset.menuAction;if(menuStatus)menuStatus.textContent='';
  if(action==='navigate'){closeMenu();document.getElementById('mapsBtn')?.click();return}
  if(action==='share-location'){
   if(!navigator.geolocation){menuNotice('Location sharing is unavailable on this device.');return}
   button.disabled=true;menuNotice('Getting your current location…');
   navigator.geolocation.getCurrentPosition(async pos=>{button.disabled=false;const lat=pos.coords.latitude.toFixed(6),lon=pos.coords.longitude.toFixed(6),url='https://maps.google.com/?q='+lat+','+lon,text='My current location from Homebase';try{if(navigator.share)await navigator.share({title:'Homebase location',text,url});else if(navigator.clipboard){await navigator.clipboard.writeText(url);menuNotice('Location link copied.')}else{window.open(url,'_blank','noopener');closeMenu()}}catch(error){if(error?.name!=='AbortError')menuNotice('Location is ready, but sharing could not open.')}} ,()=>{button.disabled=false;menuNotice('Allow location access to share your current position.')},{enableHighAccuracy:true,timeout:9000,maximumAge:15000});return
  }
  if(action==='signout'){
   if(!window.HomeBaseAccounts?.backend){closeMenu();document.getElementById('navProfile')?.click();return}
   let signedIn=false;try{signedIn=!!(await window.HomeBaseAccounts.backend.getUser())}catch{}
   if(!signedIn){closeMenu();document.getElementById('navProfile')?.click();return}
   if(!confirm('Sign out of Homebase on this device? Your local driver data will stay on this phone.'))return;
   button.disabled=true;try{await window.HomeBaseAccounts.backend.signOut();localStorage.removeItem('homeBaseCloudOwner');await window.HomeBaseAccounts.refreshIdentity?.();closeMenu();document.getElementById('navProfile')?.click()}catch(error){button.disabled=false;menuNotice(error?.message||'Sign out could not be completed. Try again.')}return
  }
 }));
 const textToggle=drawer.querySelector('#hbShowText');textToggle.checked=showText;textToggle.addEventListener('change',()=>{showText=textToggle.checked;write('homeBaseCopilotShowText',showText);liveText.classList.toggle('visible',showText&&!!liveText.textContent)});
 const languageSelect=drawer.querySelector('#hbVoiceLanguage'),accentSelect=drawer.querySelector('#hbVoiceAccent'),styleSelect=drawer.querySelector('#hbVoiceStyle'),voiceSelect=drawer.querySelector('#hbVoiceChoice'),conversationToggle=drawer.querySelector('#hbConversationMode');
 const accents=Object.fromEntries(HomeBaseLanguages.languages.map(language=>[language.id,language.regions]));
 languageSelect.innerHTML=HomeBaseLanguages.languages.map(language=>'<option value="'+language.id+'">'+esc(language.name)+' · '+esc(language.english)+'</option>').join('');
 function saveVoicePrefs(){window.HomeBaseCopilot?.stopConversation?.();write('homeBaseVoicePrefs',voicePrefs);document.dispatchEvent(new CustomEvent('homebase:voice-preferences-changed',{detail:voicePrefs}))}
 function populateAccents(){
  const language=languageSelect.value||'en',options=accents[language]||accents.en;
  accentSelect.innerHTML=options.map(([value,label])=>'<option value="'+value+'">'+label+'</option>').join('');
  if(options.some(([value])=>value===voicePrefs.locale))accentSelect.value=voicePrefs.locale;else{accentSelect.value=options[0][0];voicePrefs.locale=accentSelect.value}
 }
 const aiVoices=[['cedar','Cedar · rich'],['marin','Marin · natural'],['onyx','Onyx · deep'],['coral','Coral · bright'],['sage','Sage · calm'],['nova','Nova · clear'],['echo','Echo · smooth'],['ash','Ash · direct'],['verse','Verse · expressive'],['shimmer','Shimmer · light'],['alloy','Alloy · balanced'],['ballad','Ballad · warm'],['fable','Fable · character']];
 function populateVoices(){
  const selected=voicePrefs.aiVoice||((voicePrefs.voiceStyle||'all')==='masculine'?'cedar':(voicePrefs.voiceStyle||'all')==='feminine'?'marin':'cedar');
  voiceSelect.innerHTML=aiVoices.map(([value,label])=>'<option value="'+value+'">'+label+'</option>').join('');
  voiceSelect.value=aiVoices.some(([value])=>value===selected)?selected:'cedar';voicePrefs.aiVoice=voiceSelect.value;
  const language=HomeBaseLanguages.get(voicePrefs.language),availability=drawer.querySelector('#hbVoiceAvailability');availability.dir='auto';availability.textContent='Home Base AI voice · '+voicePrefs.locale+' · '+(voicePrefs.voiceStyle==='masculine'?'masculine presentation':voicePrefs.voiceStyle==='feminine'?'feminine presentation':'natural presentation')+'. Device voices are fallback only.';
  drawer.querySelector('#hbVoiceCommands').textContent=language.commands.join(' · ');drawer.querySelector('#hbVoicePreview').disabled=false;
 }
 languageSelect.value=voicePrefs.language||String(voicePrefs.locale||'en-US').split('-')[0]||'en';styleSelect.value=voicePrefs.voiceStyle||'all';populateAccents();populateVoices();conversationToggle.checked=voicePrefs.conversation!==false;write('homeBaseVoicePrefs',voicePrefs);
 languageSelect.addEventListener('change',()=>{voicePrefs.language=languageSelect.value;voicePrefs.locale=(accents[voicePrefs.language]||accents.en)[0][0];populateAccents();populateVoices();saveVoicePrefs()});
 accentSelect.addEventListener('change',()=>{voicePrefs.locale=accentSelect.value;populateVoices();saveVoicePrefs()});
 styleSelect.addEventListener('change',()=>{voicePrefs.voiceStyle=styleSelect.value;if(styleSelect.value==='masculine')voicePrefs.aiVoice='cedar';else if(styleSelect.value==='feminine')voicePrefs.aiVoice='marin';populateVoices();saveVoicePrefs()});
 voiceSelect.addEventListener('change',()=>{voicePrefs.aiVoice=voiceSelect.value;saveVoicePrefs()});
 conversationToggle.addEventListener('change',()=>{voicePrefs.conversation=conversationToggle.checked;saveVoicePrefs()});
 if(window.speechSynthesis?.addEventListener)window.speechSynthesis.addEventListener('voiceschanged',populateVoices);else if(window.speechSynthesis)window.speechSynthesis.onvoiceschanged=populateVoices;
 drawer.querySelector('#hbVoicePreview').addEventListener('click',async()=>{const button=drawer.querySelector('#hbVoicePreview');button.disabled=true;try{window.HomeBaseCopilot?.stopConversation?.();const preview=window.HomeBaseCopilot?.previewAiVoice;if(!preview){setVoiceStatus('Voice preview is still loading. Try again in a moment.',true);return}await preview()}catch(error){menuNotice(error?.message||'Voice preview could not play. Try again.')}finally{button.disabled=false}});
 const colorInput=drawer.querySelector('#hbVoiceColor');colorInput.value=voiceColor;colorInput.addEventListener('input',()=>setVoiceColor(colorInput.value));
 drawer.querySelectorAll('[data-color]').forEach(button=>{button.style.setProperty('--swatch',button.dataset.color);button.addEventListener('click',()=>setVoiceColor(button.dataset.color))});
 function setVoiceColor(color){voiceColor=color;app.style.setProperty('--hb-voice-color',color);colorInput.value=color;write('homeBaseCopilotColor',color)}
 function chats(){return read('homeBaseCopilotChats',[])}
 function saveChats(value){write('homeBaseCopilotChats',value.slice(-30))}
 function activeConversation(list){const id=read('homeBaseCopilotActiveChat',null),found=list.find(item=>item.id===id);if(found&&Date.now()-Date.parse(found.updatedAt||found.startedAt)<14400000)return found;const item={id:'chat-'+Date.now(),startedAt:new Date().toISOString(),updatedAt:new Date().toISOString(),messages:[]};list.push(item);write('homeBaseCopilotActiveChat',item.id);return item}
 function logChat(role,text,meta){text=String(text||'').trim();if(!text)return;const list=chats(),conversation=activeConversation(list),last=conversation.messages[conversation.messages.length-1];if(last&&last.role===role&&last.text===text&&Date.now()-Date.parse(last.at)<2500)return;conversation.messages.push({role,text,at:new Date().toISOString(),...(meta?.photo?{photo:true}:{})});conversation.messages=conversation.messages.slice(-120);conversation.updatedAt=new Date().toISOString();saveChats(list);if(showText){liveText.textContent=(role==='user'?'You · ':'Home Base · ')+text;liveText.classList.add('visible')}renderChat()}
 function setVoiceStatus(text,sticky=false){text=String(text||'').trim();if(!text)return;if(drawer.classList.contains('open')&&menuStatus)menuStatus.textContent=text;liveText.textContent=text;liveText.classList.add('visible');clearTimeout(voiceNoticeTimer);if(!sticky&&!showText)voiceNoticeTimer=setTimeout(()=>liveText.classList.remove('visible'),2600)}
 window.HomeBaseShell={...window.HomeBaseShell,updateWeather:updateHomeWeather,logChat,setVoiceStatus,openMenu,closeMenu,openChat:()=>openChat(),runMenuCommand,renderChat:()=>renderChat()};if(window.HomeBaseWeatherState)updateHomeWeather(window.HomeBaseWeatherState);
 function renderChat(){
  const root=chat.querySelector('#hbChatContent');if(!root)return;const term=(chat.querySelector('#hbChatSearch')?.value||'').trim().toLowerCase();
  const fmt=message=>message.role==='user'?esc(message.text).replace(/\n/g,'<br>'):(window.HomeBaseChat?.format?window.HomeBaseChat.format(message.text):esc(message.text));
  const bubble=message=>'<div class="hb-chat-message '+(message.role==='user'?'user':'assistant')+'"><span>'+(message.role==='user'?'You':'Home Base')+(message.photo?' · photo':'')+'</span><div class="hb-chat-text" dir="auto">'+fmt(message)+'</div></div>';
  const card=(item,label)=>'<article class="hb-conversation" data-chat-id="'+esc(item.id)+'"><div class="hb-conversation-date"><div><b>'+label+'</b><span>'+new Date(item.startedAt).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+'</span></div><div class="hb-chat-actions"><button type="button" data-chat-continue="'+esc(item.id)+'">Continue</button><button type="button" data-chat-delete="'+esc(item.id)+'" aria-label="Delete conversation">Delete</button></div></div>'+item.messages.map(bubble).join('')+'</article>';
  const all=chats(),activeId=read('homeBaseCopilotActiveChat',null),active=all.find(item=>item.id===activeId&&item.messages.length);
  const pending=!!window.HomeBaseChat?.pending;let html='';
  if(term){const list=all.slice().reverse().filter(item=>item.messages.some(message=>message.text.toLowerCase().includes(term)));html=list.length?list.map(item=>card(item,new Date(item.startedAt).toLocaleDateString())).join(''):'<div class="hb-chat-empty"><b>No matches</b><span>Try another word.</span></div>';}
  else{
   const earlier=all.filter(item=>item!==active&&item.messages.length).reverse();
   if(earlier.length)html+='<details class="hb-chat-earlier"><summary>Earlier conversations ('+earlier.length+')</summary>'+earlier.map(item=>card(item,new Date(item.startedAt).toLocaleDateString())).join('')+'</details>';
   if(active)html+='<div class="hb-chat-thread">'+active.messages.map(bubble).join('')+'</div>';
   else html+='<div class="hb-chat-empty"><b>Ask Home Base anything</b><span>Type a question, attach a screenshot, or tap the blue voice button to talk.</span><div class="hb-chat-suggestions">'+(window.HomeBaseChat?.suggestions||[]).map(text=>'<button type="button" data-chat-suggest="'+esc(text)+'">'+esc(text)+'</button>').join('')+'</div></div>';
   if(pending)html+='<div class="hb-chat-message assistant hb-chat-typing" aria-label="Home Base is thinking"><span>Home Base</span><div class="hb-chat-dots"><i></i><i></i><i></i></div></div>';
  }
  root.innerHTML=html;
  root.querySelectorAll('[data-chat-continue]').forEach(button=>button.addEventListener('click',()=>{write('homeBaseCopilotActiveChat',button.dataset.chatContinue);const search=chat.querySelector('#hbChatSearch');if(search)search.value='';renderChat();window.HomeBaseChat?.focus?.()}));
  root.querySelectorAll('[data-chat-delete]').forEach(button=>button.addEventListener('click',()=>{const id=button.dataset.chatDelete;if(!confirm('Delete this Home Base conversation?'))return;saveChats(chats().filter(item=>item.id!==id));if(read('homeBaseCopilotActiveChat',null)===id)write('homeBaseCopilotActiveChat',null);renderChat()}));
  root.querySelectorAll('[data-chat-suggest]').forEach(button=>button.addEventListener('click',()=>window.HomeBaseChat?.submit?.(button.dataset.chatSuggest,null)));
  if(!term)requestAnimationFrame(()=>{root.scrollTop=root.scrollHeight});
 }
 // Typing ends a running voice conversation, so the mic and spoken replies don't fight the keyboard.
 function openChat(){closeMenu();if(window.HomeBaseCopilot?.voiceActive?.())window.HomeBaseCopilot.stopConversation?.('Voice paused while you type.');chat.hidden=false;syncHomeHud();renderChat();window.HomeBaseChat?.install?.()}
 function closeChat(){chat.hidden=true;syncHomeHud()}
 drawer.querySelector('#hbChatOpen').addEventListener('click',openChat);chat.querySelector('#hbChatClose').addEventListener('click',closeChat);let searchTimer=null;chat.querySelector('#hbChatSearch').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(renderChat,200)});chat.querySelector('#hbNewChat').addEventListener('click',()=>{write('homeBaseCopilotActiveChat',null);renderChat();window.HomeBaseChat?.focus?.()});
 function syncVoiceState(){
  const listen=document.getElementById('copilotListen'),status=document.getElementById('copilotStatus');if(!listen)return;
  const listening=listen.getAttribute('aria-pressed')==='true'||/listening|cancel/i.test(listen.textContent||'');const responding=/speaking/i.test(status?.textContent||'');
  voice.classList.toggle('listening',listening);voice.classList.toggle('responding',!listening&&responding);voice.setAttribute('aria-pressed',listening?'true':'false');voice.setAttribute('aria-label',listening?'Stop listening':responding?'Home Base is responding':'Talk to Home Base');
 }
 voice.addEventListener('click',()=>{if(window.HomeBaseCopilot?.toggleConversation)return window.HomeBaseCopilot.toggleConversation();const listen=document.getElementById('copilotListen');if(listen)listen.click();else window.HomeBaseCopilot?.command?.('what is the plan')});
 const stateObserver=new MutationObserver(syncVoiceState);const observeCopilot=()=>{const listen=document.getElementById('copilotListen'),status=document.getElementById('copilotStatus');if(listen){stateObserver.observe(listen,{attributes:true,childList:true,subtree:true});if(status)stateObserver.observe(status,{childList:true,subtree:true});syncVoiceState();return true}return false};
 if(!observeCopilot()){let tries=0;const timer=setInterval(()=>{if(observeCopilot()||++tries>40)clearInterval(timer)},250)}
 document.addEventListener('keydown',event=>{if(event.key==='Escape'){closeMenu();closeChat()}});
 applyModules();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bootHomeBaseShell);else bootHomeBaseShell();
})();
