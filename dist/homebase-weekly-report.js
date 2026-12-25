(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HomeBaseWeeklyReport=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 // Weekly driver report. Built on the phone from the driver's own saved data
 // (earnings, reviewed screenshot trips, shifts with odometer miles, car costs),
 // which already sync to the driver's account when signed in. No AI call and no
 // server work: the report costs nothing to build and every driver gets one.
 const VERSION='weekly-2';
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

 // Surge readings the driver saved from their own Uber map and Empower alert
 // screenshots. The same app, minute and place is one reading (only matching
 // timestamps prove a duplicate).
 function summarizeSurges(rows,{inWeek,tz}){
  const seen=new Set(),list=[];
  for(const r of rows||[]){
   const at=Date.parse(r?.captured_at||r?.capturedAt||''),usd=num(r?.shown_usd??r?.usd),area=String(r?.area||'').trim(),platform=String(r?.platform||'').toLowerCase();
   if(!Number.isFinite(at)||!(usd>0)||!area||!['uber','empower'].includes(platform))continue;
   const p=parts(at,tz);if(!p||!inWeek(p.day))continue;
   const key=platform+'|'+Math.floor(at/60000)+'|'+area.toLowerCase();if(seen.has(key))continue;seen.add(key);
   const dow=(new Date(p.day+'T12:00:00Z').getUTCDay()+6)%7;
   list.push({platform,at,area,usd,day:p.day,dow,hour:p.hour});
  }
  const zones=new Map(),slots=new Map();
  for(const x of list){
   const z=zones.get(x.platform+'|'+x.area.toLowerCase())||{area:x.area,platform:x.platform,count:0,max:0,total:0};z.count++;z.total+=x.usd;z.max=Math.max(z.max,x.usd);zones.set(x.platform+'|'+x.area.toLowerCase(),z);
   const sk=x.dow+'|'+x.hour,s=slots.get(sk)||{dow:x.dow,day:DAY_NAMES[x.dow],hour:x.hour,count:0,max:0,area:x.area,platform:x.platform};s.count++;if(x.usd>s.max){s.max=x.usd;s.area=x.area;s.platform=x.platform;}slots.set(sk,s);
  }
  const byApp={uber:list.filter(x=>x.platform==='uber').length,empower:list.filter(x=>x.platform==='empower').length};
  return{count:list.length,byApp,
   topZones:[...zones.values()].sort((a,b)=>b.max-a.max||b.count-a.count).slice(0,5).map(z=>({...z,max:r2(z.max),average:r2(z.total/z.count),total:undefined})),
   bestSlots:[...slots.values()].sort((a,b)=>b.max-a.max||b.count-a.count).slice(0,3).map(s=>({...s,max:r2(s.max)}))};
 }
 function summarizeWeek({records=[],shifts=[],carExpenses=[],fuelFills=[],surges=[],weekStart,tz=TZ}={}){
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
  const addCost=(date,type,a)=>{carCosts+=a;costTypes[type]=(costTypes[type]||0)+a;const d=byDate.get(date);if(d)d.costs+=a;};
  // Fuel log fills (the driver's own pump receipts) are the gas cost for the week.
  // Personal fills stay out. When the week has fuel log fills, gas rows from an
  // imported bank CSV are left out so the same fill-up is never counted twice.
  const weekFills=(fuelFills||[]).filter(f=>f&&inWeek(String(f.date||'').slice(0,10))&&num(f.totalCost)>0);
  let personalFuel=0;
  for(const f of weekFills){if(f.personal){personalFuel+=num(f.totalCost);continue;}addCost(String(f.date).slice(0,10),'Gas',num(f.totalCost));}
  let csvGasSkipped=0;
  for(const x of carExpenses||[]){const date=String(x?.date||'').slice(0,10);if(!inWeek(date))continue;const a=num(x.amount);if(a===null||a<=0)continue;
   if(weekFills.length&&/^gas/i.test(String(x.type||''))){csvGasSkipped++;continue;}addCost(date,x.type||'Other car',a);}
  if(csvGasSkipped)notes.push('Gas comes from your fuel log this week, so '+csvGasSkipped+' gas '+(csvGasSkipped===1?'row':'rows')+' from your bank import '+(csvGasSkipped===1?'was':'were')+' left out.');
  if(personalFuel>0)notes.push('$'+personalFuel.toFixed(2)+' of fill-ups marked personal are not counted as driving costs.');
  const surgeSummary=summarizeSurges(surges,{inWeek,tz});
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
   surges:surgeSummary,
   costTypes:Object.fromEntries(Object.entries(costTypes).map(([k,v])=>[k,r2(v)])),
   coverage:{daysWithPay:days.filter(d=>d.gross>0).length,daysWithOdometer:mileDays.length,daysWithDeadMiles:coveredDays.length,hasCosts:costs>0,fuelFills:weekFills.length,surgeReadings:surgeSummary.count},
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
  if(t.deadShare!==null&&t.deadShare>=.4)out.push({kind:'miles',text:Math.round(t.deadShare*100)+'% of your miles had no rider ('+t.deadMiles+' of the miles on days you logged the odometer). Wait in busy areas instead of driving around, and use destination filters on the way home.'});
  else if(t.deadShare!==null&&t.deadShare<=.25)out.push({kind:'miles',text:'Only '+Math.round(t.deadShare*100)+'% of your miles were empty. Keep positioning the same way.'});
  if(report.bestHours.length){const b=report.bestHours[0],avg=t.trips>0?t.gross/t.trips:0;out.push({kind:'timing',text:'Your best hour was '+hourLabel(b.hour)+' ('+money(b.gross)+' over '+b.trips+(b.trips===1?' trip':' trips')+')'+(avg&&b.gross/Math.max(1,b.trips)>avg*1.3?', well above your '+money(avg)+' average per trip':'')+'. Plan to be online then next week.'});}
  if(report.platforms.length>1){const rated=report.platforms.filter(p=>p.perHour!==null).sort((a,b)=>b.perHour-a.perHour);if(rated.length>1&&rated[0].perHour>rated[rated.length-1].perHour*1.15)out.push({kind:'apps',text:rated[0].platform+' paid '+money(rated[0].perHour)+'/hr against '+money(rated[rated.length-1].perHour)+'/hr on '+rated[rated.length-1].platform+'. Lean on '+rated[0].platform+' at the times you drove both.'});}
  const sg=report.surges;
  if(sg&&sg.bestSlots.length){const b=sg.bestSlots[0];out.push({kind:'surge',text:'Your biggest surge was +'+money(b.max)+' in '+b.area+' on '+(b.platform==='empower'?'Empower':'Uber')+' around '+hourLabel(b.hour)+' '+b.day+'. Be near '+b.area+' a little before '+hourLabel(b.hour)+' next '+b.day+'.'});}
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
  const kpis='<div class="hb-wr-kpis">'+kpi('Gross pay',money(t.gross),arrow(c.gross))+kpi('You kept',t.costs>0?money(t.net):'—',t.costs>0?money(t.costs)+' costs':'Add car costs')+kpi('Per hour',t.perHour===null?'—':money(t.perHour),t.hoursBasis?(t.hoursBasis==='online'?'online hours':'time with riders')+(c.perHour!=null?' · '+arrow(c.perHour):''):'Log shift hours')+kpi('Per mile',t.perMile===null?'—':money(t.perMile),t.odometerMiles?'all miles driven':(t.paidMiles?'trip miles only':'No miles yet'))+kpi('Empty miles',t.deadShare===null?'—':Math.round(t.deadShare*100)+'%',t.deadMiles===null?'Needs odometer + trip miles':t.deadMiles+' mi without a rider')+kpi('Trips',String(t.trips),t.perTrip===null?'':money(t.perTrip)+' per trip')+'</div>';
  const plat=report.platforms.length?'<table class="hb-wr-table"><thead><tr><th>App</th><th>Pay</th><th>Trips</th><th>$/hr</th><th>$/mile</th><th>Share</th></tr></thead><tbody>'+report.platforms.map(p=>'<tr><td>'+esc(p.platform)+'</td><td>'+money(p.gross)+'</td><td>'+p.trips+'</td><td>'+(p.perHour===null?'—':money(p.perHour))+'</td><td>'+(p.perMile===null?'—':money(p.perMile))+'</td><td>'+(p.share===null?'—':Math.round(p.share*100)+'%')+'</td></tr>').join('')+'</tbody></table><p class="hb-wr-note">$/hr uses online hours when you logged them, otherwise time with riders. $/mile per app uses trip miles only; empty miles are in the week total above.</p>':'';
  const best=report.bestHours.length?'<p class="hb-wr-note"><b>Best hours:</b> '+report.bestHours.map(h=>esc(hourLabel(h.hour))+' '+money(h.gross)).join(' · ')+'</p>':'';
  const sgr=report.surges;
  const surge=sgr&&sgr.count?'<h4>Surges you saw</h4><p class="hb-wr-note">'+sgr.count+' surge '+(sgr.count===1?'reading':'readings')+' from your screenshots ('+sgr.byApp.uber+' Uber, '+sgr.byApp.empower+' Empower).</p><table class="hb-wr-table"><thead><tr><th>Place</th><th>App</th><th>Top</th><th>Avg</th><th>Seen</th></tr></thead><tbody>'+sgr.topZones.map(z=>'<tr><td>'+esc(z.area)+'</td><td>'+(z.platform==='empower'?'Empower':'Uber')+'</td><td>+'+money(z.max)+'</td><td>+'+money(z.average)+'</td><td>'+z.count+'</td></tr>').join('')+'</tbody></table>':'';
  const sug=report.suggestions.length?'<h4>Suggestions for next week</h4><ol class="hb-wr-sug">'+report.suggestions.map(s=>'<li>'+esc(s.text)+'</li>').join('')+'</ol>':'';
  const notes=report.notes.length?'<p class="hb-wr-note">'+report.notes.map(esc).join(' ')+'</p>':'';
  const src='<p class="hb-wr-note">Built from your saved earnings, reviewed screenshot trips, shifts, fuel log, car costs and surge screenshots. Nothing is estimated: a dash means that number wasn\'t recorded this week.</p>';
  return head+nav+kpis+'<h4>Pay by day</h4>'+chart(report)+(plat?'<h4>By app</h4>'+plat:'')+best+surge+sug+notes+src;
 }
 const CSS='#hbWeeklyReport{border:1px solid rgba(41,170,255,.46);background:linear-gradient(160deg,#051424,#01070d);border-radius:16px;padding:14px;margin:10px 0;color:#fff}#hbWeeklyReport h4{margin:14px 0 6px;font-size:.72rem;letter-spacing:.09em;text-transform:uppercase;color:#20d4ff}.hb-wr-head{display:flex;gap:10px;align-items:center}.hb-wr-head img{border-radius:8px}.hb-wr-head strong{display:block;font-size:1rem}.hb-wr-head small{color:#a8bac7;font-size:.72rem}.hb-wr-nav{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}.hb-wr-nav button{min-height:40px;border:1px solid #2a6f96;border-radius:10px;background:#071c2c;color:#bceaff;font-weight:750;font-size:.72rem;padding:6px 10px}.hb-wr-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:7px}.hb-wr-kpi{border:1px solid rgba(41,170,255,.3);border-radius:11px;padding:8px;background:rgba(7,156,255,.06)}.hb-wr-kpi span{display:block;font-size:.6rem;color:#a8bac7;letter-spacing:.06em;text-transform:uppercase}.hb-wr-kpi b{display:block;font-size:1.05rem;margin:3px 0}.hb-wr-kpi small{display:block;font-size:.6rem;color:#dce7ee}.hb-wr-chart{width:100%;height:auto;display:block}.hb-wr-table{width:100%;border-collapse:collapse;font-size:.72rem}.hb-wr-table th,.hb-wr-table td{text-align:right;padding:6px 4px;border-bottom:1px solid rgba(41,170,255,.2)}.hb-wr-table th:first-child,.hb-wr-table td:first-child{text-align:left}.hb-wr-table th{color:#a8bac7;font-weight:700}.hb-wr-note{color:#a8bac7;font-size:.68rem;line-height:1.45;margin:6px 0}.hb-wr-sug{margin:0;padding-left:18px;font-size:.78rem;line-height:1.45}.hb-wr-sug li{margin:4px 0}.hb-wr-email{display:flex;gap:8px;align-items:center;margin-top:12px;font-size:.78rem;color:#dce7ee}.hb-wr-email input{width:20px;height:20px}';
 function printable(report,{logo='homebase-logo.png'}={}){
  return'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Homebase weekly report '+esc(report.weekStart)+'</title><style>body{margin:0;background:#01070d;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}main{max-width:720px;margin:0 auto;padding:16px}'+CSS+'</style></head><body><main><section id="hbWeeklyReport">'+html(report,{logo,controls:false})+'</section></main></body></html>';
 }

 // ---------- Cloud rows -> report input (the Monday server job uses this) ----------
 // Same rules as the app: itemized trips from reviewed screenshots are added only
 // where no gross day total for that app and day already covers them.
 function fromCloud({earnings=[],trips=[],state={},fuel=[],surges=[],tz=TZ}={}){
  const records=(earnings||[]).map(r=>({id:r.record_id,platform:r.platform,date:r.local_date,startedAt:r.started_at,timePrecision:!!r.time_precision,
   earnings:num(r.amount)||0,payType:r.pay_type,hours:num(r.hours),hoursType:r.hours_type,miles:num(r.miles),trips:num(r.trip_count),source:r.source}));
  const covered=records.filter(r=>r.payType==='gross');
  const dayOfRec=r=>r.timePrecision&&r.startedAt?localDay(r.startedAt,tz):r.date;
  const recordIds=new Set(records.map(r=>String(r.id)));
  for(const row of trips||[]){
   const t=row?.normalized&&typeof row.normalized==='object'?{...row.normalized,record_id:row.record_id||row.normalized.record_id}:row;
   if(!t||(t.status&&t.status!=='completed')||num(t.fare)===null)continue;
   if(recordIds.has(String(t.record_id)))continue;
   const at=t.request_time||row.started_at||null,day=at?localDay(at,tz):null,pl=String(t.platform||row.platform||'').toLowerCase();
   if(day&&covered.some(r=>(String(r.platform||'').toLowerCase()===pl||['multiple','all','other'].includes(String(r.platform||'').toLowerCase()))&&dayOfRec(r)===day))continue;
   records.push({id:'dispatch:'+(t.record_id||row.id),platform:t.platform||row.platform,date:day,startedAt:at,timePrecision:!!at,
    earnings:(num(t.fare)||0)+(num(t.tip)||0)+(num(t.bonus)||0),payType:'gross',hours:num(t.trip_time)===null?null:num(t.trip_time)/60,hoursType:'active',miles:num(t.trip_distance),trips:1,source:t.source||row.source,surge:num(t.surge)});
  }
  const shifts=Array.isArray(state?.homeBaseShifts)?state.homeBaseShifts:[];
  shifts.forEach((r,i)=>{if(!r)return;const at=r.startedAt||null;records.push({id:'shift:'+i,platform:r.platform||'Other',date:at?localDay(at,tz):(isDate(r.date)?r.date:null),startedAt:at,timePrecision:!!at,
   earnings:num(r.gross)||0,hours:Number.isFinite(num(r.onlineHours))?num(r.onlineHours):num(r.hours),hoursType:Number.isFinite(num(r.onlineHours))?'online':'unknown',miles:num(r.miles),trips:num(r.trips)||0,costs:num(r.costs)||0,payType:'gross'});});
  const fuelFills=(fuel||[]).map(f=>({date:f.local_date||f.date,totalCost:num(f.total_cost??f.totalCost),gallons:num(f.gallons),personal:f.personal===true}));
  return{records,shifts,fuelFills,surges:surges||[],carExpenses:[]};
 }

 // ---------- Email (inline styles; most mail apps drop <style> blocks) ----------
 function emailHtml(report,{logo='https://homebasedrivers.com/homebase-logo.png',appUrl='https://homebasedrivers.com/',firstName=''}={}){
  const t=report.totals,c=report.change||{};
  const cell=(label,value,sub)=>'<td style="padding:8px;border:1px solid #1d4d6b;border-radius:10px;background:#071c2c;vertical-align:top;width:33%"><div style="font-size:11px;color:#a8bac7;text-transform:uppercase;letter-spacing:.06em">'+esc(label)+'</div><div style="font-size:20px;font-weight:700;color:#ffffff;margin:3px 0">'+esc(value)+'</div>'+(sub?'<div style="font-size:11px;color:#dce7ee">'+esc(sub)+'</div>':'')+'</td>';
  const max=Math.max(1,...report.days.map(d=>d.gross));
  const bars='<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tr>'+report.days.map(d=>{const h=Math.round(d.gross/max*90);return'<td style="vertical-align:bottom;text-align:center;padding:0 3px;height:110px"><div style="font-size:10px;color:#dce7ee">'+(d.gross>0?'$'+Math.round(d.gross):'')+'</div><div style="background:#079cff;height:'+Math.max(h,d.gross>0?2:0)+'px;border-radius:4px 4px 0 0"></div></td>';}).join('')+'</tr><tr>'+report.days.map(d=>'<td style="text-align:center;font-size:11px;color:#a8bac7;padding-top:4px">'+d.name+'</td>').join('')+'</tr></table>';
  const th='style="text-align:right;padding:6px 4px;color:#a8bac7;font-size:12px;border-bottom:1px solid #1d4d6b"',td='style="text-align:right;padding:6px 4px;color:#ffffff;font-size:12px;border-bottom:1px solid #12324a"';
  const apps=report.platforms.length?'<h3 style="color:#20d4ff;font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin:20px 0 6px">By app</h3><table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tr><th '+th.replace('right','left')+'>App</th><th '+th+'>Pay</th><th '+th+'>Trips</th><th '+th+'>$/hr</th><th '+th+'>$/mile</th></tr>'+report.platforms.map(p=>'<tr><td '+td.replace('right','left')+'>'+esc(p.platform)+'</td><td '+td+'>'+money(p.gross)+'</td><td '+td+'>'+p.trips+'</td><td '+td+'>'+(p.perHour===null?'—':money(p.perHour))+'</td><td '+td+'>'+(p.perMile===null?'—':money(p.perMile))+'</td></tr>').join('')+'</table>':'';
  const sg=report.surges;
  const surges=sg&&sg.count?'<h3 style="color:#20d4ff;font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin:20px 0 6px">Surges you saw</h3><table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tr><th '+th.replace('right','left')+'>Place</th><th '+th+'>App</th><th '+th+'>Top</th><th '+th+'>Seen</th></tr>'+sg.topZones.map(z=>'<tr><td '+td.replace('right','left')+'>'+esc(z.area)+'</td><td '+td+'>'+(z.platform==='empower'?'Empower':'Uber')+'</td><td '+td+'>+'+money(z.max)+'</td><td '+td+'>'+z.count+'</td></tr>').join('')+'</table>':'';
  const sug=report.suggestions.length?'<h3 style="color:#20d4ff;font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin:20px 0 6px">For next week</h3><ol style="margin:0;padding-left:18px;color:#ffffff;font-size:14px;line-height:1.5">'+report.suggestions.map(x=>'<li style="margin:4px 0">'+esc(x.text)+'</li>').join('')+'</ol>':'';
  const hello=firstName?'Hi '+esc(firstName)+', here is your week.':'Here is your week.';
  return'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Your Homebase weekly report</title></head>'+
   '<body style="margin:0;padding:0;background:#01070d;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;color:#ffffff">'+
   '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#01070d"><tr><td align="center" style="padding:16px">'+
   '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#051424;border:1px solid #1d4d6b;border-radius:16px"><tr><td style="padding:18px">'+
   '<table role="presentation" cellspacing="0" cellpadding="0"><tr><td><img src="'+esc(logo)+'" width="40" height="40" alt="Homebase" style="border-radius:8px;display:block"></td><td style="padding-left:10px"><div style="font-size:18px;font-weight:700;color:#ffffff">Homebase weekly report</div><div style="font-size:12px;color:#a8bac7">'+esc(rangeLabel(report))+' · Drive. Earn. Connect.</div></td></tr></table>'+
   '<p style="color:#dce7ee;font-size:14px;margin:14px 0">'+hello+'</p>'+
   '<table role="presentation" width="100%" cellspacing="6" cellpadding="0" style="border-collapse:separate"><tr>'+cell('Gross pay',money(t.gross),arrow(c.gross))+cell('You kept',t.costs>0?money(t.net):'—',t.costs>0?money(t.costs)+' costs':'Add car costs')+cell('Per hour',t.perHour===null?'—':money(t.perHour),t.hoursBasis==='online'?'online hours':t.hoursBasis?'time with riders':'')+'</tr><tr>'+
   cell('Per mile',t.perMile===null?'—':money(t.perMile),t.odometerMiles?'all miles':'')+cell('Empty miles',t.deadShare===null?'—':Math.round(t.deadShare*100)+'%',t.deadMiles===null?'':t.deadMiles+' mi')+cell('Trips',String(t.trips),t.perTrip===null?'':money(t.perTrip)+' each')+'</tr></table>'+
   '<h3 style="color:#20d4ff;font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin:20px 0 6px">Pay by day</h3>'+bars+apps+surges+sug+
   '<p style="margin:22px 0 8px"><a href="'+esc(appUrl)+'" style="display:inline-block;background:#079cff;color:#ffffff;text-decoration:none;font-weight:700;padding:11px 18px;border-radius:10px">Open my full report</a></p>'+
   '<p style="color:#a8bac7;font-size:11px;line-height:1.5;margin:14px 0 0">Built from the earnings, trips, shifts, fuel log and surge screenshots saved to your Homebase account. Nothing is estimated: a dash means it wasn\'t recorded. You get this email because you turned on the weekly report email in Homebase. Turn it off any time on the Earnings screen.</p>'+
   '</td></tr></table></td></tr></table></body></html>';
 }
 function emailText(report){
  const t=report.totals;
  return['Homebase weekly report, '+rangeLabel(report),'','Gross pay: '+money(t.gross),'You kept: '+(t.costs>0?money(t.net):'add car costs'),'Per hour: '+(t.perHour===null?'—':money(t.perHour)),'Per mile: '+(t.perMile===null?'—':money(t.perMile)),'Empty miles: '+(t.deadShare===null?'—':Math.round(t.deadShare*100)+'%'),'Trips: '+t.trips,'',
   ...(report.suggestions.length?['For next week:',...report.suggestions.map((x,i)=>(i+1)+'. '+x.text),'']:[]),'Open your full report: https://homebasedrivers.com/','Turn this email off on the Earnings screen in Homebase.'].join('\n');
 }

 // ---------- App wiring: a card on the Earnings screen, rebuilt from saved data ----------
 function mount(rootEl,{read,timezone=TZ}={}){
  if(!rootEl||typeof document==='undefined')return null;
  rootEl.querySelector('#hbWeeklyReport')?.remove();
  if(!document.getElementById('hbWeeklyReportCss')){const s=document.createElement('style');s.id='hbWeeklyReportCss';s.textContent=CSS;document.head.append(s);}
  const get=read||((k,d)=>{try{return JSON.parse(localStorage.getItem(k)||'null')??d;}catch{return d;}});
  const box=document.createElement('section');box.id='hbWeeklyReport';box.className='workspace-section';
  let weekStart=null;try{weekStart=sessionStorage.getItem('hbWeeklyReportWeek');}catch{}
  // Surge readings saved from the driver's own screenshots (Uber maps, Empower alerts).
  const surgeReadings=()=>{try{const H=typeof window!=='undefined'?window.HomeBaseDemandHistory:null;if(!H?.observationRows)return[];
   return H.observationRows().filter(r=>r?.driver_reading).flatMap(r=>(r.area_observations||[]).map((it,i)=>({platform:r.record_type==='empower_reference'?'empower':'uber',captured_at:r.notifications?.[i]?.at||r.captured_at,area:it.area,shown_usd:it.shown_usd})));}catch{return[];}};
  const backend=typeof window!=='undefined'?window.HomeBaseAccounts?.backend:null;
  let fuelFills=[],emailPref=null,emailBusy=false;
  const emailControl=()=>emailPref===null?'':'<label class="hb-wr-email"><input type="checkbox" id="hbWrEmail"'+(emailPref.email_opt_in?' checked':'')+(emailBusy?' disabled':'')+'> Email me this report every Monday morning</label><p class="hb-wr-note" id="hbWrEmailStatus" role="status"></p>';
  const wireEmail=()=>{const cb=box.querySelector('#hbWrEmail');if(!cb)return;cb.onchange=async()=>{emailBusy=true;cb.disabled=true;const st=box.querySelector('#hbWrEmailStatus');
   try{emailPref=await backend.setWeeklyReportEmail(cb.checked);st.textContent=emailPref.email_opt_in?'On. Your report goes to your sign-in email each Monday.':'Off. No weekly email.';}
   catch{cb.checked=!cb.checked;st.textContent='Could not save that. Check your connection and try again.';}finally{emailBusy=false;cb.disabled=false;}};};
  const records=()=>{try{if(typeof window!=='undefined'&&typeof window.HomeBaseDriverRecords==='function')return window.HomeBaseDriverRecords();}catch{}return get('homeBaseLedger',[]);};
  const draw=()=>{
   const report=build({records:records(),shifts:get('homeBaseShifts',[]),carExpenses:get('homeBaseCarExpenses',[]),fuelFills,surges:surgeReadings(),tz:timezone,weekStart:isDate(weekStart)?weekStart:undefined});
   weekStart=report.weekStart;box.innerHTML=html(report)+emailControl();box._report=report;wireEmail();
   const thisWeek=weekStartOf(localDay(Date.now(),timezone));
   const next=box.querySelector('[data-wr="next"]');if(next)next.disabled=report.weekStart>=thisWeek;
   box.querySelectorAll('[data-wr]').forEach(b=>b.onclick=()=>{const a=b.dataset.wr;
    if(a==='pdf'){const w=window.open('','_blank');if(!w)return;const logo=new URL('homebase-logo.png',location.href).href;w.document.write(printable(report,{logo}));w.document.close();setTimeout(()=>{try{w.focus();w.print();}catch{}},400);return;}
    weekStart=a==='prev'?addDays(report.weekStart,-7):a==='next'?addDays(report.weekStart,7):thisWeek;
    try{sessionStorage.setItem('hbWeeklyReportWeek',weekStart);}catch{}draw();});
  };
  draw();
  // Signed-in drivers: fuel log fills (kept in the account) and the weekly email choice.
  (async()=>{try{if(!backend?.getUser)return;const u=await backend.getUser();if(!u?.id||u.is_anonymous)return;
   const [fills,pref]=await Promise.all([backend.listFuelFills?.().catch(()=>null),backend.weeklyReportPrefs?.().catch(()=>null)]);
   if(Array.isArray(fills))fuelFills=fills;if(pref)emailPref=pref;if(box.isConnected&&(Array.isArray(fills)||pref))draw();}catch{}})();
  const anchor=rootEl.querySelector('.dashboard-hero');if(anchor)anchor.after(box);else rootEl.prepend(box);
  return box;
 }
 if(typeof window!=='undefined'&&typeof document!=='undefined'){
  const hook=()=>{if(typeof renderEarningsPanel!=='function')return false;const base=renderEarningsPanel;renderEarningsPanel=function(...args){base(...args);try{const rootEl=document.getElementById('workspaceContent');if(rootEl?.querySelector('#earningsCsv'))mount(rootEl,{timezone:typeof marketTimeZone==='string'?marketTimeZone:TZ});}catch{}};return true;};
  if(!hook())window.addEventListener('DOMContentLoaded',hook,{once:true});
 }
 return{VERSION,TZ,addDays,localDay,weekStartOf,lastFullWeek,dedupe,summarizeWeek,summarizeSurges,compare,suggestions,build,html,printable,fromCloud,emailHtml,emailText,mount,CSS};
});
