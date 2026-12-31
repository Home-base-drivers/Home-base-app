// The apps a driver can track, in one place: rideshare plus delivery (Uber Eats, DoorDash, Grubhub,
// Amazon Flex, Spark). It holds each driver's choice of apps, compares them from the driver's own
// saved pay, and logs delivery work. Delivery apps never get a made-up rate: until the driver has
// logged pay, the app says so.
(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HomeBasePlatforms=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
 'use strict';
 const TZ='America/New_York',RIDE=['Uber','Lyft','Empower'],PROFILE='homeBaseDriverProfile',LEDGER='homeBaseLedger';
 // How each app pays decides how its time is counted (checked against the apps' own help pages, Dec 2026):
 //  Uber Eats    pay per trip; the Uber Driver app also shows hours online.
 //  DoorDash     pay per offer, or an hourly rate for active time only. Dash time includes the waiting.
 //  Grubhub      pay per order plus tips; drivers schedule blocks.
 //  Amazon Flex  one price for a whole block, paid in full even when the block ends early.
 //  Spark        pay per trip, which can hold several orders. No hours are reported.
 // basis is what the driver's time usually covers there: 'online' = all of it, waiting included;
 // 'active' = only the time on a job.
 const DELIVERY=[
  {name:'Uber Eats',badge:'UE',unit:'delivery',units:'deliveries',basis:'online',color:'#35d39a',match:/uber.?eats/i,shot:'ubereats',jobs:'Deliveries',time:'Hours online in the Uber Driver app'},
  {name:'DoorDash',badge:'DD',unit:'delivery',units:'deliveries',basis:'online',color:'#ff9d37',match:/door.?dash|\bdasher\b/i,shot:'doordash',jobs:'Deliveries',time:'Dash time, waiting included'},
  {name:'Grubhub',badge:'GH',unit:'order',units:'orders',basis:'online',color:'#ffd257',match:/grub.?hub/i,shot:'grubhub',jobs:'Orders',time:'Your whole block, waiting included'},
  {name:'Amazon Flex',badge:'AF',unit:'block',units:'blocks',basis:'online',color:'#20d4ff',match:/amazon.?flex/i,shot:'flex',jobs:'Blocks',time:'From the block\'s start to your last drop-off'},
  {name:'Spark',badge:'SP',unit:'trip',units:'trips',basis:'active',color:'#079cff',match:/\bspark\b/i,shot:'spark',jobs:'Trips',time:'From accepting the trip to the last drop-off'}
 ];
 const BY_NAME=new Map(DELIVERY.map(d=>[d.name,d]));
 const num=v=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))?null:Number(v),r2=n=>Math.round(n*100)/100;
 const slug=s=>String(s).toLowerCase().replace(/[^a-z0-9]+/g,'');
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=n=>(n<0?'-':'')+'$'+Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g,',');
 const plural=(n,one,many)=>n+' '+(n===1?one:many);
 const info=name=>BY_NAME.get(name)||null,isDelivery=name=>BY_NAME.has(name);
 // One name per delivery app however a file spells it ("Walmart Spark", "Doordash"). Every other
 // name is returned exactly as it was.
 function canonical(name){const s=String(name??'');return DELIVERY.find(d=>d.match.test(s))?.name||name;}
 // Which delivery apps to offer. The other markets keep what they had.
 function deliveryFor(countryCode='US'){return String(countryCode||'US').toUpperCase()==='US'?DELIVERY.slice():[DELIVERY[0]];}

 // ---------- the driver's choice ----------
 // Kept inside the driver profile, which already saves to the account. Each tap is stored under its
 // own time, {"Spark":{"1767220000000":true}}, and the newest tap counts. Two phones that merge their
 // profiles keep both taps, so an older phone can't undo a newer choice.
 function storeOf(store){return store||(typeof localStorage!=='undefined'?localStorage:null);}
 function readJson(store,key,fallback){try{return JSON.parse(storeOf(store)?.getItem(key)||'null')??fallback;}catch{return fallback;}}
 const newest=log=>log&&typeof log==='object'?Math.max(0,...Object.keys(log).map(Number).filter(Number.isFinite)):0;
 function choice(name,store){const log=readJson(store,PROFILE,{})?.trackedPlatforms?.[name],at=newest(log);return at?log[at]===true:null;}
 function setTracked(changes,store,now=Date.now()){
  const s=storeOf(store),profile=readJson(s,PROFILE,{})||{},log={...(profile.trackedPlatforms||{})};
  for(const [name,on] of Object.entries(changes)){const at=Math.max(now,newest(log[name])+1);log[name]={[at]:!!on};}
  s.setItem(PROFILE,JSON.stringify({...profile,trackedPlatforms:log}));
 }
 // fallback: the apps this driver was already comparing before they ever chose.
 function trackedNames(names,fallback=[],store){const on=names.filter(n=>{const c=choice(n,store);return c===null?fallback.includes(n):c;});return on.length?on:names.filter(n=>fallback.includes(n));}
 // Hidden only when the driver turned the app off themselves and has nothing saved for it.
 function hidden(name,records=[],store){return choice(name,store)===false&&!records.some(r=>canonical(r?.platform)===name);}
 // Rides and Uber Eats share one Uber Driver app, so its screens show both together. They are filed
 // under Uber, except for a driver who only delivers.
 function uberScreenApp(store){return choice('Uber Eats',store)===true&&choice('Uber',store)===false?'Uber Eats':'Uber';}

 // ---------- the driver's records ----------
 // Delivery work typed here is only ever added to. A late tip is its own row (-tip-), and a mistake is
 // cancelled by a row for the opposite amount (-void), so another phone holding an older copy can
 // never bring a wrong number back. Every screen sees the finished entry, not the pieces.
 const ENTRY=/^(delivery-[a-z]+-\d{8}-[a-z0-9]+)(?:-(tip|void)(?:-[a-z0-9]+)?)?$/;
 function foldEntries(records){
  const parts=new Map();
  for(const r of records||[]){const m=ENTRY.exec(String(r?.id||''));if(!m)continue;const p=parts.get(m[1])||parts.set(m[1],{tips:0,late:0}).get(m[1]);if(m[2]==='void')p.void=true;else if(m[2]==='tip'){p.tips+=num(r.earnings)||0;p.late++;}else p.base=true;}
  if(!parts.size)return records;
  return records.flatMap(r=>{const m=ENTRY.exec(String(r?.id||''));if(!m)return[r];const p=parts.get(m[1]);if(!p.base)return[r];if(p.void||m[2])return[];return p.late?[{...r,earnings:r2((num(r.earnings)||0)+p.tips),lateTips:r2(p.tips)}]:[r];});
 }
 function normalizeRecords(records){return foldEntries((records||[]).map(r=>{const name=canonical(r?.platform);return r&&name!==r.platform?{...r,platform:name}:r;}));}

 const formats=new Map(),dayFormat=tz=>formats.get(tz)||formats.set(tz,new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'})).get(tz);
 function dayOf(value,tz=TZ){const p=Object.fromEntries(dayFormat(tz||TZ).formatToParts(new Date(value)).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;}
 function shiftDay(day,n){const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
 const recordDay=(r,tz)=>r.timePrecision&&Number.isFinite(Date.parse(r.startedAt))?dayOf(r.startedAt,tz):/^\d{4}-\d{2}-\d{2}$/.test(r.date||'')?r.date:null;
 // Pay from the driver's own rows, app by app. Whole time (waiting included) and time on jobs are two
 // different measures and are never mixed. Each rate uses only the rows that have both sides of it.
 function compare(records,{names=null,days=60,now=Date.now(),tz=TZ}={}){
  const today=dayOf(now,tz),from=shiftDay(today,1-days),by=new Map();
  const row=name=>by.get(name)||by.set(name,{name,delivery:isDelivery(name),gross:0,rows:0,jobs:0,jobsGross:0,onlineHours:0,onlineGross:0,activeHours:0,activeGross:0,miles:0,milesGross:0,assumed:false}).get(name);
  for(const name of names||[])row(name);
  for(const r of normalizeRecords(records)){
   if(!r||r.payType==='payout'||(names&&!names.includes(r.platform)))continue;
   const pay=num(r.earnings),day=pay===null?null:recordDay(r,tz);if(!day||day<from||day>today)continue;
   const p=row(r.platform),h=num(r.hours),miles=num(r.miles),jobs=num(r.trips);p.gross+=pay;p.rows++;
   if(jobs>0){p.jobs+=jobs;p.jobsGross+=pay;}
   if(miles>0){p.miles+=miles;p.milesGross+=pay;}
   // Hours saved without saying what they cover count the way that delivery app usually logs time.
   const kind=r.hoursType==='online'||r.hoursType==='active'?r.hoursType:isDelivery(r.platform)&&h>0?(p.assumed=true,info(r.platform).basis):null;
   if(h>0&&kind==='online'){p.onlineHours+=h;p.onlineGross+=pay;}else if(h>0&&kind==='active'){p.activeHours+=h;p.activeGross+=pay;}
  }
  return[...by.values()].map(p=>({...p,gross:r2(p.gross),perOnline:p.onlineHours>0?r2(p.onlineGross/p.onlineHours):null,perActive:p.activeHours>0?r2(p.activeGross/p.activeHours):null,perMile:p.miles>0?r2(p.milesGross/p.miles):null,perJob:p.jobs>0?r2(p.jobsGross/p.jobs):null})).sort((a,b)=>b.gross-a.gross||0);
 }
 // The best payer, only between apps measured the same way and with enough hours to mean something.
 const ENOUGH={online:3,active:1.5};
 function verdict(rows){
  for(const [basis,rate,hours,words] of [['online','perOnline','onlineHours','an hour, waiting included'],['active','perActive','activeHours','an hour on jobs']]){
   const fair=rows.filter(p=>p[rate]!==null&&p[hours]>=ENOUGH[basis]).sort((a,b)=>b[rate]-a[rate]);if(fair.length<2)continue;
   const [a,b]=fair;return{basis,best:a.name,text:a[rate]===b[rate]?a.name+' and '+b.name+' paid the same: '+money(a[rate])+' '+words+'.':a.name+' paid you the most: '+money(a[rate])+' '+words+', against '+money(b[rate])+' on '+b.name+'.'};
  }
  const paid=rows.filter(p=>p.rows);
  return{basis:null,best:null,text:paid.length<2?'Log pay from two of your apps to compare them.':'Not enough hours measured the same way yet. Log at least '+ENOUGH.online+' hours, waiting included, on two apps to see which pays more.'};
 }
 // What a delivery app's price tile says. No "≈": it is what the driver was paid, never a forecast.
 function tile(records,name,options={}){
  const p=compare(records,{...options,names:[name]})[0],hrs=h=>(Math.round(h*10)/10)+(h===1?' hour':' hours');
  if(p.perOnline!==null&&p.onlineHours>=1)return{value:money(p.perOnline)+'/hr',note:'your pay · '+hrs(p.onlineHours)+' out'};
  if(p.perActive!==null)return{value:money(p.perActive)+'/hr',note:'your pay · on jobs only, no waiting'};
  if(p.gross>0)return{value:money(p.gross),note:'logged · add hours to see $/hr'};
  return{value:'Log pay',note:'nothing logged yet'};
 }

 // ---------- typing in delivery work ----------
 function zoned(day,h,m,tz=TZ){const want=Date.parse(day+'T'+String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':00Z');let t=want;for(let i=0;i<2;i++){const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz||TZ,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).formatToParts(new Date(t)).map(x=>[x.type,x.value]));t+=want-Date.parse(p.year+'-'+p.month+'-'+p.day+'T'+String(+p.hour%24).padStart(2,'0')+':'+p.minute+':00Z');}return new Date(t).toISOString();}
 function entryRow(input,{now=Date.now(),tz=TZ}={}){
  const app=info(input.platform);if(!app)throw Error('Choose a delivery app.');
  const today=dayOf(now,tz),date=String(input.date||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(Date.parse(date+'T12:00:00Z')))throw Error('Choose the day.');if(date>today)throw Error('That day has not happened yet.');
  const pay=num(input.pay);if(!(pay>0)||pay>5000)throw Error('Enter what you were paid, tips included.');
  const h=num(input.hours)??0,m=num(input.minutes)??0;if(h<0||m<0||h+m/60>24)throw Error('Check the time. One entry covers up to 24 hours.');
  const hours=h*60+m>0?Math.round((h+m/60)*1e4)/1e4:null,jobs=num(input.jobs),miles=num(input.miles);
  if(jobs!==null&&(!Number.isInteger(jobs)||jobs<0||jobs>500))throw Error(app.jobs+' must be a whole number.');if(miles!==null&&(miles<0||miles>1500))throw Error('Check the miles.');
  const clock=/^(\d{2}):(\d{2})$/.exec(input.start||''),startedAt=clock?zoned(date,+clock[1],+clock[2],tz):null;if(startedAt&&Date.parse(startedAt)>now)throw Error('That start time has not happened yet.');
  return{id:'delivery-'+slug(app.name)+'-'+date.replace(/-/g,'')+'-'+now.toString(36),platform:app.name,date,startedAt,timePrecision:!!startedAt,earnings:r2(pay),payType:'gross',
   hours,hoursType:hours===null?'unknown':input.covers==='active'||input.covers==='online'?input.covers:app.basis,miles,trips:jobs,filename:'Typed in by the driver',source:'manual'};
 }
 const pieceOf=(entry,kind,amount,now)=>({id:entry.id+'-'+kind+(kind==='tip'?'-'+now.toString(36):''),platform:entry.platform,date:entry.date,startedAt:null,timePrecision:false,earnings:r2(amount),payType:'gross',hours:null,hoursType:'unknown',miles:null,trips:kind==='tip'?0:null,filename:kind==='tip'?'Late tip, typed in by the driver':'Removed by the driver',source:'manual'});
 function tipRow(entry,amount,now=Date.now()){const tip=num(amount);if(!(tip>0)||tip>1000)throw Error('Enter the tip that came in.');return pieceOf(entry,'tip',tip,now);}
 function voidRow(entry,now=Date.now()){return pieceOf(entry,'void',-(num(entry.earnings)||0),now);}
 // Pay for the same work can already be there. Say so once; the driver decides.
 function doubleCount(row,records){
  const rows=normalizeRecords(records).filter(r=>r.payType!=='payout'&&r.date===row.date&&num(r.earnings)>0),sum=l=>r2(l.reduce((s,r)=>s+num(r.earnings),0));
  const uber=row.platform==='Uber Eats'?rows.filter(r=>r.platform==='Uber'&&!r.timePrecision):[];
  if(uber.length)return'Uber\'s total for that day, '+money(sum(uber))+', is already saved. If you deliver and drive on the same Uber account, that total includes your Uber Eats pay, and saving this would count it twice.';
  const same=rows.filter(r=>r.platform===row.platform&&(r.earnings===row.earnings||!ENTRY.test(String(r.id))));
  return same.length?money(sum(same))+' from '+row.platform+' is already saved for that day. Save this only if it is different work.':null;
 }

 const api={RIDE,DELIVERY,info,isDelivery,canonical,deliveryFor,choice,setTracked,trackedNames,hidden,uberScreenApp,foldEntries,normalizeRecords,compare,verdict,tile,entryRow,tipRow,voidRow,doubleCount,dayOf};
 if(typeof window==='undefined'||typeof document==='undefined')return api;

 // ---------- screens ----------
 const CSS='.hb-apps-pick{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 10px}.hb-apps-pick button{min-height:44px;padding:8px 14px;border-radius:999px;border:1px solid rgba(67,158,232,.42);background:rgba(3,14,24,.96);color:#a9bfce;font:800 .78rem Arial,sans-serif}.hb-apps-pick button[aria-pressed="true"]{border-color:#20d4ff;background:rgba(5,71,105,.8);color:#e4f8ff}.hb-apps-pick button[aria-pressed="true"]:before{content:"\\2713  "}'+
  '.hb-apps-kind{margin:10px 0 0;font-size:.64rem;letter-spacing:.09em;text-transform:uppercase;color:#20d4ff;font-weight:800}.hb-apps-scroll{overflow-x:auto}#hbApps details>summary{display:flex;justify-content:space-between;align-items:center;min-height:44px;padding:10px 14px;border-radius:11px;border:1px solid rgba(67,158,232,.42);background:rgba(5,71,105,.35);list-style:none}#hbApps details>summary::-webkit-details-marker{display:none}#hbApps details>summary:after{content:"+";font-size:1.2rem;color:#20d4ff}#hbApps details[open]>summary:after{content:"−"}.hb-apps-table{width:100%;border-collapse:collapse;font-size:.74rem}.hb-apps-table th,.hb-apps-table td{text-align:right;padding:8px 5px;border-bottom:1px solid rgba(41,170,255,.2);white-space:nowrap}.hb-apps-table th{color:#a8bac7;font-weight:700;white-space:normal;vertical-align:bottom}.hb-apps-table th:first-child,.hb-apps-table td:first-child{text-align:left}.hb-apps-table td small{display:block;color:#a8bac7;font-size:.62rem}.hb-apps-best{border-left:3px solid #20d4ff;padding:4px 0 4px 10px;margin:12px 0;font-weight:750;font-size:.84rem;line-height:1.4}'+
  '.hb-apps-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin:10px 0}.hb-apps-form label{display:grid;gap:4px;font-size:.7rem;color:#a8bac7;align-content:end}.hb-apps-form .wide{grid-column:1/-1}.hb-apps-form input,.hb-apps-form select{width:100%;box-sizing:border-box;min-height:44px;border-radius:9px;border:1px solid rgba(91,145,178,.5);background:#061018;color:#fff;font:700 1rem Arial,sans-serif;padding:7px 9px}.hb-apps-entry{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;padding:8px 0;border-top:1px solid rgba(94,155,190,.2);font-size:.76rem}.hb-apps-entry span{flex:1 1 170px}.hb-apps-entry button{min-height:40px;background:none;border:0;color:#bceaff;text-decoration:underline;font-size:.72rem;padding:0 6px}.hb-apps-days{display:flex;gap:6px;margin:8px 0}.hb-apps-days button{min-height:40px;border:1px solid #2a6f96;border-radius:10px;background:#071c2c;color:#bceaff;font-weight:750;font-size:.72rem;padding:6px 12px}.hb-apps-days button[aria-pressed="true"]{background:#079cff;color:#fff;border-color:#079cff}#hbApps summary{min-height:44px;display:flex;align-items:center;font-weight:800;cursor:pointer}';
 function styles(){if(document.getElementById('hbAppsCss'))return;const s=document.createElement('style');s.id='hbAppsCss';s.textContent=CSS;document.head.append(s);}
 const zone=()=>{try{return typeof marketTimeZone==='string'&&marketTimeZone||TZ;}catch{return TZ;}};
 const records=()=>{try{if(typeof window.HomeBaseDriverRecords==='function')return window.HomeBaseDriverRecords();}catch{}return normalizeRecords(readJson(null,LEDGER,[]));};
 // The list of apps for this market, and which are on, come from the map screen's own setup.
 const offered=()=>{try{return availableApps.map(a=>a.name);}catch{return[...RIDE,...DELIVERY.map(d=>d.name)];}},active=()=>{try{return currentApps.map(a=>a.name);}catch{return[];}};
 // Turns an app on or off everywhere. The last one stays on.
 function toggle(name){const on=active(),next=!on.includes(name);if(!next&&on.length<2)return false;setTracked({[name]:next});document.dispatchEvent(new Event('homebase:apps-changed'));return true;}
 function pickerHtml(){const on=active(),chips=list=>'<div class="hb-apps-pick">'+list.map(n=>'<button type="button" data-hb-app="'+esc(n)+'" aria-pressed="'+on.includes(n)+'">'+esc(n)+'</button>').join('')+'</div>',all=offered(),del=all.filter(isDelivery),ride=all.filter(n=>!isDelivery(n));return'<p class="hb-apps-kind">Rides</p>'+chips(ride)+(del.length?'<p class="hb-apps-kind">Deliveries</p>'+chips(del):'');}
 function wirePicker(box,status,after){box.querySelectorAll('[data-hb-app]').forEach(b=>b.onclick=()=>{const name=b.dataset.hbApp;if(!toggle(name)){status.textContent='Keep at least one app on.';return;}after(name);});}

 let days=60;
 const rate=v=>v===null?'—':money(v);
 function tableHtml(rows){
  return'<div class="hb-apps-scroll"><table class="hb-apps-table"><thead><tr><th>App</th><th>Pay</th><th>$/hr with waiting</th><th>$/hr on jobs</th><th>$/mile</th><th>$/job</th></tr></thead><tbody>'+rows.map(p=>{const i=info(p.name),n=i?plural(p.jobs,i.unit,i.units):plural(p.jobs,'trip','trips');
   return'<tr><td>'+esc(p.name)+(p.assumed?' *':'')+'<small>'+(p.rows?(p.jobs?n:'jobs not logged'):'nothing logged')+'</small></td><td>'+(p.rows?money(p.gross):'—')+'</td><td>'+rate(p.perOnline)+'</td><td>'+rate(p.perActive)+'</td><td>'+rate(p.perMile)+'</td><td>'+rate(p.perJob)+'</td></tr>';}).join('')+'</tbody></table></div>';
 }
 function saveRows(rows){
  const kept=readJson(null,LEDGER,[]),map=new Map(kept.map(r=>[String(r?.id),r]));for(const r of rows)if(!map.has(r.id))map.set(r.id,r);
  try{localStorage.setItem(LEDGER,JSON.stringify([...map.values()]));}catch{throw Error('This phone\'s storage is full, so nothing was saved. Free some space and try again.');}
  // The same event every other card uses; a linked phone then saves the new rows to the account.
  document.dispatchEvent(new Event('homebase:device-data-changed'));try{if(typeof updateEarnings==='function')updateEarnings();}catch{}
 }
 function mount(rootEl){
  if(!rootEl||rootEl.querySelector('#hbApps'))return;styles();
  const box=document.createElement('section');box.id='hbApps';box.className='workspace-section';
  const by=rootEl.querySelector('#hbShots')||null,report=rootEl.querySelector('#hbWeeklyReport'),hero=rootEl.querySelector('.dashboard-hero');if(by)by.after(box);else if(report)report.before(box);else if(hero)hero.after(box);else rootEl.prepend(box);
  let message='',formOpen=false,draft={},warned='';
  const draw=()=>{
   const tz=zone(),names=active(),rows=compare(records(),{names,days,tz}),v=verdict(rows),mine=names.filter(isDelivery),today=dayOf(Date.now(),tz);
   const app=info(draft.platform)||info(mine[0]),entries=normalizeRecords(readJson(null,LEDGER,[])).filter(r=>ENTRY.test(String(r?.id||''))).sort((a,b)=>b.date.localeCompare(a.date)||String(b.id).localeCompare(String(a.id))).slice(0,8);
   const val=k=>esc(draft[k]??''),covers=draft.covers||app?.basis;
   box.innerHTML='<h3>COMPARE YOUR APPS</h3><p class="earnings-data-note">Pick the apps you drive for. Home Base shows only those on the map, here and when you log pay. Turning one off keeps everything you saved.</p>'+pickerHtml()+
    '<div class="hb-apps-days" role="group" aria-label="Period">'+[[30,'30 days'],[60,'60 days'],[365,'12 months']].map(([d,l])=>'<button type="button" data-days="'+d+'" aria-pressed="'+(d===days)+'">'+l+'</button>').join('')+'</div>'+
    tableHtml(rows)+'<p class="hb-apps-best">'+esc(v.text)+'</p>'+
    '<p class="earnings-data-note">This is your own saved pay, before gas and app fees. A dash means that number wasn\'t logged. "With waiting" is all the time you were available; "on jobs" is only the time on a trip or delivery, so compare apps within one column. Ride screenshots only show miles with a rider.'+(rows.some(p=>p.assumed)?' * Some hours didn\'t say what they cover, so they count the way that app usually logs time.':'')+'</p>'+
    '<p class="earnings-data-note" id="hbAppsStatus" role="status" aria-live="polite">'+esc(message)+'</p>'+
    (app?'<details'+(formOpen?' open':'')+'><summary>Log delivery work</summary><form class="hb-apps-form"><label>App<select name="platform">'+mine.map(n=>'<option'+(n===app.name?' selected':'')+'>'+esc(n)+'</option>').join('')+'</select></label><label>Day<input type="date" name="date" required max="'+today+'" value="'+(val('date')||today)+'"></label>'+
     '<label>Total paid, tips included ($)<input name="pay" inputmode="decimal" required value="'+val('pay')+'"></label><label>'+esc(app.jobs)+'<input name="jobs" inputmode="numeric" value="'+val('jobs')+'"></label>'+
     '<label>Hours<input name="hours" inputmode="decimal" value="'+val('hours')+'"></label><label>Minutes<input name="minutes" inputmode="numeric" value="'+val('minutes')+'"></label>'+
     '<label class="wide">That time covers<select name="covers"><option value="online"'+(covers==='online'?' selected':'')+'>All my time, waiting included</option><option value="active"'+(covers==='active'?' selected':'')+'>Only the time on jobs</option></select><small>'+esc(app.name+' usually: '+app.time.replace(/^./,c=>c.toLowerCase())+'.')+'</small></label>'+
     '<label>Miles driven<input name="miles" inputmode="decimal" value="'+val('miles')+'"></label><label>Start time (optional)<input type="time" name="start" value="'+val('start')+'"></label><button class="primary-action wide" type="submit">'+(warned?'Save anyway':'Save')+'</button></form></details>':'<p class="earnings-data-note">Turn on a delivery app above to log its pay.</p>')+
    (entries.length?'<p class="hb-apps-kind">Typed in</p>'+entries.map(r=>'<div class="hb-apps-entry"><span><b>'+esc(r.platform)+' '+money(r.earnings)+'</b> · '+esc(r.date)+(num(r.hours)?' · '+Math.round(r.hours*100)/100+' h':'')+(r.lateTips?' · late tips '+money(r.lateTips):'')+'</span><button type="button" data-tip="'+esc(r.id)+'">Add late tip</button><button type="button" data-void="'+esc(r.id)+'">Remove</button></div>').join(''):'');
   const status=box.querySelector('#hbAppsStatus');
   wirePicker(box,status,name=>{message=name+(active().includes(name)?' is on.':' is off. Its saved pay is kept.');warned='';draw();});
   box.querySelectorAll('[data-days]').forEach(b=>b.onclick=()=>{days=Number(b.dataset.days);draw();});
   const details=box.querySelector('details'),form=box.querySelector('form'),take=()=>{draft=Object.fromEntries(new FormData(form));};
   if(details)details.ontoggle=()=>{formOpen=details.open;};
   if(form){
    form.elements.platform.onchange=()=>{take();delete draft.covers;warned='';draw();};
    form.onsubmit=event=>{event.preventDefault();take();formOpen=true;
     try{const row=entryRow(Object.fromEntries(Object.entries(draft).map(([k,x])=>[k,['pay','miles','hours','minutes','jobs'].includes(k)?String(x).replace(/[$,\s]/g,''):x])),{tz}),key=JSON.stringify(draft),risk=doubleCount(row,records());
      if(risk&&warned!==key){warned=key;message=risk;draw();return;}
      saveRows([row]);warned='';draft={platform:row.platform,date:row.date};message='Saved: '+row.platform+' '+money(row.earnings)+(row.hours?', '+Math.round(row.hours*100)/100+' hours':'')+'.';draw();
     }catch(error){message=error.message;warned='';draw();}};
   }
   const find=id=>normalizeRecords(readJson(null,LEDGER,[])).find(r=>r.id===id);
   box.querySelectorAll('[data-tip]').forEach(b=>b.onclick=()=>{const entry=find(b.dataset.tip),typed=entry&&prompt('Late tip for '+entry.platform+' on '+entry.date+' ($)');if(!typed)return;try{saveRows([tipRow(entry,typed.replace(/[$,\s]/g,''))]);message='Tip added.';}catch(error){message=error.message;}draw();});
   box.querySelectorAll('[data-void]').forEach(b=>b.onclick=()=>{const entry=find(b.dataset.void);if(!entry||!confirm('Remove '+entry.platform+' '+money(entry.earnings)+' on '+entry.date+' from your earnings?'))return;try{saveRows([voidRow(entry)]);message='Removed.';}catch(error){message=error.message;}draw();});
  };
  draw();
 }
 // Lists on the open screen follow a new choice at once. A menu only gains apps, so a pick is never lost.
 function refreshLists(){const names=active();if(!names.length)return;document.querySelectorAll('[data-hb-apps]').forEach(el=>{if(el.tagName!=='SELECT'){el.textContent=names.join(el.dataset.hbApps);return;}const have=[...el.options].map(o=>o.textContent),after=[...el.options].find(o=>!offered().includes(o.textContent))||null;for(const n of names)if(!have.includes(n)){const o=document.createElement('option');o.textContent=n;el.insertBefore(o,after);}});}
 function mountProfile(rootEl){
  if(!rootEl||rootEl.querySelector('#hbMyApps')||!rootEl.querySelector('#profileSave'))return;styles();
  const box=document.createElement('section');box.id='hbMyApps';box.className='workspace-section';const first=rootEl.querySelector('.workspace-section');if(first)first.before(box);else rootEl.append(box);
  const draw=(text='')=>{box.innerHTML='<div class="section-head"><h3>MY APPS</h3></div><p class="workspace-note">Choose the apps you drive for. Home Base compares and tracks only those.</p>'+pickerHtml()+'<p class="workspace-note" role="status">'+esc(text)+'</p>';wirePicker(box,box.querySelector('[role=status]'),name=>draw(name+(active().includes(name)?' is on.':' is off. Its saved pay is kept.')));};draw();
 }
 const hook=()=>{const content=()=>document.getElementById('workspaceContent');
  if(typeof renderEarningsPanel==='function'){const base=renderEarningsPanel;renderEarningsPanel=function(...args){const out=base.apply(this,args);try{const el=content();if(el?.querySelector('#earningsCsv'))mount(el);}catch{}return out;};}
  if(typeof renderProfile==='function'){const base=renderProfile;renderProfile=function(...args){const out=base.apply(this,args);try{mountProfile(content());}catch{}return out;};}};
 // After every other card has set itself up, so this one lands right under the screenshots card.
 window.addEventListener('load',()=>setTimeout(()=>{hook();document.addEventListener('homebase:apps-changed',refreshLists);},0),{once:true});
 return Object.assign(api,{mount,mountProfile,toggle,pickerHtml,wirePicker});
});
