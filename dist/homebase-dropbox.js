// Automatic screenshots: the driver connects their own Dropbox, the phone drops its screenshots in
// one Home Base folder there, Claude reads them on the server, and this card shows how many are
// waiting. When the app opens, the pictures the rules are sure about are saved by themselves; anything
// unclear waits for the driver on the same list as a picture added by hand (homebase-shots.js). A
// driver who wants to see every picture first can switch that on. The card stays hidden until the server says the option is set up.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HomeBaseDropbox=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),pics=n=>n+' picture'+(n===1?'':'s');
 const PAUSED={
  daily_images_used_up:n=>'Today\'s screenshot readings on your plan are used. '+pics(n)+' will be read tomorrow.',
  daily_messages_used_up:n=>'Today\'s Home Base AI messages are used. '+pics(n)+' will be read tomorrow.',
  kept_for_chat:n=>'Reading stopped for today so you still have messages left for Home Base AI. '+pics(n)+' will be read later.',
  monthly_messages_used_up:n=>'This month\'s Home Base AI messages are used. '+pics(n)+' will be read next month, or sooner on a higher plan.',
  free_pool_used_up:n=>'Free readings are at today\'s limit for everyone. '+pics(n)+' will be read tomorrow.',
  email_unconfirmed:()=>'Confirm your email address first. Then your pictures are read.',
  unavailable:n=>'Reading is on a short break. '+pics(n)+' will be read next time you open Home Base.'};
 // One plain line for where things stand.
 function statusLine(s){
  if(s.reconnect)return'Dropbox needs you to connect again. Nothing was lost.';
  const wait=s.waiting>0?(PAUSED[s.paused]?PAUSED[s.paused](s.waiting):pics(s.waiting)+' being read now.'):'',ready=s.ready>0?pics(s.ready)+' read and ready to check.':'',bad=s.failed>0?pics(s.failed)+' could not be read. Add '+(s.failed===1?'it':'them')+' by hand below.':'';
  return[ready,wait,bad].filter(Boolean).join(' ')||'Connected. New pictures show up here by themselves.';
 }
 const isAndroid=()=>typeof navigator!=='undefined'&&/android/i.test(navigator.userAgent);
 // An owner can share the finished iPhone shortcut; then drivers add it in one tap.
 const SHORTCUT=/^https:\/\/www\.icloud\.com\/shortcuts\/[0-9a-f]{32}$/;
 function steps(folder,phone,shortcut){
  const where='<b>Apps &rsaquo; '+esc(folder)+'</b>',app='Get the free <b>Dropbox</b> app and sign in to the Dropbox you connected to Home Base.',pick='Pick <b>Time of Day</b>, a time you are usually home, <b>Daily</b> and <b>Run Immediately</b>.';
  if(phone==='android')return['Get <b>Autosync for Dropbox</b> from the Play Store and sign in to the Dropbox you connected to Home Base.','Add one folder pair. On the phone pick your <b>Screenshots</b> folder. In Dropbox pick '+where+'.','Set it to <b>upload only</b>, so nothing on your phone is changed.','Take a screenshot to try it. It shows up in Home Base a few minutes later.'];
  if(SHORTCUT.test(shortcut||''))return[app,'<a href="'+shortcut+'" target="_blank" rel="noopener">Add the Home Base shortcut</a>. When it asks where to save, choose '+where+'.','Open <b>Shortcuts</b>, tap <b>Automation</b>, then <b>+</b>. '+pick+' Then choose the Home Base shortcut.','Run it once to try it. Your screenshots show up in Home Base a few minutes later.'];
  return[app,'Open <b>Shortcuts</b>, tap <b>Automation</b>, then <b>+</b>. '+pick,'Tap <b>New Blank Automation</b> and add <b>Find Photos</b>. Set <b>Album</b> is <b>Screenshots</b>, and <b>Date Taken</b> is in the last <b>1 day</b>.','Add <b>Save to Dropbox</b> (or <b>Save File</b>, with Dropbox picked) and choose the folder '+where+'. Turn off <b>Ask Where to Save</b>.','Tap the play button once to try it. Your screenshots show up in Home Base a few minutes later.'];
 }
 function setup(folder,android,shortcut){
  const part=(title,phone,open)=>'<details class="earnings-fallback"'+(open?' open':'')+'><summary>'+title+'</summary><ol class="earnings-data-note" style="padding-left:18px;font-size:13px"><li>'+steps(folder,phone,shortcut).join('</li><li>')+'</li></ol></details>';
  return'<p class="earnings-data-note" style="font-size:13px">One more thing, on your phone: tell it to copy screenshots into that folder. You do this once.</p>'+(android?part('Set up my Android phone','android',true)+part('Set up an iPhone','iphone',false):part('Set up my iPhone','iphone',true)+part('Set up an Android phone','android',false));
 }
 // What to take every shift. Everything is a screenshot, so one phone setup covers all of it and no
 // other photo ever leaves the phone. Shown here and in the lesson (tracking.html).
 const SHIFT=[['Start','Your odometer. Take a photo of the dashboard, open it, and take a screenshot of it.'],['Gas','The pump receipt, the same way. The odometer too, if you want miles per gallon.'],['Finish','Your odometer again. The miles in between are your shift.'],['Uber','The day total, then the trip list. The list is where your trip miles come from.'],['Empower','The Daily list. It shows pay, rides and miles.'],['Surge','A map or alert with dollar amounts, whenever you see one. It feeds your heat map.']];
 const LESSON='<p class="earnings-data-note" style="font-size:13px"><a href="tracking.html" target="_blank" rel="noopener">Learn it in five steps</a></p>';
 const shiftList=()=>'<details class="earnings-fallback"><summary>What to take every shift</summary><ul class="earnings-data-note" style="padding-left:18px;font-size:13px">'+SHIFT.map(([t,x])=>'<li><b>'+t+':</b> '+x+'</li>').join('')+'</ul></details>';
 const line=(text,id='')=>'<p class="earnings-data-note" style="font-size:13px"'+(id?' id="'+id+'"':'')+' role="status" aria-live="polite">'+text+'</p>';
 // The card for a status. Pure, so it can be tested without a phone.
 function card(s,{android=false,message=''}={}){
  if(!s?.configured)return'';
  const head='<h3>TRACK YOUR DRIVING AUTOMATICALLY</h3>',say=message?line(esc(message),'hbDropboxSay'):'<p id="hbDropboxSay" class="earnings-data-note" style="font-size:13px" role="status" aria-live="polite"></p>';
  if(!s.connected&&!s.reconnect)return head+'<p class="earnings-data-note" style="font-size:13px">Take a screenshot, and that is it. Your phone sends it through your own Dropbox, Home Base AI reads your earnings, gas and miles from it, and your totals update by themselves. Anything unclear waits for you to check.</p><p class="earnings-data-note" style="font-size:13px">Home Base gets <b>one folder</b> in your Dropbox and cannot see anything else there, your other photos included. A free Dropbox works. You do not need a Claude account: Home Base AI does the reading, and each picture uses one of your plan\'s screenshot readings.</p>'+LESSON+'<button type="button" class="primary-action" data-dropbox="connect">Connect Dropbox</button>'+say+'<p class="earnings-data-note">Home Base is not affiliated with Dropbox.</p>';
  return head+line(esc(statusLine(s)))+(s.reconnect?'<button type="button" class="primary-action" data-dropbox="connect">Connect again</button>':'')+
   (s.ready>0?'<button type="button" class="primary-action" data-dropbox="check">Check '+pics(Math.min(s.ready,80))+'</button>':'')+say+
   '<label class="earnings-data-note" style="display:flex;align-items:center;gap:8px;font-size:13px;min-height:40px"><input type="checkbox" data-dropbox-ask'+(s.ask?' checked':'')+'> Show me every picture before saving</label>'+
   (s.synced_at&&(s.ready||s.waiting||s.used)?'<details class="earnings-fallback"><summary>Phone setup and Dropbox</summary>':'')+shiftList()+setup(s.folder||'Home Base Drivers',android,s.shortcut)+LESSON+
   '<div class="earnings-options-actions">'+(s.ready>0||s.failed>0?'<button type="button" data-dropbox="clear">Clear this list</button>':'')+'<button type="button" data-dropbox="disconnect">Disconnect Dropbox</button></div><p class="earnings-data-note">Your pictures stay in your Dropbox. Home Base keeps only the driving numbers. You can delete the pictures there any time after they are read.</p>'+
   (s.synced_at&&(s.ready||s.waiting||s.used)?'</details>':'');
 }

 // ---------- the phone screen ----------
 let status=null,message='',polls=0,timer=null,working=false,armed='';
 const backend=()=>window.HomeBaseAccounts?.backend,ask=(action,ids)=>backend().evaluateDispatch({operation:'dropbox',action,...(ids?{ids}:{})});
 const USED='homeBaseDropboxUsed',used=()=>{try{return localStorage.getItem(USED)==='1';}catch{return false;}};
 const ASK='homeBaseDropboxAsk',askFirst=()=>{try{return localStorage.getItem(ASK)==='1';}catch{return false;}};
 const box=()=>document.getElementById('hbDropbox');
 // Saves what is clear. left: how many were already looked at and wait for the driver.
 let left=0;
 async function autoSave(s){
  left=Math.min(left,s?.ready||0);if(!s?.connected||askFirst()||!(s.ready>left)||!window.HomeBaseShots?.fileSure)return null;
  const {shots}=await ask('readings');if(!shots?.length)return null;
  const r=await window.HomeBaseShots.fileSure(shots);if(!r)return null;
  if(r.filed.length)await ask('done',r.filed);left=Math.max(0,s.ready-r.filed.length);s.ready=left;return r;
 }
 function draw(){
  const el=box();if(!el)return;const html=card(status?{...status,used:used(),ask:askFirst()}:null,{android:isAndroid(),message});el.hidden=!html;if(!html)return;
  const open=[...el.querySelectorAll('details')].map(d=>d.open),same=el.querySelectorAll('details').length;el.innerHTML=html;
  const now=el.querySelectorAll('details');if(now.length===same)now.forEach((d,i)=>{d.open=open[i];});
  el.querySelectorAll('[data-dropbox]').forEach(b=>b.onclick=()=>act(b.dataset.dropbox));
  const first=el.querySelector('[data-dropbox-ask]');if(first)first.onchange=()=>{try{localStorage.setItem(ASK,first.checked?'1':'0');}catch{}left=0;polls=0;refresh();};
 }
 async function refresh(){
  clearTimeout(timer);if(!box()||working)return;
  try{const me=await backend()?.getUser?.();status=me?.id&&!me.is_anonymous?await ask('status'):null;}catch{/* keep what is shown; an old server does not know this request */}
  if(status?.ready>0)try{localStorage.setItem(USED,'1');}catch{}
  draw();
  if(status?.ready>left&&!askFirst()){
   working=true;let r=null;try{r=await autoSave(status);}catch{/* the pictures stay on the list, and the next look tries again */}finally{working=false;}
   if(r?.added){message=r.text;const w=document.getElementById('workspaceContent');
    // The totals above are drawn again, unless the driver is typing in one of the boxes.
    if(typeof window.renderEarningsPanel==='function'&&!w?.contains(document.activeElement)){window.renderEarningsPanel(r.text);return;}}
   draw();
  }
  if(status?.connected&&status.waiting>0&&!status.paused&&polls++<30)timer=setTimeout(refresh,10000);
 }
 async function act(what){
  if(working)return;
  // Disconnecting and clearing take a second tap.
  if(['disconnect','clear'].includes(what)&&armed!==what){armed=what;message=what==='clear'?'This removes the pictures on this list without saving their numbers. Tap Clear this list again to do it.':'This turns automatic screenshots off and forgets pictures you have not saved yet. Your saved records and your Dropbox files stay. Tap Disconnect Dropbox again to do it.';draw();return;}
  armed='';working=true;message=what==='connect'?'Opening Dropbox…':what==='check'?'Loading your pictures…':'One moment…';draw();
  try{
   if(what==='connect'){const r=await ask('connect');if(!r?.url||!r.url.startsWith('https://www.dropbox.com/oauth2/authorize?'))throw Error('Dropbox could not be opened. Try again.');message='Finish in Dropbox, then come back here.';location.href=r.url;}
   else if(what==='check'){
    const {shots}=await ask('readings');if(!shots?.length){message='Nothing left to check.';}
    else{
     const previews=async show=>{for(let i=0;i<shots.length;i+=12){try{const r=await ask('previews',shots.slice(i,i+12).map(s=>s.id));for(const [id,src] of Object.entries(r?.previews||{}))show(id,src);}catch{return;}}};
     const result=await window.HomeBaseShots.reviewRead(shots,{head:status.ready>shots.length?'These are the first '+shots.length+' of '+status.ready+'.':'',previews});
     if(!result)message='Nothing was saved. Your pictures are still here.';
     else{message=result.text;if(result.filed.length)await ask('done',result.filed).catch(()=>{message+=' Some may show up here again; nothing is saved twice.';});
      const left=shots.length-result.filed.length;if(left)message+=' '+pics(left)+' still '+(left===1?'needs':'need')+' your eye.';
      if(typeof window.renderEarningsPanel==='function'){working=false;window.renderEarningsPanel(result.text);}}
    }
   }else{await ask(what);message=what==='clear'?'The list is clear.':'Dropbox is disconnected.';}
  }catch(error){message=error?.message||'That did not work. Try again in a moment.';}
  finally{working=false;}
  polls=0;draw();await refresh();
 }
 function mount(rootEl){
  if(!rootEl||rootEl.querySelector('#hbDropbox'))return;const by=rootEl.querySelector('#hbShots');if(!by)return;
  const s=document.createElement('section');s.id='hbDropbox';s.className='workspace-section';s.hidden=true;by.before(s);polls=0;left=0;draw();refresh();
 }
 if(typeof window!=='undefined'&&typeof document!=='undefined'){
  const hook=()=>{if(typeof window.renderEarningsPanel!=='function')return false;const base=window.renderEarningsPanel;window.renderEarningsPanel=function(...args){const out=base.apply(this,args);try{mount(document.getElementById('workspaceContent'));}catch{}return out;};return true;};
  // homebase-shots.js adds its card first. This is the usual way to track, so it goes on top.
  const start=()=>{if(!hook())window.addEventListener('load',hook,{once:true});};if(document.readyState==='complete')start();else window.addEventListener('load',start,{once:true});
  // Opening the app is enough: the pictures from the last shift are in before Earnings is.
  window.addEventListener('load',()=>setTimeout(async()=>{if(!used()||box()||working)return;working=true;try{const me=await backend()?.getUser?.();if(me?.id&&!me.is_anonymous){const r=await autoSave(await ask('status'));if(r?.added)message=r.text;}}catch{}finally{working=false;if(box())refresh();}},6000),{once:true});
  // Coming back from Dropbox, or opening the app after a shift.
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){polls=0;message=message==='Finish in Dropbox, then come back here.'?'':message;refresh();}});
 }
 return{card,statusLine,steps,SHIFT,mount,refresh};
});
