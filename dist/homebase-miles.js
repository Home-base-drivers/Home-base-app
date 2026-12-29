// Miles log under Earnings: the driver's own odometer readings, two a shift. Miles driven are the
// last reading of a working day less the first; miles with a rider come from the saved trips. The
// rest is driving between trips. Nothing is estimated: a day with one reading shows no miles.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HomeBaseMiles=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const TZ='America/New_York',HOUR=3600000,MAX_DAY=1200,num=v=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))?0:Number(v);
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 // A shift that ends at 2 AM belongs to the day it started; the working day turns over at 4 AM.
 const workDay=(ms,tz=TZ)=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ms-4*HOUR));
 const shift=(key,n)=>{const d=new Date(key+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);},monday=key=>shift(key,-((new Date(key+'T12:00:00Z').getUTCDay()+6)%7));
 const pretty=key=>new Date(key+'T12:00:00Z').toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'}),mi=n=>Math.round(n).toLocaleString('en-US')+' mi';

 // One line per working day, newest first, and totals for this week and the last 30 days.
 function milesView({readings=[],fills=[],trips=[],ledger=[]},{now=Date.now(),tz=TZ}={}){
  const days=new Map(),day=k=>days.get(k)||days.set(k,{day:k,marks:[],apps:{}}).get(k);
  for(const [at,miles] of [...readings.map(r=>[Date.parse(r.readAt),num(r.odometer)]),...fills.filter(f=>f.filledAt).map(f=>[Date.parse(f.filledAt),num(f.odometer)])])if(Number.isFinite(at)&&miles>0)day(workDay(at,tz)).marks.push(miles);
  // The same ride can be saved as a trip and as an earnings row, so the larger of the two counts.
  const rider=(k,app,kind,miles)=>{if(!(miles>0)||!days.has(k))return;const a=day(k).apps[app]||(day(k).apps[app]={trips:0,rows:0});a[kind]+=miles;};
  for(const t of trips){const at=Date.parse(t?.request_time);if(Number.isFinite(at))rider(workDay(at,tz),t.platform,'trips',num(t.trip_distance));}
  for(const r of ledger){if(!r||r.payType==='payout')continue;const at=r.timePrecision?Date.parse(r.startedAt):NaN;rider(Number.isFinite(at)?workDay(at,tz):r.date,r.platform,'rows',num(r.miles));}
  const list=[...days.values()].map(d=>{
   const span=Math.max(...d.marks)-Math.min(...d.marks),odd=span>MAX_DAY,driven=d.marks.length>1&&!odd?span:null,withRider=Math.round(Object.values(d.apps).reduce((s,a)=>s+Math.max(a.trips,a.rows),0)*10)/10;
   return{day:d.day,readings:d.marks.length,driven,odd,withRider,between:driven!==null&&withRider>0&&driven>=withRider?Math.round((driven-withRider)*10)/10:null};
  }).sort((a,b)=>b.day.localeCompare(a.day));
  const today=workDay(now,tz),total=from=>{const l=list.filter(d=>d.day>=from&&d.day<=today&&d.driven!==null),split=l.filter(d=>d.between!==null);return{driven:l.reduce((s,d)=>s+d.driven,0),days:l.length,withRider:split.reduce((s,d)=>s+d.withRider,0),between:split.reduce((s,d)=>s+d.between,0),splitDays:split.length};};
  return{days:list,week:total(monday(today)),month:total(shift(today,-29))};
 }
 function html(view,readings,{tz=TZ,message=''}={}){
  const w=view.week,m=view.month,tile=(a,b)=>'<div><span>'+a+'</span><b>'+esc(b)+'</b></div>',time=r=>new Date(r.readAt).toLocaleString('en-US',{timeZone:tz,weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
  return'<h3>MILES LOG &middot; YOUR SHIFTS</h3><p class="earnings-data-note">Take a picture of your odometer when you start and when you finish. Home Base works out the miles in between. Only you can see this.</p>'+
   '<div class="planner-metrics">'+tile('Driven this week',w.days?mi(w.driven):'No full shift yet')+tile('Last 30 days',m.days?mi(m.driven):'No full shift yet')+tile('With a rider, 30 days',m.splitDays?mi(m.withRider):'Add trip lists')+tile('Between trips, 30 days',m.splitDays?mi(m.between):'Add trip lists')+'</div>'+
   (m.splitDays&&m.splitDays<m.days?'<p class="earnings-data-note">The split covers '+m.splitDays+' of '+m.days+' days, the ones with trip miles saved.</p>':'')+
   view.days.slice(0,10).map(d=>'<div class="car-row"><span>'+esc(pretty(d.day))+(d.between!==null?' &middot; '+esc(mi(d.between))+' between trips':'')+'</span><b>'+(d.driven!==null?esc(mi(d.driven)):d.odd?'Check the readings':'One reading only')+'</b></div>').join('')+
   '<form class="hb-miles-add"><label>Odometer now<input name="odometer" inputmode="numeric" autocomplete="off" placeholder="Example: 84210"></label><button type="submit">Add</button></form><p class="earnings-data-note" role="status" aria-live="polite">'+esc(message)+'</p>'+
   (readings.length?'<details class="earnings-fallback"><summary>Your readings</summary>'+readings.slice(0,30).map(r=>'<div class="car-row"><span>'+esc(time(r))+'</span><b>'+Number(r.odometer).toLocaleString('en-US')+'</b><button type="button" data-remove="'+esc(r.readingId)+'" aria-label="Remove the reading from '+esc(time(r))+'">Remove</button></div>').join('')+'</details>':'');
 }
 const STYLE='#milesLog .car-row{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:.78rem;padding:6px 0;border-bottom:1px solid rgba(94,155,190,.15)}#milesLog .car-row span{flex:1}#milesLog .hb-miles-add{display:flex;align-items:end;gap:8px;margin:12px 0 0}#milesLog .hb-miles-add label{flex:1;display:grid;gap:4px;font-size:.68rem;color:var(--muted,#9fb3c0)}#milesLog input{width:100%;box-sizing:border-box;min-height:44px;border-radius:8px;border:1px solid rgba(91,145,178,.5);background:#061018;color:#fff;font:700 1rem Arial,sans-serif;padding:6px 10px}#milesLog .hb-miles-add button{min-height:44px;border-radius:8px;border:0;background:#d6a537;color:#061018;font:800 .85rem Arial,sans-serif;padding:0 18px}#milesLog [data-remove]{background:none;border:0;color:inherit;text-decoration:underline;font-size:.7rem;min-height:40px;padding:0 4px}';

 // ---------- the phone screen ----------
 const backend=()=>window.HomeBaseAccounts?.backend,ask=body=>backend().evaluateDispatch({operation:'miles',...body}),local=k=>{try{return JSON.parse(localStorage.getItem(k))||[];}catch{return[];}},zone=()=>{try{return typeof marketTimeZone==='string'&&marketTimeZone?marketTimeZone:TZ;}catch{return TZ;}};
 async function mount(rootEl){
  if(!rootEl||rootEl.querySelector('#milesLog'))return;const by=rootEl.querySelector('#fuelLog');if(!by||!backend())return;
  const box=document.createElement('section');box.id='milesLog';box.className='workspace-section';box.hidden=true;by.after(box);
  let readings=null,fills=[],trips=[];
  try{const me=await backend().getUser();if(!me?.id||me.is_anonymous)return;
   const [r,f,t]=await Promise.all([ask({action:'list'}),backend().listFuelFills(),backend().listDispatchTrips().catch(()=>local('homeBaseTripRows'))]);readings=Array.isArray(r?.readings)?r.readings:null;fills=f;trips=t;}catch{return;}
  if(!readings)return;
  const draw=(message='')=>{
   const tz=zone(),open=box.querySelector('details')?.open;box.hidden=false;box.innerHTML='<style>'+STYLE+'</style>'+html(milesView({readings,fills,trips,ledger:local('homeBaseLedger')},{tz}),readings,{tz,message});if(open)box.querySelector('details')?.setAttribute('open','');
   box.querySelector('form').onsubmit=async e=>{e.preventDefault();const v=Number(String(new FormData(e.target).get('odometer')||'').replace(/[, ]/g,'')),last=readings[0]?.odometer;
    if(!(v>0&&v<=2000000))return draw('Type the total miles on your dashboard.');if(last&&v<last)return draw('That is lower than your last reading, '+Number(last).toLocaleString('en-US')+'. Check the number, or remove the wrong one below.');
    const row={readingId:'odo-'+new Date().toISOString().replace(/[^0-9]/g,'').slice(0,17),readAt:new Date().toISOString(),odometer:Math.round(v*10)/10,source:'manual'};
    try{await ask({action:'save',rows:[row]});readings=[row,...readings];draw('Saved.');}catch(error){draw(error?.message||'That did not save. Try again.');}};
   let armed='';box.querySelectorAll('[data-remove]').forEach(b=>b.onclick=async()=>{if(armed!==b.dataset.remove){armed=b.dataset.remove;b.textContent='Tap again to remove';return;}try{await ask({action:'remove',id:armed});readings=readings.filter(r=>r.readingId!==armed);draw('Removed.');}catch(error){draw(error?.message||'That did not work. Try again.');}});
  };draw();
 }
 if(typeof window!=='undefined'&&typeof document!=='undefined'){
  const hook=()=>{if(typeof window.renderEarningsPanel!=='function')return false;const base=window.renderEarningsPanel;window.renderEarningsPanel=function(...args){const out=base.apply(this,args);try{mount(document.getElementById('workspaceContent'));}catch{}return out;};return true;};
  const start=()=>{if(!hook())window.addEventListener('load',hook,{once:true});};if(document.readyState==='complete')start();else window.addEventListener('load',start,{once:true});
 }
 return{milesView,html,workDay,mount};
});
