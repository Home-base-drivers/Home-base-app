(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.HomeBaseEarnings=api;
})(typeof window==='undefined'?globalThis:window,function(){
  'use strict';
  const providers=['Uber','Lyft','Empower'];
  const periods={week:'This week',month:'This month',year:'This year',all:'All history'};
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&','<':'<','>':'>','"':'"',"'":'&#39;'}[c]));
  function dayKey(value,timezone='America/New_York'){
    // GPS permission can be denied before a market timezone has been selected.
    timezone=timezone||Intl.DateTimeFormat().resolvedOptions().timeZone||'America/New_York';
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(value));
    const part=name=>parts.find(p=>p.type===name).value;
    return part('year')+'-'+part('month')+'-'+part('day');
  }
  function recordDay(row,timezone){
    if(row.timePrecision&&row.startedAt&&Number.isFinite(Date.parse(row.startedAt)))return dayKey(row.startedAt,timezone);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(row.date||''))return null;
    const date=new Date(row.date+'T12:00:00Z');
    return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===row.date?row.date:null;
  }
  function periodStart(period,today){
    if(period==='all')return null;
    if(period==='year')return today.slice(0,4)+'-01-01';
    if(period==='month')return today.slice(0,7)+'-01';
    const date=new Date(today+'T12:00:00Z');
    date.setUTCDate(date.getUTCDate()-((date.getUTCDay()+6)%7));
    return date.toISOString().slice(0,10);
  }
  function historyView(records,{period='week',platform='All',now=new Date(),timezone='America/New_York'}={}){
    if(!Object.hasOwn(periods,period))period='week';
    const today=dayKey(now,timezone),start=periodStart(period,today),rows=[];
    let undated=0,future=0;
    const platforms=[...new Set(records.map(r=>r.platform).filter(Boolean))].sort();
    for(const row of records){
      if(platform!=='All'&&row.platform!==platform)continue;
      if(!Number.isFinite(row.earnings)||!['gross','payout'].includes(row.payType))continue;
      const date=recordDay(row,timezone);
      if(date&&(date>today||(row.timePrecision&&Date.parse(row.startedAt)>new Date(now).getTime()))){future++;continue;}
      if(!date){undated++;if(period!=='all')continue;}
      if(date&&start&&date<start)continue;
      rows.push({...row,displayDate:date});
    }
    rows.sort((a,b)=>(b.displayDate||'').localeCompare(a.displayDate||'')||(b.startedAt||'').localeCompare(a.startedAt||''));
    const totals={gross:0,payout:0,onlineHours:0,onlineGross:0,trips:0,miles:0,costs:0,rows:rows.length,hasGross:false,hasPayout:false,hasTrips:false};
    const perPlatform={},months={};
    for(const row of rows){
      const item=perPlatform[row.platform]||(perPlatform[row.platform]={gross:0,payout:0,rows:0});
      totals[row.payType]+=row.earnings;item[row.payType]+=row.earnings;item.rows++;
      if(row.payType==='gross')totals.hasGross=true;else totals.hasPayout=true;
      // Keep payouts separate: a transfer and its gross record can describe the same work.
      if(row.payType==='gross'){
        if(row.hoursType==='online'&&Number.isFinite(row.hours)&&row.hours>0){totals.onlineHours+=row.hours;totals.onlineGross+=row.earnings;}
        if(Number.isFinite(row.trips)&&row.trips>=0){totals.trips+=row.trips;totals.hasTrips=true;}
        if(Number.isFinite(row.miles)&&row.miles>=0)totals.miles+=row.miles;
        if(Number.isFinite(row.costs)&&row.costs>=0)totals.costs+=row.costs;
      }
      if(row.displayDate){
        const month=months[row.displayDate.slice(0,7)]||(months[row.displayDate.slice(0,7)]={gross:0,payout:0});
        month[row.payType]+=row.earnings;
      }
    }
    return {period,platform,today,start,rows,totals,platforms,perPlatform,months,undated,future,
      hourlyRate:totals.onlineHours>0?totals.onlineGross/totals.onlineHours:null};
  }
  // Empower Baltimore Monthly Flex: the fee is set by the month's Empower
  // earnings (tier cap -> total fee). Published in the Empower driver app.
  const EMPOWER_FLEX=[[250,49.99],[500,99.99],[900,149.99],[1400,199.99],[2000,249.99],[2500,299.99],[3000,349.99],[3500,399.99],[Infinity,449.99]];
  function empowerFlexFee(gross){const g=Math.max(0,Number(gross)||0);if(!g)return 0;return EMPOWER_FLEX.find(([cap])=>g<=cap)[1];}
  // Uber pay shown to drivers is already after Uber's cut; Empower fares are kept
  // in full, minus the subscription. Vehicle costs are the same per hour on both.
  function compareEmpower({hours,uberRate,empowerRate}){
    const h=Math.max(0,Number(hours)||0),u=Math.max(0,Number(uberRate)||0),e=Math.max(0,Number(empowerRate)||0);
    const uberNet=h*u,empowerGross=h*e,fee=empowerFlexFee(empowerGross),empowerNet=empowerGross-fee;
    // Lowest Empower $/hr whose net equals Uber's net at these hours.
    let breakEven=null;for(const [cap,f] of EMPOWER_FLEX){const g=uberNet+f;if(g<=cap&&h>0){breakEven=g/h;break;}}
    return {hours:h,uberNet,empowerGross,fee,feeShare:empowerGross?fee/empowerGross:0,empowerNet,difference:empowerNet-uberNet,breakEven,better:empowerNet>uberNet?'Empower':empowerNet<uberNet?'Uber':'Even'};
  }
  function platformRate(records,name,now=new Date(),days=60){
    const since=now.getTime()-days*86400000;let g=0,h=0;
    for(const r of records||[])if(r.platform===name&&r.payType==='gross'&&r.hoursType==='online'&&r.hours>0&&Number.isFinite(r.earnings)&&(!r.startedAt||Date.parse(r.startedAt)>=since)){g+=r.earnings;h+=r.hours;}
    return h>=3?{rate:g/h,hours:h}:null;
  }
  // Pay per working hour: time out minus breaks (gas, food, car wash) is the
  // time actually working. Weekly trip bonuses are shown with and without,
  // since they are earned across the whole week's trips.
  function workingRate({earned,bonus=0,hoursOut,breakMinutes=0,goal=100,goalHours=3}){
    const e=Math.max(0,Number(earned)||0),b=Math.max(0,Number(bonus)||0),out=Math.max(0,Number(hoursOut)||0);
    const work=Math.max(0,out-Math.max(0,Number(breakMinutes)||0)/60),gh=Math.max(.25,Number(goalHours)||3),target=Math.max(0,Number(goal)||0)/gh;
    if(!(work>0))return null;
    const rate=e/work,withBonus=(e+b)/work;
    return {workingHours:work,rate,withBonus,perGoalWindow:rate*gh,perGoalWindowWithBonus:withBonus*gh,targetRate:target,
      meetsGoal:target>0?rate>=target:null,meetsGoalWithBonus:target>0?withBonus>=target:null,shortBy:target>0?Math.max(0,target*work-e):0};
  }
  function questPlan({target,done,reward}){
    const t=Math.max(0,Math.round(Number(target)||0)),d=Math.max(0,Math.round(Number(done)||0)),r=Math.max(0,Number(reward)||0);
    if(!(t>0))return null;
    return {target:t,done:Math.min(d,t),left:Math.max(0,t-d),reward:r,perTrip:r/t,complete:d>=t};
  }
  // Car costs from a bank/budget CSV (Rocket Money export). Only car and gas
  // rows are kept; every other row is dropped before anything is stored.
  const SKIP_CATEGORIES=/^(credit card payment|internal transfers|mortgage|bge|income|savings transfer)$/i;
  const GAS=/\bSHELL\b|SHEETZ|\bBP\b|BP#|CROWN\b|DASH IN|CONOCO|SUNOCO|RUTTER|BOLLA|VALERO|EXXON|CITGO|SPEEDWAY|\bGULF\b|CHEVRON|MARATHON|AMOCO|LUKOIL|QUICK CHECK|\bCMF\b/;
  function carExpenseType(name,category,amount){
    const n=String(name||'').toUpperCase(),c=String(category||''),a=Number(amount);
    if(!Number.isFinite(a)||a<=0||SKIP_CATEGORIES.test(c))return null;
    if(/CAR WASH|SUDSVILLE|ROYAL FARMS CW/.test(n))return 'Car wash';
    if(/ROYAL FARMS|WAWA|7-ELEVEN|SAMS CLUB|SAM'S CLUB|COSTCO GAS/.test(n))return a>=20&&(/ROYAL FARMS|WAWA|7-ELEVEN/.test(n)||/auto/i.test(c))?'Gas':null;
    if(GAS.test(n))return a>=10?'Gas':null;
    if(!/auto|transport/i.test(c))return null;
    if(/DRIVEEZ|EZPASS|E-ZPASS|TOLL/.test(n))return 'Tolls';
    if(/SPOTHERO|PABC|PARK|GARAGE/.test(n))return 'Parking';
    if(/MECANICO|MECHANIC|AUTO|TIRE|GEAR|FIRESTONE|JIFFY|VALVOLINE|PEP BOYS|MEINEKE|TRANSMISSION|OIL/.test(n))return 'Repairs & maintenance';
    if(/PROGRESSIVE|TRAVELERS|GEICO|STATE FARM|ALLSTATE|INSUR/.test(n))return 'Insurance';
    if(/CARMAX|ACURA FIN|ALLY AUTO|AUTO LOAN/.test(n))return 'Car payment';
    if(/MVA|CITY GOVT|BALTIMORECNTY|TICKET|CITATION/.test(n))return 'Tickets & registration';
    if(/U-HAUL|UBER|LYFT|SPIN|ZELLE FROM/.test(n))return null;
    return 'Other car';
  }
  function parseCsv(text){
    const rows=[];let row=[],cell='',q=false;
    for(let i=0;i<text.length;i++){const ch=text[i];
      if(q){if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++}else q=false}else cell+=ch}
      else if(ch==='"')q=true;else if(ch===','){row.push(cell);cell=''}else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&text[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell=''}else cell+=ch}
    if(cell||row.length){row.push(cell);rows.push(row)}
    return rows.filter(r=>r.some(v=>v.trim()));
  }
  function carExpensesFromCsv(text){
    const [head,...body]=parseCsv(String(text||''));if(!head)return [];
    const col=re=>head.findIndex(h=>re.test(h.trim()));
    const di=col(/^date$/i),ni=col(/^name$|^description$|^merchant/i),ci=col(/^category$/i),ai=col(/^amount$/i),ii=col(/^ignored/i);
    if(di<0||ni<0||ai<0)return [];
    const out=[];
    for(const r of body){
      if(ii>=0&&String(r[ii]||'').trim())continue;
      const date=String(r[di]||'').slice(0,10),amount=Number(String(r[ai]).replace(/[$,]/g,'')),type=carExpenseType(r[ni],ci>=0?r[ci]:'',amount);
      if(type&&/^\d{4}-\d{2}-\d{2}$/.test(date))out.push({date,merchant:String(r[ni]).slice(0,60),amount:Math.round(amount*100)/100,type});
    }
    return out.sort((a,b)=>a.date.localeCompare(b.date));
  }
  const DAY=86400000,days=(a,b)=>Math.round((Date.parse(b+'T12:00:00Z')-Date.parse(a+'T12:00:00Z'))/DAY)+1;
  const carKey=r=>r.date+'|'+r.merchant+'|'+r.amount;
  function carCostSummary(rows,{from,miles,milesAsOf,washMonthly=120,costTarget=20,dayEarned,dayHours,dayMiles,fullTimeDays=22,exclude=[],gasPrice,mpg,fillCost}={}){
    const skip=new Set(exclude||[]);rows=(rows||[]).filter(r=>!skip.has(carKey(r)));
    const inRange=rows.filter(r=>!from||r.date>=from);
    if(!inRange.length)return null;
    const start=from||inRange[0].date,end=inRange[inRange.length-1].date,span=days(start,end),byType={};
    for(const r of inRange)byType[r.type]=(byType[r.type]||0)+r.amount;
    const gas=byType.Gas||0,m=Number(miles)||0,asOf=milesAsOf||end;
    // Miles are pro-rated to the CSV's last date when they were counted later.
    const windowMiles=m>0?(asOf>end?m*span/days(start,asOf):m):0,pumpRate=Number(gasPrice)>0&&Number(mpg)>0?Number(gasPrice)/Number(mpg):null,receiptRate=windowMiles>0?gas/windowMiles:null,gasPerMile=pumpRate||receiptRate;
    const lastPayment=[...(rows||[])].reverse().find(r=>r.type==='Car payment'),fixedMonthly=(lastPayment?lastPayment.amount:0)+(Number(washMonthly)||0);
    const res={costTarget:Number(costTarget)||20,start,end,span,byType,gas,gasPer30:gas/span*30,windowMiles,gasPerMile,receiptRate,pumpRate,fixedMonthly};
    const e=Number(dayEarned),h=Number(dayHours),dm=Number(dayMiles);
    if(e>0&&h>0){const dayGas=gasPerMile&&dm>0?gasPerMile*dm:Number(fillCost)>0?Number(fillCost)*h/12:null,dayFixed=fixedMonthly/Math.max(1,Number(fullTimeDays)||22),net=e-(dayGas||0)-dayFixed;
      const repairsMonthly=(byType['Repairs & maintenance']||0)/span*30,dayRepairs=repairsMonthly/Math.max(1,Number(fullTimeDays)||22),costs=(dayGas||0)+dayFixed+dayRepairs;
      res.day={gross:e,hours:h,grossRate:e/h,gas:dayGas,fixed:dayFixed,repairs:dayRepairs,costs,costShare:costs/e,net,netRate:net/h,per3:net/h*3,milesKnown:dayGas!=null};}
    return res;
  }
  // Fuel log: fill-ups each driver records for themselves. Economy is worked out fill to
  // fill from odometer readings (miles since the last full fill / gallons put in now), never
  // from the dash range. Fills marked personal stay out of driving costs.
  function fuelSummary(fills){
    const list=(fills||[]).filter(f=>f&&/^\d{4}-\d{2}-\d{2}$/.test(f.date||'')&&Number.isFinite(Number(f.totalCost)))
      .map(f=>({...f,totalCost:Number(f.totalCost),gallons:f.gallons==null?null:Number(f.gallons),odometer:f.odometer==null?null:Number(f.odometer)}));
    // Group by date for same-day ordering. Sort by filledAt only when all times on the day are known and distinct;
    // otherwise mark the day ambiguous so measured MPG is omitted (no invented ordering).
    const days=new Map();
    for(const f of list){
      if(!days.has(f.date))days.set(f.date,[]);
      days.get(f.date).push(f);
    }
    list.length=0;
    for(const group of days.values()){
      const times=group.map(f=>typeof f.filledAt==='string'&&/T.*(Z|[+-]\d{2}:\d{2})$/.test(f.filledAt)?Date.parse(f.filledAt):NaN);
      if(times.every(Number.isFinite)&&new Set(times).size===group.length)
        group.sort((a,b)=>Date.parse(a.filledAt)-Date.parse(b.filledAt));
      else if(group.length>1&&group.some(f=>!(f.odometer>0)||!(f.gallons>0)||f.fullTank===false))
        group.forEach(f=>f.ambiguousFuelDay=true);
      list.push(...group);
    }
    // A fill with no odometer, or a partial fill, still burned gas between two full fills with
    // odometers: its gallons and cost go into the next measured span. A fill whose gallons are
    // unknown breaks the span, because the gas used in it can't be counted.
    let total=0,driving=0,personal=0,gallons=0,segMiles=0,segGallons=0,segCost=0,prev=null,carryG=0,carryC=0,broken=false;const segments=[];
    for(const f of list){
      total+=f.totalCost;if(f.personal)personal+=f.totalCost;else driving+=f.totalCost;if(f.gallons>0)gallons+=f.gallons;
      if(f.ambiguousFuelDay){prev=null;carryG=carryC=0;broken=true;continue;}
      if(!(f.gallons>0)){broken=true;if(f.odometer>0){prev=null;carryG=0;carryC=0;}continue;}
      if(!(f.odometer>0)){carryG+=f.gallons;carryC+=f.totalCost;continue;}
      if(prev&&!broken&&f.odometer>prev.odometer){
        if(f.fullTank===false){carryG+=f.gallons;carryC+=f.totalCost;continue;}
        const miles=f.odometer-prev.odometer,g=carryG+f.gallons,c=carryC+f.totalCost;segMiles+=miles;segGallons+=g;segCost+=c;
        segments.push({from:prev.date,to:f.date,miles,gallons:g,mpg:miles/g,costPerMile:c/miles});
      }
      carryG=0;carryC=0;broken=false;prev=f.fullTank===false?null:f;
    }
    return {fills:list.length,total,driving,personal,gallons,segments,miles:segMiles,
      mpg:segGallons>0?segMiles/segGallons:null,costPerMile:segMiles>0?segCost/segMiles:null};
  }
  function mount(root,{records,money,timezone,onOptions,view,onViewChange,importedCount,manualCount,weeklyGoal=0}){
    root.querySelector('.platform-connection-status')?.remove();
    const section=root.querySelector('#earningsCsv')?.closest('section');
    if(!section)return;
    section.id='earningsConnections';
    section.querySelector('h3').textContent='ACCOUNT CONNECTIONS';
    section.querySelector('.section-tag').textContent='EARNINGS';
    section.querySelector('.earnings-intro').textContent='Connect once for automatic updates when your platform is supported. CSV is available while account sync is being enabled.';
    const connections=document.createElement('div');connections.className='earnings-connections';
    connections.setAttribute('aria-label','Earnings account connections');
    const styleByProvider={Uber:'uber',Lyft:'lyft',Empower:'empower'};
    connections.innerHTML=providers.map(name=>{
      const count=records.filter(r=>r.platform===name&&!String(r.id).startsWith('shift:')).length;
      return '<button type="button" class="earnings-connection '+styleByProvider[name]+'" data-account="'+name+'" aria-label="'+name+' connection options"><span class="earnings-provider-mark" aria-hidden="true">'+(name==='Empower'?'E':name[0])+'</span><span><b>'+name+'</b><small>Automatic sync unavailable</small>'+(count?'<small>'+count+' imported records</small>':'')+'</span><span class="connection-chevron" aria-hidden="true">›</span></button>';
    }).join('');
    section.querySelector('.earnings-intro').after(connections);
    connections.querySelectorAll('[data-account]').forEach(button=>button.onclick=()=>onOptions(button.dataset.account));
    const fallback=document.createElement('details');fallback.id='csvFallback';fallback.className='earnings-fallback';
    fallback.innerHTML='<summary>Import CSV instead <span>Gridwise or platform export</span></summary>';
    const nodes=[...section.children].filter(node=>node.matches('.gridwise-sync-status,details,.csv-upload,.earnings-message'));
    const message=section.querySelector('.earnings-message');fallback.open=!!message?.textContent.trim();
    section.append(fallback);nodes.forEach(node=>fallback.append(node));
    const sync=fallback.querySelector('.gridwise-sync-status');
    if(sync){sync.querySelector('b').textContent=importedCount?'CSV history saved':'Automatic file detection';sync.querySelector('span').textContent='Select one or more files. Platforms and columns are detected, and repeat imports skip matching records. Files stay on this device.';}
    const old=root.querySelector('.dashboard-hero');if(old)old.remove();
    root.querySelectorAll('.workspace-section').forEach(node=>{if(node.querySelector('h3')?.textContent==='PLATFORM PERFORMANCE')node.remove();});
    const history=root.querySelector('#combinedLedger');history.className='recorded-earnings';
    // Actual history is the main earnings view; planning forecasts remain available separately.
    const forecasts=root.querySelector('.forecast-strip');if(forecasts){const details=document.createElement('details');details.className='earnings-fallback';details.innerHTML='<summary>Planning forecasts</summary>';forecasts.before(details);details.append(forecasts);history.after(details);}
    for(const [id,label] of [['automaticCalibration','Forecast learning'],['backupCard','Backup & restore']]){
      const card=root.querySelector('#'+id);if(card){const details=document.createElement('details');details.className='earnings-fallback';details.innerHTML='<summary>'+label+'</summary>';card.before(details);details.append(card);}
    }
    const cost=root.querySelector('#costSave')?.closest('section');if(cost){const details=document.createElement('details');details.className='earnings-fallback';details.innerHTML='<summary>Costs & reserves</summary>';cost.before(details);details.append(cost);}
    let selection={period:view?.period||'week',platform:view?.platform||'All'};
    function render(){
      const known=records.some(r=>r.platform===selection.platform);if(selection.platform!=='All'&&!known)selection.platform='All';
      const data=historyView(records,{...selection,timezone}),t=data.totals;
      selection={period:data.period,platform:data.platform};
      const title=periods[data.period],max=Math.max(1,...Object.values(data.perPlatform).map(p=>Math.abs(p.gross)));
      history.innerHTML='<div class="earnings-history-head"><div><span>RECORDED GROSS EARNINGS</span><strong>'+(t.rows&&!t.hasGross?'Not provided':money(t.gross))+'</strong><small>'+title+' · '+t.rows+' records</small></div><span class="earnings-recorded-tag">ON DEVICE</span></div>'+
        '<div class="earnings-periods" role="group" aria-label="Earnings period">'+Object.entries(periods).map(([key,label])=>'<button type="button" data-period="'+key+'" aria-pressed="'+(key===data.period)+'">'+label+'</button>').join('')+'</div>'+
        '<label class="earnings-platform-filter">Platform<select id="earningsPlatformFilter"><option value="All">All platforms</option>'+data.platforms.map(name=>'<option value="'+esc(name)+'"'+(name===data.platform?' selected':'')+'>'+esc(name)+'</option>').join('')+'</select></label>'+
        (t.hasPayout?'<div class="earnings-payout-note">Payouts recorded: '+money(t.payout)+'</div>':'')+
        (t.hasTrips?'<div class="earnings-trips-note">'+t.trips+' trips</div>':'')+
        (data.undated?'<div class="earnings-undated-note">'+data.undated+' undated records hidden from period views</div>':'')+
        (data.future?'<div class="earnings-future-note">'+data.future+' future-dated records hidden</div>':'')+
        '<div class="earnings-platform-bars">'+Object.entries(data.perPlatform).map(([name,p])=>'<div class="earnings-platform-bar"><span>'+esc(name)+'</span><div style="width:'+(Math.abs(p.gross)/max*100)+'%"></div><b>'+money(p.gross)+'</b></div>').join('')+'</div>';
      history.querySelectorAll('[data-period]').forEach(btn=>btn.onclick=()=>{selection.period=btn.dataset.period;onViewChange(selection);render();});
      history.querySelector('#earningsPlatformFilter').onchange=e=>{selection.platform=e.target.value;onViewChange(selection);render();};
    }
    render();
    return {refresh:render};
  }
  return {historyView,empowerFlexFee,compareEmpower,platformRate,workingRate,questPlan,carExpensesFromCsv,carCostSummary,fuelSummary,mount};
});
