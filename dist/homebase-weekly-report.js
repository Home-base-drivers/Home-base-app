(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HomeBaseWeeklyReport=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 // Weekly driver report. Built on the phone from the driver's own saved data
 // (earnings, reviewed screenshot trips, shifts with odometer miles, car costs),
 // which already sync to the driver's account when signed in. No AI call and no
 // server work: the report costs nothing to build and every driver gets one.
 const VERSION='weekly-1';
 const TZ='America/New_York';
 const DAY_NAMES=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
 const num=v=>{if(v===null||v===undefined||v==='')return null;const n=Number(v);return Number.isFinite(n)?n:null;};
 const r2=n=>Math.round(n*100)/100;
 const isDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(String(s||''));
 function addDays(ymd,days){const d=new Date(ymd+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
 function parts(at,tz){
  const d=at instanceof Date?at:new Date(at);if(!Number.isFinite(d.getTime()))return null;
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(d).map(x=>[x.type,x.value]));
  return{day:p.year+'-'+p.month+'-'+p.day,hour:Number(p.hour)%24};
 }
 function localDay(at,tz=TZ){return parts(at,tz)?.day||null;}
 // Monday of the week that holds this day.
 function weekStartOf(ymd){const dow=(new Date(ymd+'T12:00:00Z').getUTCDay()+6)%7;return addDays(ymd,-dow);}
 // The last full Monday–Sunday week before "now" in the driver's time zone.
 function lastFullWeek(now=Date.now(),tz=TZ){return addDays(weekStartOf(localDay(now,tz)),-7);}
 function dayOf(r,tz){return r?.timePrecision&&r.startedAt?localDay(r.startedAt,tz):(isDate(r?.date)?r.date:(r?.startedAt?localDay(r.startedAt,tz):null));}
 const isShift=r=>String(r?.id||'').startsWith('shift:');
 const platformName=p=>{const s=String(p||'').trim();return s?s.charAt(0).toUpperCase()+s.slice(1):'Other';};

 // Only matching timestamps prove a duplicate: two rows for the same app, at the
 // same exact time, for the same amount count once. Anything else stays.
 function dedupe(rows){
  const seen=new Set(),out=[];let removed=0;
  for(const r of rows){
   const key=r.timePrecision&&r.startedAt?[platformName(r.platform).toLowerCase(),new Date(r.startedAt).getTime(),r2(num(r.earnings)||0)].join('|'):'id:'+String(r.id??JSON.stringify(r));
   if(seen.has(key)){removed++;continue;}seen.add(key);out.push(r);
  }
  return{rows:out,removed};
 }

 function summarizeWeek({records=[],shifts=[],carExpenses=[],weekStart,tz=TZ}={}){
  if(!isDate(weekStart))throw TypeError('Choose the week to report on.');
  const end=addDays(weekStart,6),inWeek=d=>d&&d>=weekStart&&d<=end;
  const days=DAY_NAMES.map((name,i)=>({name,date:addDays(weekStart,i),gross:0,trips:0,onlineHours:0,activeHours:0,odometerMiles:null,paidMiles:0,costs:0}));
  const byDate=new Map(days.map(d=>[d.date,d]));
  const notes=[];
  // Itemized pay (screenshots, CSV, trip rows) wins over a typed shift total for
  // the same app and day, so the week is never counted twice.
  const all=(records||[]).filter(r=>r&&r.payType!=='payout'&&inWeek(dayOf(r,tz)));
  const itemized=dedupe(all.filter(r=>!isShift(r)));
  if(itemized.removed)notes.push(itemized.removed+' duplicate '+(itemized.removed===1?'row was':'rows were')+' counted once (same app, same time, same amount).');
  const itemizedKeys=new Set(itemized.rows.map(r=>dayOf(r,tz)+'|'+platformName(r.platform).toLowerCase()));
  const shiftRows=all.filter(isShift);
  const platforms=new Map(),hours=new Map();let surgeTrips=0,surgeTotal=0;
  const plat=name=>{if(!platforms.has(name))platforms.set(name,{platform:name,gross:0,trips:0,activeHours:0,onlineHours:0,paidMiles:0});return platforms.get(name);};
  for(const r of itemized.rows){
   const d=byDate.get(dayOf(r,tz)),p=plat(platformName(r.platform)),pay=num(r.earnings)||0,h=num(r.hours),m=num(r.miles),t=num(r.trips)??0;
   d.gross+=pay;d.trips+=t;p.gross+=pay;p.trips+=t;
   if(h!==null){if(r.hoursType==='online'){d.onlineHours+=h;p.onlineHours+=h;}else if(r.hoursType==='active'){d.activeHours+=h;p.activeHours+=h;}}
   if(m!==null&&m>=0){d.paidMiles+=m;p.paidMiles+=m;}
   if(num(r.surge)>0){surgeTrips++;surgeTotal+=num(r.surge);}
   if(r.timePrecision&&r.startedAt){const hr=parts(r.startedAt,tz)?.hour;if(hr!==undefined){const slot=hours.get(hr)||{hour:hr,gross:0,trips:0};slot.gross+=pay;slot.trips+=Math.max(1,t);hours.set(hr,slot);}}
  }
  let shiftTotalsSkipped=0;
  for(const r of shiftRows){
   const day=dayOf(r,tz),d=byDate.get(day),p=plat(platformName(r.platform)),h=num(r.hours),m=num(r.miles);
   if(itemizedKeys.has(day+'|'+platformName(r.platform).toLowerCase())){if((num(r.earnings)||0)>0)shiftTotalsSkipped++;}
   else{const pay=num(r.earnings)||0;d.gross+=pay;p.gross+=pay;d.trips+=num(r.trips)||0;p.trips+=num(r.trips)||0;}
   if(h!==null){d.onlineHours+=h;p.onlineHours+=h;}
   if(m!==null&&m>=0)d.odometerMiles=(d.odometerMiles||0)+m;
   d.costs+=num(r.costs)||0;
  }
  if(shiftTotalsSkipped)notes.push(shiftTotalsSkipped+' typed shift '+(shiftTotalsSkipped===1?'total was':'totals were')+' left out of pay because trip-by-trip pay for the same app and day is already counted. Shift hours and odometer miles still count.');
  // Odometer miles from shifts, else exact shift rows from the raw list (in case records were built without them).
  if(!shiftRows.length)for(const s of shifts||[]){const day=s?.startedAt?localDay(s.startedAt,tz):(isDate(s?.date)?s.date:null),d=byDate.get(day),m=num(s?.miles);if(d&&m!==null&&m>=0)d.odometerMiles=(d.odometerMiles||0)+m;}
  let carCosts=0;const costTypes={};
  for(const x of carExpenses||[]){if(!inWeek(String(x?.date||'').slice(0,10)))continue;const a=num(x.amount);if(a===null||a<=0)continue;carCosts+=a;costTypes[x.type||'Other car']=(costTypes[x.type||'Other car']||0)+a;const d=byDate.get(String(x.date).slice(0,10));if(d)d.costs+=a;}
  const sum=k=>days.reduce((n,d)=>n+(d[k]||0),0);
  const gross=sum('gross'),trips=sum('trips'),onlineHours=sum('onlineHours'),activeHours=sum('activeHours'),paidMiles=sum('paidMiles'),costs=sum('costs');
  // Dead miles only for days with both an odometer total and trip miles.
  const mileDays=days.filter(d=>d.odometerMiles!==null&&d.odometerMiles>0);
  const odometerMiles=mileDays.reduce((n,d)=>n+d.odometerMiles,0);
  const coveredDays=mileDays.filter(d=>d.paidMiles>0&&d.odometerMiles>=d.paidMiles);
  const deadMiles=coveredDays.length?coveredDays.reduce((n,d)=>n+(d.odometerMiles-d.paidMiles),0):null;
  const coveredOdometer=coveredDays.reduce((n,d)=>n+d.odometerMiles,0);
  const deadShare=deadMiles!==null&&coveredOdometer>0?deadMiles/coveredOdometer:null;
  const totalMiles=odometerMiles>0?odometerMiles+days.filter(d=>!(d.odometerMiles>0)).reduce((n,d)=>n+d.paidMiles,0):(paidMiles||null);
  const hoursBasis=onlineHours>0?'online':(activeHours>0?'active':null);
  const hoursForRate=onlineHours>0?onlineHours:activeHours;
  const net=gross-costs;
  const report={
   version:VERSION,weekStart,weekEnd:end,timezone:tz,
   totals:{gross:r2(gross),costs:r2(costs),carCosts:r2(carCosts),net:r2(net),trips,onlineHours:r2(onlineHours),activeHours:r2(activeHours),hoursBasis,
    perHour:hoursForRate>0?r2(gross/hoursForRate):null,netPerHour:hoursForRate>0&&costs>0?r2(net/hoursForRate):null,
    paidMiles:r2(paidMiles),odometerMiles:odometerMiles>0?r2(odometerMiles):null,totalMiles:totalMiles===null?null:r2(totalMiles),
    deadMiles:deadMiles===null?null:r2(deadMiles),deadShare:deadShare===null?null:Math.round(deadShare*1000)/1000,
    perMile:totalMiles>0?r2(gross/totalMiles):null,netPerMile:totalMiles>0&&costs>0?r2(net/totalMiles):null,
    perTrip:trips>0?r2(gross/trips):null,surgeTrips,surgeTotal:r2(surgeTotal)},
   days:days.map(d=>({...d,gross:r2(d.gross),onlineHours:r2(d.onlineHours),activeHours:r2(d.activeHours),paidMiles:r2(d.paidMiles),costs:r2(d.costs),odometerMiles:d.odometerMiles===null?null:r2(d.odometerMiles),perHour:(d.onlineHours||d.activeHours)>0?r2(d.gross/(d.onlineHours||d.activeHours)):null})),
   platforms:[...platforms.values()].filter(p=>p.gross>0||p.trips>0||p.onlineHours>0).map(p=>({...p,gross:r2(p.gross),activeHours:r2(p.activeHours),onlineHours:r2(p.onlineHours),paidMiles:r2(p.paidMiles),perHour:(p.onlineHours||p.activeHours)>0?r2(p.gross/(p.onlineHours||p.activeHours)):null,perMile:p.paidMiles>0?r2(p.gross/p.paidMiles):null,share:gross>0?Math.round(p.gross/gross*1000)/1000:null})).sort((a,b)=>b.gross-a.gross),
   bestHours:[...hours.values()].filter(h=>h.gross>0).sort((a,b)=>b.gross-a.gross).slice(0,3).map(h=>({...h,gross:r2(h.gross)})),
   costTypes:Object.fromEntries(Object.entries(costTypes).map(([k,v])=>[k,r2(v)])),
   coverage:{daysWithPay:days.filter(d=>d.gross>0).length,daysWithOdometer:mileDays.length,daysWithDeadMiles:coveredDays.length,hasCosts:costs>0},
   notes
  };
  return report;
 }

 function pctChange(a,b){return a!==null&&b!==null&&b>0?Math.round((a-b)/b*1000)/10:null;}
 function compare(current,previous){
  if(!previous||!(previous.totals.gross>0))return null;
  return{gross:pctChange(current.totals.gross,previous.totals.gross),perHour:pctChange(current.totals.perHour,previous.totals.perHour),perMile:pctChange(current.totals.perMile,previous.totals.perMile),trips:pctChange(current.totals.trips,previous.totals.trips),previousGross:previous.totals.gross};
 }
 const money=n=>n===null||n===undefined?'—':(n<0?'-$':'$')+Math.abs(n).toFixed(2);
 const hourLabel=h=>{const s=h%12||12;return s+(h<12?' AM':' PM');};
 // Plain rules, not AI: each suggestion cites the number that triggered it.
 function suggestions(report,change){
  const t=report.totals,out=[];
  if(!(t.gross>0)){out.push({kind:'data',text:'No pay was saved for this week. Read your earnings screenshots or import your earnings so next week\'s report has numbers.'});return out;}
  if(t.deadShare!==null&&t.deadShare>=.4)out.push({kind:'miles',text:Math.round(t.deadShare*100)+'% of your miles had no rider or delivery ('+t.deadMiles+' of the miles on days you logged the odometer). Wait in busy areas instead of driving around, and use destination filters on the way home.'});
  else if(t.deadShare!==null&&t.deadShare<=.25)out.push({kind:'miles',text:'Only '+Math.round(t.deadShare*100)+'% of your miles were empty. Keep positioning the same way.'});
  if(report.bestHours.length){const b=report.bestHours[0],avg=t.trips>0?t.gross/t.trips:0;out.push({kind:'timing',text:'Your best hour was '+hourLabel(b.hour)+' ('+money(b.gross)+' over '+b.trips+(b.trips===1?' trip':' trips')+')'+(avg&&b.gross/Math.max(1,b.trips)>avg*1.3?', well above your '+money(avg)+' average per trip':'')+'. Plan to be online then next week.'});}
  if(report.platforms.length>1){let rated=report.platforms.filter(p=>p.perHour!==null).sort((a,b)=>b.perHour-a.perHour);
   // Delivery apps are only ranked against hours of the same kind: waiting included, or time on jobs.
   if(rated.some(p=>!['Uber','Lyft','Empower'].includes(p.platform))){const online=rated.filter(p=>p.onlineHours>0);rated=online.length>1?online:rated.filter(p=>!(p.onlineHours>0));}
   if(rated.length>1&&rated[0].perHour>rated[rated.length-1].perHour*1.15)out.push({kind:'apps',text:rated[0].platform+' paid '+money(rated[0].perHour)+'/hr against '+money(rated[rated.length-1].perHour)+'/hr on '+rated[rated.length-1].platform+'. Lean on '+rated[0].platform+' at the times you drove both.'});}
  if(t.perMile!==null&&t.perMile<1)out.push({kind:'pay',text:'You earned '+money(t.perMile)+' per mile. Under $1.00 a mile, car costs eat most of the pay; skip long pickups for short trips.'});
  if(change&&change.perHour!==null&&change.perHour<=-15)out.push({kind:'trend',text:'Pay per hour fell '+Math.abs(change.perHour)+'% from last week. Compare your hours: the drop is usually time online in slow blocks.'});
  if(change&&change.perHour!==null&&change.perHour>=15)out.push({kind:'trend',text:'Pay per hour rose '+change.perHour+'% from last week. Repeat this week\'s schedule.'});
  if(!report.coverage.daysWithOdometer)out.push({kind:'data',text:'Log your starting and ending odometer on each shift to see empty miles and true pay per mile.'});
  if(!report.coverage.hasCosts)out.push({kind:'data',text:'Import your gas and car costs (Rocket Money or bank CSV) to see what you actually keep.'});
  return out.slice(0,6);
 }

 function build(input={}){
  const tz=input.tz||TZ,weekStart=input.weekStart||lastFullWeek(input.now,tz);
  const current=summarizeWeek({...input,tz,weekStart}),previous=summarizeWeek({...input,tz,weekStart:addDays(weekStart,-7)});
  const change=compare(current,previous);
  return{...current,change,suggestions:suggestions(current,change)};
 }

 // ---------- Rendering (Homebase brand: blue #079cff, cyan #20d4ff, navy #051424) ----------
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const fmtDate=ymd=>new Date(ymd+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric'});
 function rangeLabel(r){return fmtDate(r.weekStart)+' – '+fmtDate(r.weekEnd)+', '+r.weekEnd.slice(0,4);}
 function chart(report){
  const max=Math.max(1,...report.days.map(d=>d.gross)),w=300,h=120,bw=30,gap=(w-7*bw)/8;
  const bars=report.days.map((d,i)=>{const x=gap+i*(bw+gap),bh=Math.round(d.gross/max*(h-34)),y=h-18-bh;return'<rect x="'+x.toFixed(1)+'" y="'+y+'" width="'+bw+'" height="'+Math.max(bh,d.gross>0?2:0)+'" rx="4" fill="#079cff"/><text x="'+(x+bw/2).toFixed(1)+'" y="'+(h-5)+'" text-anchor="middle" font-size="10" fill="#a8bac7">'+d.name+'</text>'+(d.gross>0?'<text x="'+(x+bw/2).toFixed(1)+'" y="'+(y-4)+'" text-anchor="middle" font-size="9" fill="#dce7ee">$'+Math.round(d.gross)+'</text>':'');}).join('');
  return'<svg class="hb-wr-chart" viewBox="0 0 '+w+' '+h+'" role="img" aria-label="Pay by day">'+'<line x1="0" y1="'+(h-18)+'" x2="'+w+'" y2="'+(h-18)+'" stroke="rgba(41,170,255,.46)"/>'+bars+'</svg>';
 }
 function kpi(label,value,sub){return'<div class="hb-wr-kpi"><span>'+esc(label)+'</span><b>'+esc(value)+'</b>'+(sub?'<small>'+esc(sub)+'</small>':'')+'</div>';}
 const arrow=v=>v===null||v===undefined?'':(v>=0?'▲ ':'▼ ')+Math.abs(v)+'% vs last week';
 function html(report,{logo='homebase-logo.png',controls=true}={}){
  const t=report.totals,c=report.change||{};
  const head='<div class="hb-wr-head"><img src="'+esc(logo)+'" alt="" width="34" height="34"><div><strong>Homebase weekly report</strong><small>'+esc(rangeLabel(report))+' · Drive. Earn. Connect.</small></div></div>';
  const nav=controls?'<div class="hb-wr-nav"><button type="button" data-wr="prev" aria-label="Earlier week">‹ Earlier</button><button type="button" data-wr="this">This week so far</button><button type="button" data-wr="next" aria-label="Later week">Later ›</button><button type="button" data-wr="pdf">Save as PDF</button></div>':'';
  const kpis='<div class="hb-wr-kpis">'+kpi('Gross pay',money(t.gross),arrow(c.gross))+kpi('You kept',t.costs>0?money(t.net):'—',t.costs>0?money(t.costs)+' costs':'Add car costs')+kpi('Per hour',t.perHour===null?'—':money(t.perHour),t.hoursBasis?(t.hoursBasis==='online'?'online hours':'time on trips')+(c.perHour!=null?' · '+arrow(c.perHour):''):'Log shift hours')+kpi('Per mile',t.perMile===null?'—':money(t.perMile),t.odometerMiles?'all miles driven':(t.paidMiles?'trip miles only':'No miles yet'))+kpi('Empty miles',t.deadShare===null?'—':Math.round(t.deadShare*100)+'%',t.deadMiles===null?'Needs odometer + trip miles':t.deadMiles+' mi without a trip')+kpi('Trips',String(t.trips),t.perTrip===null?'':money(t.perTrip)+' per trip')+'</div>';
  const plat=report.platforms.length?'<table class="hb-wr-table"><thead><tr><th>App</th><th>Pay</th><th>Trips</th><th>$/hr</th><th>$/mile</th><th>Share</th></tr></thead><tbody>'+report.platforms.map(p=>'<tr><td>'+esc(p.platform)+'</td><td>'+money(p.gross)+'</td><td>'+p.trips+'</td><td>'+(p.perHour===null?'—':money(p.perHour))+'</td><td>'+(p.perMile===null?'—':money(p.perMile))+'</td><td>'+(p.share===null?'—':Math.round(p.share*100)+'%')+'</td></tr>').join('')+'</tbody></table><p class="hb-wr-note">$/hr uses online hours when you logged them, otherwise time on trips and deliveries. $/mile per app uses trip miles only; empty miles are in the week total above.</p>':'';
  const best=report.bestHours.length?'<p class="hb-wr-note"><b>Best hours:</b> '+report.bestHours.map(h=>esc(hourLabel(h.hour))+' '+money(h.gross)).join(' · ')+'</p>':'';
  const sug=report.suggestions.length?'<h4>Suggestions for next week</h4><ol class="hb-wr-sug">'+report.suggestions.map(s=>'<li>'+esc(s.text)+'</li>').join('')+'</ol>':'';
  const notes=report.notes.length?'<p class="hb-wr-note">'+report.notes.map(esc).join(' ')+'</p>':'';
  const src='<p class="hb-wr-note">Built on this phone from your saved earnings, reviewed screenshot trips, shifts and car costs. Nothing is estimated: a dash means that number wasn\'t recorded this week.</p>';
  return head+nav+kpis+'<h4>Pay by day</h4>'+chart(report)+(plat?'<h4>By app</h4>'+plat:'')+best+sug+notes+src;
 }
 const CSS='#hbWeeklyReport{border:1px solid rgba(41,170,255,.46);background:linear-gradient(160deg,#051424,#01070d);border-radius:16px;padding:14px;margin:10px 0;color:#fff}#hbWeeklyReport h4{margin:14px 0 6px;font-size:.72rem;letter-spacing:.09em;text-transform:uppercase;color:#20d4ff}.hb-wr-head{display:flex;gap:10px;align-items:center}.hb-wr-head img{border-radius:8px}.hb-wr-head strong{display:block;font-size:1rem}.hb-wr-head small{color:#a8bac7;font-size:.72rem}.hb-wr-nav{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}.hb-wr-nav button{min-height:40px;border:1px solid #2a6f96;border-radius:10px;background:#071c2c;color:#bceaff;font-weight:750;font-size:.72rem;padding:6px 10px}.hb-wr-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:7px}.hb-wr-kpi{border:1px solid rgba(41,170,255,.3);border-radius:11px;padding:8px;background:rgba(7,156,255,.06)}.hb-wr-kpi span{display:block;font-size:.6rem;color:#a8bac7;letter-spacing:.06em;text-transform:uppercase}.hb-wr-kpi b{display:block;font-size:1.05rem;margin:3px 0}.hb-wr-kpi small{display:block;font-size:.6rem;color:#dce7ee}.hb-wr-chart{width:100%;height:auto;display:block}.hb-wr-table{width:100%;border-collapse:collapse;font-size:.72rem}.hb-wr-table th,.hb-wr-table td{text-align:right;padding:6px 4px;border-bottom:1px solid rgba(41,170,255,.2)}.hb-wr-table th:first-child,.hb-wr-table td:first-child{text-align:left}.hb-wr-table th{color:#a8bac7;font-weight:700}.hb-wr-note{color:#a8bac7;font-size:.68rem;line-height:1.45;margin:6px 0}.hb-wr-sug{margin:0;padding-left:18px;font-size:.78rem;line-height:1.45}.hb-wr-sug li{margin:4px 0}';
 function printable(report,{logo='homebase-logo.png'}={}){
  return'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Homebase weekly report '+esc(report.weekStart)+'</title><style>body{margin:0;background:#01070d;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}main{max-width:720px;margin:0 auto;padding:16px}'+CSS+'</style></head><body><main><section id="hbWeeklyReport">'+html(report,{logo,controls:false})+'</section></main></body></html>';
 }

 // ---------- App wiring: a card on the Earnings screen, rebuilt from saved data ----------
 function mount(rootEl,{read,timezone=TZ}={}){
  if(!rootEl||typeof document==='undefined')return null;
  rootEl.querySelector('#hbWeeklyReport')?.remove();
  if(!document.getElementById('hbWeeklyReportCss')){const s=document.createElement('style');s.id='hbWeeklyReportCss';s.textContent=CSS;document.head.append(s);}
  const get=read||((k,d)=>{try{return JSON.parse(localStorage.getItem(k)||'null')??d;}catch{return d;}});
  const box=document.createElement('section');box.id='hbWeeklyReport';box.className='workspace-section';
  let weekStart=null;try{weekStart=sessionStorage.getItem('hbWeeklyReportWeek');}catch{}
  const records=()=>{try{if(typeof window!=='undefined'&&typeof window.HomeBaseDriverRecords==='function')return window.HomeBaseDriverRecords();}catch{}return get('homeBaseLedger',[]);};
  const draw=()=>{
   const report=build({records:records(),shifts:get('homeBaseShifts',[]),carExpenses:get('homeBaseCarExpenses',[]),tz:timezone,weekStart:isDate(weekStart)?weekStart:undefined});
   weekStart=report.weekStart;box.innerHTML=html(report);box._report=report;
   const thisWeek=weekStartOf(localDay(Date.now(),timezone));
   const next=box.querySelector('[data-wr="next"]');if(next)next.disabled=report.weekStart>=thisWeek;
   box.querySelectorAll('[data-wr]').forEach(b=>b.onclick=()=>{const a=b.dataset.wr;
    if(a==='pdf'){const w=window.open('','_blank');if(!w)return;const logo=new URL('homebase-logo.png',location.href).href;w.document.write(printable(report,{logo}));w.document.close();setTimeout(()=>{try{w.focus();w.print();}catch{}},400);return;}
    weekStart=a==='prev'?addDays(report.weekStart,-7):a==='next'?addDays(report.weekStart,7):thisWeek;
    try{sessionStorage.setItem('hbWeeklyReportWeek',weekStart);}catch{}draw();});
  };
  draw();
  const anchor=rootEl.querySelector('.dashboard-hero');if(anchor)anchor.after(box);else rootEl.prepend(box);
  return box;
 }
 if(typeof window!=='undefined'&&typeof document!=='undefined'){
  const hook=()=>{if(typeof renderEarningsPanel!=='function')return false;const base=renderEarningsPanel;renderEarningsPanel=function(...args){base(...args);try{const rootEl=document.getElementById('workspaceContent');if(rootEl?.querySelector('#earningsCsv'))mount(rootEl,{timezone:typeof marketTimeZone==='string'?marketTimeZone:TZ});}catch{}};return true;};
  if(!hook())window.addEventListener('DOMContentLoaded',hook,{once:true});
 }
 return{VERSION,TZ,addDays,localDay,weekStartOf,lastFullWeek,dedupe,summarizeWeek,compare,suggestions,build,html,printable,mount,CSS};
});
