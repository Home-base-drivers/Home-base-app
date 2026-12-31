// Driving screenshots, a whole batch at once. The driver picks up to 80 pictures (Uber day, week
// and trip screens, Empower days and rides, surge maps and alerts, gas receipts, odometer photos).
// Home Base AI reads each one; this file decides what is new, what is already saved and what needs
// the driver's eye, shows the list, and files it only after they tap Save. Records only grow:
// nothing saved earlier is changed or removed, and no dollar is counted twice. Pictures are not kept.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HomeBaseShots=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const TZ='America/New_York',MAX_FILES=80,HOUR=3600000,MIN=60000;
 const Apps=(typeof globalThis!=='undefined'&&globalThis.HomeBasePlatforms)||(typeof module==='object'&&module.exports&&typeof require==='function'?require('./homebase-platforms.js'):null);
 const APP={uber:'Uber',empower:'Empower',lyft:'Lyft',...Object.fromEntries((Apps?.DELIVERY||[]).map(d=>[d.shot,d.name]))};
 // Uber Eats runs inside the Uber Driver app, whose totals cover rides and deliveries together. For a
 // driver who only delivers, those screens are filed as Uber Eats.
 const appOf=r=>r&&(r.app==='uber'||r.app==='ubereats')?Apps?.uberScreenApp()||'Uber':APP[r?.app]||null;
 // Pay under either name on one day is the same money, so it is compared as one app.
 const family=name=>name==='Uber Eats'?'Uber':name;
 const MONTHS=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'],WEEKDAYS=['sun','mon','tue','wed','thu','fri','sat'];
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const r2=n=>Math.round(n*100)/100,num=v=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))?null:Number(v);
 const money=n=>(n<0?'-':'')+'$'+Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g,','),plural=(n,w)=>n+' '+w+(n===1?'':'s'),pad=n=>String(n).padStart(2,'0');
 const same=(a,b)=>Math.abs(a-b)<.005;

 // ---------- days and clocks ----------
 function parts(ms,tz=TZ){const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).formatToParts(new Date(ms)).map(x=>[x.type,x.value]));return{key:p.year+'-'+p.month+'-'+p.day,h:+p.hour%24,m:+p.minute};}
 const dayKey=(ms,tz=TZ)=>parts(ms,tz).key;
 function shiftDay(key,n){const d=new Date(key+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
 const weekday=key=>new Date(key+'T12:00:00Z').getUTCDay(),monday=key=>shiftDay(key,-((weekday(key)+6)%7));
 const pretty=key=>new Date(key+'T12:00:00Z').toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'});
 function zoned(key,h,m,tz=TZ){const want=Date.UTC(+key.slice(0,4),+key.slice(5,7)-1,+key.slice(8,10),h,m);let t=want;for(let i=0;i<2;i++){const p=parts(t,tz);t+=want-Date.UTC(+p.key.slice(0,4),+p.key.slice(5,7)-1,+p.key.slice(8,10),p.h,p.m);}return t;}
 // Uber's day and week turn over at 4 AM, so a 12:30 AM trip belongs to the day before.
 const TURN={Uber:4,'Uber Eats':4};
 const appDay=(platform,ms,tz=TZ)=>{const p=parts(ms,tz);return p.h<(TURN[platform]||0)?shiftDay(p.key,-1):p.key;};
 const clockText=(ms,tz=TZ)=>new Date(ms).toLocaleTimeString('en-US',{timeZone:tz,hour:'numeric',minute:'2-digit'});
 function clock(text){const m=/^(\d{1,2}):(\d{2})(?::\d{2})?\s?(?:([ap])\.?m\.?)?$/i.exec(String(text||'').trim());if(!m||+m[2]>59||+m[1]>23)return null;let h=+m[1];const ap=m[3]?.toLowerCase();if(ap){if(h>12||!h)return null;h=h%12+(ap==='p'?12:0);}return{h,m:+m[2],exact:!!ap||h>12||h===0};}
 // A printed date ("3/12", "Yesterday", "Thu, Mar 12", "03/12/2026") as a day. Without a year it is
 // the most recent such day that is not after the picture was taken.
 function printedDay(text,at,platform,tz=TZ){
  const s=String(text||'').trim().toLowerCase(),today=appDay(platform,at,tz);if(!s)return null;
  if(/^today/.test(s))return today;if(/^yesterday/.test(s))return shiftDay(today,-1);
  let y=null,mo,d,m;
  if((m=/(\d{4})-(\d{2})-(\d{2})/.exec(s)))[y,mo,d]=[+m[1],+m[2],+m[3]];
  else if((m=/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/.exec(s))){mo=+m[1];d=+m[2];y=m[3]?+m[3]+(m[3].length<=2?2000:0):null;}
  else if((m=/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2})(?:,? (\d{4}))?/.exec(s))){mo=MONTHS.indexOf(m[1])+1;d=+m[2];y=m[3]?+m[3]:null;}
  else if((m=/\b(\d{1,2}) (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/.exec(s))){d=+m[1];mo=MONTHS.indexOf(m[2])+1;}
  else return null;
  const make=year=>{const k=year+'-'+pad(mo)+'-'+pad(d),t=new Date(k+'T12:00:00Z');return!Number.isNaN(+t)&&t.toISOString().slice(0,10)===k?k:null;};
  if(y)return make(y);const limit=shiftDay(dayKey(at,tz),1),k=make(+today.slice(0,4));
  return k&&k<=limit?k:make(+today.slice(0,4)-1);
 }
 const relative=text=>!String(text||'').trim()||/today|yesterday/i.test(text);
 // "Mar 9 - Mar 16" is the week that starts Monday Mar 9; "11 Wed" is the bar picked inside it.
 function weekOf(text,at,platform,tz){const first=String(text||'').split(/\s*[-\u2012-\u2015]\s*/)[0],k=printedDay(first,at,platform,tz);return k?monday(k):null;}
 function dayInWeek(label,start){
  const s=String(label||'').toLowerCase(),n=/\b(\d{1,2})\b/.exec(s),w=WEEKDAYS.findIndex(d=>new RegExp('\\b'+d).test(s)),days=[0,1,2,3,4,5,6].map(i=>shiftDay(start,i));
  const byNumber=n?days.find(k=>+k.slice(8)===+n[1]):null,byName=w>=0?days.find(k=>weekday(k)===w):null;
  if(n&&w>=0)return byNumber&&byNumber===byName?byNumber:null;return byNumber||byName||null;
 }

 // ---------- when the picture was taken ----------
 // iPhone screenshots and camera photos carry their own local time inside the file.
 function pictureTime(buffer){
  const b=new Uint8Array(buffer),view=new DataView(b.buffer,b.byteOffset,b.byteLength),ascii=(o,n)=>String.fromCharCode(...b.subarray(o,o+n));
  let tiff=-1,end=b.length;
  try{
   if(view.getUint32(0)===0x89504E47){for(let o=8;o+12<=b.length;){const len=view.getUint32(o),type=ascii(o+4,4);if(type==='eXIf'){tiff=o+8;end=Math.min(b.length,tiff+len);break;}if(type==='IEND')break;o+=12+len;}}
   else if(view.getUint16(0)===0xFFD8){for(let o=2;o+4<=b.length&&b[o]===0xFF&&b[o+1]!==0xDA;){const len=view.getUint16(o+2);if(b[o+1]===0xE1&&ascii(o+4,4)==='Exif'){tiff=o+10;end=Math.min(b.length,o+2+len);break;}o+=2+len;}}
   if(tiff<0)return null;
   const little=ascii(tiff,2)==='II',u16=o=>view.getUint16(o,little),u32=o=>view.getUint32(o,little),found={};
   const walk=(ifd,depth)=>{if(!ifd||depth>2)return;const at=tiff+ifd,n=u16(at);for(let i=0;i<n&&at+14+i*12<=end;i++){const e=at+2+i*12,tag=u16(e);
    if(tag===0x8769)walk(u32(e+8),depth+1);else if((tag===0x9003||tag===0x0132||tag===0x9004)&&u16(e+2)===2&&u32(e+4)>=19)found[tag]=ascii(tiff+u32(e+8),19);}};
   walk(u32(tiff+4),0);
   const m=/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(found[0x9003]||found[0x9004]||found[0x0132]||'');
   return m&&+m[1]>2000?{key:m[1]+'-'+m[2]+'-'+m[3],h:+m[4],m:+m[5]}:null;
  }catch{return null;}
 }
 function nameTime(name){const m=/(20\d{2})[-_.]?([01]\d)[-_.]?([0-3]\d)(?:[-_ .]|\s+at\s+)+([0-2]?\d)[-_.:h]?([0-5]\d)(?:[-_.:]?[0-5]\d)?(?:\s?([AP])M)?/i.exec(String(name||''));if(!m)return null;let h=+m[4];if(m[6])h=h%12+(/p/i.test(m[6])?12:0);return h<24?{key:m[1]+'-'+m[2]+'-'+m[3],h,m:+m[5]}:null;}
 // sure: the file itself says when. Otherwise it is only the file date, which a share or a
 // download can change, so anything that depends on it is put to the driver.
 // taken: the phone's own clock already read from the picture by the server ("2026-06-09T23:24").
 function captureTime({buffer,taken,name,lastModified,now=Date.now(),tz=TZ}){
  const own=/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(taken||''),t=(own&&{key:own[1],h:+own[2],m:+own[3]})||(buffer&&pictureTime(buffer))||nameTime(name),at=t?zoned(t.key,t.h,t.m,tz):NaN;
  if(Number.isFinite(at)&&at<=now+HOUR)return{at,sure:true};
  return{at:Number.isFinite(lastModified)&&lastModified>0&&lastModified<=now?lastModified:now,sure:false};
 }

 // The clock printed on the screenshot matching the file date to the minute proves the file date.
 function clockAgrees(text,ms,tz=TZ){const c=clock(text);if(!c||!Number.isFinite(ms))return false;const p=parts(ms,tz),span=c.exact&&/[ap]/i.test(text)?1440:720,gap=Math.abs((c.h*60+c.m)-(p.h*60+p.m))%span;return Math.min(gap,span-gap)<=1;}

 // ---------- what is new ----------
 const ledgerDay=(r,tz)=>r.timePrecision&&Number.isFinite(Date.parse(r.startedAt))?appDay(r.platform,Date.parse(r.startedAt),tz):r.date;
 const slug=p=>String(p).toLowerCase().replace(/[^a-z0-9]+/g,'');
 // A row that stands for a whole week: how earlier week totals were filed.
 function weekRowStart(r){const m=/^screenshot-[a-z]+-week-(\d{4})(\d{2})(\d{2})/.exec(String(r.id||''));return m?monday(m[1]+'-'+m[2]+'-'+m[3]):/^WEEK TOTAL/i.test(r.filename||'')&&r.date?monday(r.date):null;}
 function sums(rows){let amount=0,trips=0,tripsKnown=true,hours=0,online=true;for(const r of rows){const a=num(r.earnings)||0;amount+=a;if(num(r.trips)===null){if(a)tripsKnown=false;}else trips+=num(r.trips);if(num(r.hours)>0&&r.hoursType==='online')hours+=num(r.hours);else if(a)online=false;}return{amount:r2(amount),trips,tripsKnown,hours,online};}

 // shots: [{id,at,sure,reading,skip}] in the order they were taken or picked. existing: the driver's
 // saved rows (phone and account together). Pure: returns the rows to add and one line per picture.
 function planBatch(shots,existing={},{tz=TZ,now=Date.now(),surge=null,market='Baltimore'}={}){
  if(Apps)existing={...existing,ledger:(existing.ledger||[]).map(r=>r&&Apps.canonical(r.platform)!==r.platform?{...r,platform:Apps.canonical(r.platform)}:r),trips:(existing.trips||[]).map(r=>r&&Apps.canonical(r.platform)!==r.platform?{...r,platform:Apps.canonical(r.platform)}:r)};
  const gross=(existing.ledger||[]).filter(r=>r&&r.payType!=='payout'&&Number.isFinite(num(r.earnings))),ledger=gross.slice(),out={ledger:[],trips:[],fills:[],fillUpdates:[],odometers:[],surge:[],items:[]};
  const ids=new Set([...(existing.ledger||[]).map(r=>String(r?.id)),...(existing.trips||[]).map(r=>String(r?.record_id)),...(existing.fills||[]).map(r=>String(r?.fillId)),...(existing.odometers||[]).map(r=>String(r?.readingId))]);
  const unique=base=>{let id=base,n=2;while(ids.has(id))id=base+'-'+n++;ids.add(id);return id;};
  const items=new Map(shots.map(s=>[s.id,{id:s.id,status:'skip',kind:s.reading?.screen||'other',lines:[]}]));
  const rank={skip:0,saved:1,new:2,check:3};
  const say=(shot,status,line)=>{const i=items.get(shot.id);if(rank[status]>rank[i.status])i.status=status;if(status==='new')i.adds=true;if(line&&!i.lines.includes(line))i.lines.push(line);};
  const add=row=>{const full={payType:'gross',hours:null,hoursType:'unknown',miles:null,trips:null,startedAt:null,timePrecision:false,source:'csv',...row};ledger.push(full);out.ledger.push(full);return full;};
  const ordered=shots.filter(s=>s.reading&&!s.skip).sort((a,b)=>a.at-b.at),days=new Map(),weeks=new Map(),trips=[],fuel=[],odometers=[];
  const askTime=shot=>{if(shot.sure||shot.confirmed)return false;say(shot,'check','When was this taken? The file does not say. Set the time below.');items.get(shot.id).needsTime=true;return true;};
  const claimDay=(shot,platform,day,t)=>{
   if(day>dayKey(now,tz)){say(shot,'check','The date reads as '+pretty(day)+', which has not happened yet.');return;}
   const k=platform+'|'+day,c=days.get(k);if(!c)days.set(k,{platform,day,...t,shot,also:[]});
   // Two totals for one day: the later, higher one is the whole day so far.
   else if(t.amount>c.amount)days.set(k,{platform,day,...t,shot,also:[...c.also,c.shot]});else c.also.push(shot);
  };

  let near={};
  for(const shot of ordered){
   const r=shot.reading,platform=appOf(r);
   if(r.unclear&&!shot.confirmed&&r.screen!=='other'&&!(r.screen==='surge_map'&&!r.zones?.length)){say(shot,'check','Part of this picture is hard to read. Check the numbers, then tick it.');continue;}
   if(['day_total','week_total','trip_list','day_list','ride_history'].includes(r.screen)&&!platform){say(shot,'check','I could not tell which app this is from.');continue;}
   if(r.screen==='day_total'){
    if(!r.total){say(shot,'check','No day total could be read.');continue;}
    const range=/\d\s*[-\u2012-\u2015]\s*[a-z\d]/i.test(r.date||'')&&!/^\d{4}-\d{2}-\d{2}$/.test(r.date);
    if(!range&&relative(r.date)&&askTime(shot))continue;
    const start=range?weekOf(r.date,shot.at,platform,tz):null,day=range?(start&&r.selected_day?dayInWeek(r.selected_day,start):null):r.date?printedDay(r.date,shot.at,platform,tz):appDay(platform,shot.at,tz);
    if(!day){say(shot,'check','I could not tell which day this total is for.');continue;}
    claimDay(shot,platform,day,{amount:r.total.amount,trips:r.total.trips,minutes:r.total.minutes,hoursType:family(platform)==='Uber'?'online':Apps?.isDelivery(platform)?r.total.time_kind||'unknown':'active'});
   }else if(r.screen==='week_total'){
    if(!r.total){say(shot,'check','No week total could be read.');continue;}
    if(relative(r.date)&&askTime(shot))continue;
    const start=r.date?weekOf(r.date,shot.at,platform,tz):monday(appDay(platform,shot.at,tz));if(!start){say(shot,'check','I could not tell which week this is.');continue;}
    const k=platform+'|'+start,w=weeks.get(k);if(!w||r.total.amount>w.amount)weeks.set(k,{platform,start,...r.total,shot,also:w?[...w.also,w.shot]:[]});else w.also.push(shot);
   }else if(r.screen==='day_list'){
    if(!r.days?.length){say(shot,'check','No days could be read.');continue;}
    if(r.days.some(d=>relative(d.date))&&askTime(shot))continue;
    for(const d of r.days){const day=printedDay(d.date,shot.at,platform,tz);if(!day){say(shot,'check','I could not read the date of the '+money(d.amount)+' day.');continue;}if(d.amount>0||d.rides>0)claimDay(shot,platform,day,{amount:d.amount,trips:d.rides,minutes:d.minutes,miles:d.miles,hoursType:Apps?.isDelivery(platform)?'unknown':'active'});}
   }else if(r.screen==='trip_list'||r.screen==='ride_history'){
    if(!r.trips?.length){say(shot,'skip','No trips on this screen.');continue;}
    let head=r.date||null;
    // Uber's "All" filter prints no day. The newest trip is first, so the list most likely starts on
    // the last day that fits; the driver confirms it, because a day off would shift everything.
    if(/^all/i.test(head||'')){
     if(!shot.sure&&!shot.confirmed){askTime(shot);continue;}
     const first=clock(r.trips[0].time),top=appDay(platform,shot.at,tz);let guess=top;if(first&&zoned(first.h<(TURN[platform]||0)?shiftDay(top,1):top,first.h,first.m,tz)>shot.at+5*MIN)guess=shiftDay(top,-1);
     if(!shot.confirmed){say(shot,'check','This list is set to "All" days, so no date shows. I read it as '+pretty(guess)+'. Tick it if that is right, or set the date.');items.get(shot.id).guess=guess;continue;}
     head=guess;let prev=Infinity,back=0;
     for(const t of r.trips){const c=clock(t.time);if(!c)continue;const m=((c.h-(TURN[platform]||0)+24)%24)*60+c.m;if(m>prev)back++;prev=m;t._day=shiftDay(guess,-back);}
    }
    // A list scrolled past its date belongs to the same day as the one before it.
    if(!head&&near.platform===platform&&Math.abs(shot.at-near.at)<20*MIN)head=near.day;
    if(r.trips.some(t=>relative(t.date||head))&&askTime(shot))continue;
    const headDay=head?printedDay(head,shot.at,platform,tz):null;if(headDay)near={platform,at:shot.at,day:headDay};
    for(const t of r.trips){
     const c=clock(t.time);if(!c){say(shot,'check','A trip time could not be read.');continue;}
     const own=t._day||(t.date?printedDay(t.date,shot.at,platform,tz):null);let day=own||headDay||appDay(platform,shot.at,tz);
     // Uber lists after-midnight trips under the day they count toward; the clock is a day later.
     const key=r.screen==='trip_list'&&c.h<(TURN[platform]||0)?shiftDay(day,1):day;let at=zoned(key,c.h,c.m,tz);
     // Empower lists a ride that crossed midnight under the day it ended.
     if(r.screen==='ride_history'&&c.h>=20&&at>shot.at+5*MIN&&at-24*HOUR<=shot.at)at-=24*HOUR;
     if(at>shot.at+5*MIN&&(shot.sure||at>now)){say(shot,'check','The '+t.time+' trip lands after the picture was taken, so the date looks wrong.');continue;}
     trips.push({...t,platform,at,day:TURN[platform]?appDay(platform,at,tz):day,shot});
    }
   }else if(r.screen==='fuel_receipt'){
    if(!r.fuel){say(shot,'check','I could not read the total paid for gas.');continue;}
    if(relative(r.fuel.date)&&askTime(shot))continue;
    const day=r.fuel.date?printedDay(r.fuel.date,shot.at,null,tz):dayKey(shot.at,tz);if(!day||day>dayKey(now,tz)){say(shot,'check','I could not read the date on this receipt.');continue;}
    const c=clock(r.fuel.time),near=dayKey(shot.at,tz)===day;let at=c?zoned(day,c.h,c.m,tz):near&&shot.sure?shot.at:null;
    if(c&&!c.exact&&near&&at+12*HOUR<=shot.at+5*MIN&&Math.abs(at+12*HOUR-shot.at)<Math.abs(at-shot.at)&&/[^0]\d?:/.test(r.fuel.time)&&!/^0/.test(r.fuel.time))at+=12*HOUR;
    fuel.push({day,at,...r.fuel,odometer:r.odometer||null,shot});
   }else if(r.screen==='odometer'){
    if(!r.odometer){say(shot,'check','I could not read the odometer.');continue;}
    if(askTime(shot))continue;odometers.push({at:shot.at,day:dayKey(shot.at,tz),miles:r.odometer,shot});
   }else if(r.screen==='surge_map'||r.screen==='surge_alerts'){
    if(!r.zones?.length){say(shot,'skip',r.screen==='surge_map'?'A map with no surge amounts. Nothing to log.':'No surge amounts on this screen.');continue;}
    if(askTime(shot))continue;if(!surge?.toRecord){say(shot,'check','The surge map is still loading. Try again in a moment.');continue;}
    planSurge(shot,r);
   }else say(shot,'skip','Not an earnings, trip, surge, gas or odometer picture. Nothing to log.');
  }

  function planSurge(shot,r){
   const seenAlerts=out._alerts||(out._alerts=(existing.surge||[]).filter(o=>o.platform==='empower').map(o=>({area:slug(o.area),usd:Number(o.shown_usd),at:Date.parse(o.captured_at)}))),have=out._surge||(out._surge=new Set((existing.surge||[]).map(o=>o.platform+'|'+Math.floor(Date.parse(o.captured_at)/MIN)+'|'+slug(o.area))));
   // Two amounts beside one place name in one picture are two readings; the strongest keeps the plain name.
   const alerts=r.app==='empower'||r.screen==='surge_alerts',names=new Map();let zones=r.zones.slice().sort((a,b)=>b.usd-a.usd);
   if(!alerts)zones=zones.map(z=>{const k=slug(z.place),n=(names.get(k)||0)+1;names.set(k,n);return n>1?{...z,place:z.place+' ('+n+')'}:z;});
   const record=surge.toRecord({app:alerts?'empower':'uber',zones},{capturedAt:shot.at,market:surge.market||'Baltimore metro',gaz:surge.gaz,via:'ai',now});
   const rows=record?surge.cloudRows(record):[],fresh=rows.filter(o=>{const k=o.platform+'|'+Math.floor(Date.parse(o.captured_at)/MIN)+'|'+slug(o.area),at=Date.parse(o.captured_at);
    // "2h ago" is only right to the hour, so the same alert seen in the next picture is one alert.
    if(have.has(k)||alerts&&seenAlerts.some(x=>x.area===slug(o.area)&&x.usd===Number(o.shown_usd)&&Math.abs(x.at-at)<=75*MIN))return false;have.add(k);if(alerts)seenAlerts.push({area:slug(o.area),usd:Number(o.shown_usd),at});return true;});
   const lost=Math.max(0,r.zones.length-rows.length),list=rows=>rows.map(o=>o.area+' +$'+(Number.isInteger(Number(o.shown_usd))?o.shown_usd:Number(o.shown_usd).toFixed(2))+(o.kind==='active_hour'?'/hr':'')).join(', ');
   if(fresh.length){out.surge.push({record,rows:fresh});say(shot,'new','Surge at '+clockText(shot.at,tz)+' '+pretty(dayKey(shot.at,tz))+': '+list(fresh)+'.');}
   else if(rows.length)say(shot,'saved','These surge amounts are already saved.');
   if(lost)say(shot,rows.length?'saved':'check',plural(lost,'surge amount')+' could not be placed on the map, so '+(lost===1?'it was':'they were')+' left out.');
  }

  // Trips: the same app and minute with the same pay (or the same length and miles) is the same trip.
  const timed=(existing.trips||[]).filter(t=>Number.isFinite(Date.parse(t?.request_time))),known=[...timed.map(t=>({platform:t.platform,at:Date.parse(t.request_time),amount:num(t.fare),minutes:num(t.trip_time),miles:num(t.trip_distance)})),
   ...gross.filter(r=>r.timePrecision&&Number.isFinite(Date.parse(r.startedAt))).map(r=>({platform:r.platform,at:Date.parse(r.startedAt),amount:num(r.earnings),minutes:null,miles:num(r.miles)}))];
  const byMinute=new Map();for(const t of known){const k=family(t.platform)+'|'+Math.floor(t.at/MIN);(byMinute.get(k)||byMinute.set(k,[]).get(k)).push(t);}
  const freshTrips=[];
  for(const t of trips){
   if(t.kind==='canceled'&&!t.amount){say(t.shot,'saved');continue;}
   const k=family(t.platform)+'|'+Math.floor(t.at/MIN),here=byMinute.get(k)||[];
   const twin=here.find(x=>same(x.amount,t.amount))||here.find(x=>t.minutes>0&&t.miles>0&&x.miles!==null&&Math.abs(x.miles-t.miles)<.02&&(x.minutes===null||Math.abs(x.minutes-t.minutes)<.2));
   if(twin){say(t.shot,'saved');if(!same(twin.amount,t.amount)&&t.amount>twin.amount)say(t.shot,'saved','The '+t.time+' trip now shows '+money(t.amount)+', up from '+money(twin.amount)+'. The day total screen adds the difference.');continue;}
   (byMinute.get(k)||byMinute.set(k,[]).get(k)).push(t);freshTrips.push(t);
  }
  const itemized=new Map(),bump=(platform,day,a)=>{const k=family(platform)+'|'+day;itemized.set(k,r2((itemized.get(k)||0)+a));};
  for(const t of known.slice(0,timed.length))bump(t.platform,appDay(t.platform,t.at,tz),t.amount||0);
  for(const r of gross)if(r.timePrecision&&Number.isFinite(Date.parse(r.startedAt))&&!timed.some(t=>t.platform===r.platform&&Math.floor(Date.parse(t.request_time)/MIN)===Math.floor(Date.parse(r.startedAt)/MIN)&&same(num(t.fare),num(r.earnings))))bump(r.platform,ledgerDay(r,tz),num(r.earnings));
  for(const t of freshTrips)bump(t.platform,t.day,t.amount);

  const weekRow=(platform,day)=>ledger.find(r=>family(r.platform)===family(platform)&&weekRowStart(r)===monday(day));
  const rowsOf=(platform,day)=>ledger.filter(r=>family(r.platform)===family(platform)&&!weekRowStart(r)&&ledgerDay(r,tz)===day);
  // Trips are always kept as detail. They become earnings only for a day with no total yet.
  const tripDays=new Map();for(const t of freshTrips){const k=t.platform+'|'+t.day;(tripDays.get(k)||tripDays.set(k,[]).get(k)).push(t);}
  for(const [k,list] of tripDays){
   const [platform,day]=k.split('|'),total=days.has(k)||!!weekRow(platform,day)||rowsOf(platform,day).some(r=>!r.timePrecision&&num(r.earnings)>0);
   for(const t of list){
    const p=parts(t.at,tz),base='screenshot-'+slug(platform)+'-'+day.replace(/-/g,'')+'-'+pad(p.h)+pad(p.m),iso=new Date(t.at).toISOString(),extra=t.kind==='canceled'?'-cancel':t.kind==='other'?'-'+slug(t.label||'extra'):'';
    const id=unique(base+extra),fees=t.shot.reading.screen==='ride_history';
    if(t.kind==='trip')out.trips.push({record_id:id,platform,source:'screenshot',status:'completed',market,request_time:iso,fare:t.amount,surge:t.surge??null,trip_time:t.minutes,trip_distance:t.miles,completeness:t.minutes===null||t.miles===null?'partial':'complete',confidence:t.minutes===null||t.miles===null?.7:.9,time_basis:'time shown in the app list',
     source_note:'Read by Home Base AI from the driver\'s '+platform+' screenshot'+(fees?'; pay after the app\'s fee':'')+'; '+platform+' day '+day});
    if(!total)add({id,platform,date:day,startedAt:iso,timePrecision:true,earnings:t.amount,hours:t.kind==='trip'&&t.minutes?Math.round(t.minutes/60*1e4)/1e4:null,hoursType:t.kind==='trip'&&t.minutes?'active':'unknown',miles:t.kind==='trip'?t.miles:null,trips:t.kind==='trip'?1:0,filename:'Home Base AI: '+platform+' trip list screenshot'+(t.kind==='canceled'?', cancellation fee':t.kind==='other'?', '+t.label:'')});
   }
   const byShot=new Map();for(const t of list)(byShot.get(t.shot)||byShot.set(t.shot,[]).get(t.shot)).push(t);
   for(const [shot,l] of byShot)say(shot,'new',plural(l.length,l.some(t=>t.kind!=='trip')?'new line':'new trip')+' on '+pretty(day)+' ('+platform+'), '+money(l.reduce((s,t)=>s+t.amount,0))+(total?'. Kept as trip detail; the day is counted once.':'.'));
   // Uber only: its trip pay is the same money as its day total. Empower's list is after fees.
   if(total&&family(platform)==='Uber'&&!days.has(k)&&!weekRow(platform,day)){const got=sums(rowsOf(platform,day)).amount,all=itemized.get(family(platform)+'|'+day)||0;if(all-got>.005)days.set(k,{platform,day,amount:all,trips:null,minutes:null,hoursType:'unknown',shot:list[0].shot,also:[],fromTrips:true});}
  }
  for(const t of trips){const i=items.get(t.shot.id);if(i.status==='saved'&&!i.lines.length)i.lines.push('These trips are already saved.');}

  // Day totals: only the part not logged yet is added, as its own row.
  for(const c of [...days.values()].sort((a,b)=>a.day.localeCompare(b.day))){
   const label=c.platform+' '+pretty(c.day),rows=rowsOf(c.platform,c.day),got=sums(rows),week=weekRow(c.platform,c.day),tell=(status,line)=>{say(c.shot,status,line);for(const s of c.also)say(s,'saved',label+' is covered by a later screenshot in this batch.');};
   if(week){tell('saved',label+' '+money(c.amount)+': already inside the week total you saved for '+pretty(monday(c.day))+' to '+pretty(shiftDay(monday(c.day),6))+'.');continue;}
   const left=r2(c.amount-got.amount),ymd=c.day.replace(/-/g,''),base='screenshot-'+slug(c.platform)+'-day-'+ymd,hours=num(c.minutes)>0?Math.round(c.minutes/60*1e4)/1e4:null;
   if(!rows.some(r=>num(r.earnings))){if(c.amount>0||c.trips>0){add({id:unique(base),platform:c.platform,date:c.day,earnings:c.amount,trips:c.trips,hours,hoursType:hours?c.hoursType:'unknown',miles:num(c.miles),filename:'Home Base AI: '+c.platform+' day total screenshot'});tell('new',label+': '+money(c.amount)+(c.trips!==null?', '+plural(c.trips,'trip'):'')+(hours?', '+Math.floor(c.minutes/60)+'h '+Math.round(c.minutes%60)+'m '+c.hoursType:'')+'.');}else tell('saved',label+': nothing earned.');continue;}
   if(Math.abs(left)<.005){tell('saved',label+' '+money(c.amount)+': matches what is saved.');continue;}
   if(left<0){tell('saved',label+' '+money(c.amount)+' is less than the '+money(got.amount)+' already saved, so it looks like an earlier picture. Nothing changed.');continue;}
   const moreTrips=c.trips!==null&&got.tripsKnown&&c.trips>=got.trips?c.trips-got.trips:null,moreHours=hours&&got.online&&c.hoursType==='online'&&hours>got.hours?Math.round((hours-got.hours)*1e4)/1e4:null;
   add({id:unique(base+'-more'),platform:c.platform,date:c.day,earnings:left,trips:moreTrips,hours:moreHours,hoursType:moreHours?'online':'unknown',filename:'Home Base AI: '+c.platform+' '+(c.fromTrips?'trips':'day total')+' '+money(c.amount)+' less '+money(got.amount)+' already saved'});
   tell('new',label+': '+money(left)+' added to the '+money(got.amount)+' already saved, for '+money(c.amount)+'.');
  }

  // Week totals: filed once the week is over, and only for what its days do not already hold.
  for(const w of [...weeks.values()].sort((a,b)=>a.start.localeCompare(b.start))){
   const end=shiftDay(w.start,6),label=w.platform+' week '+pretty(w.start)+' to '+pretty(end),rows=ledger.filter(r=>family(r.platform)===family(w.platform)&&(weekRowStart(r)?weekRowStart(r)===w.start:(d=>d>=w.start&&d<=end)(ledgerDay(r,tz)||''))),got=sums(rows),left=r2(w.amount-got.amount);
   for(const s of w.also)say(s,'saved',label+' is covered by a later screenshot in this batch.');
   if(Math.abs(left)<.005){say(w.shot,'saved',label+' '+money(w.amount)+': matches what is saved.');continue;}
   const over=w.shot.at>=zoned(shiftDay(w.start,7),TURN[w.platform]||0,0,tz);
   if(left<0&&!over){say(w.shot,'saved',label+' '+money(w.amount)+' is less than the '+money(got.amount)+' already saved, so it looks like an earlier picture. Nothing changed.');continue;}
   if(left<0){say(w.shot,'check',label+' shows '+money(w.amount)+', but '+money(got.amount)+' is saved for those days. Nothing was changed.');continue;}
   if(!over){say(w.shot,'saved',label+' is not over yet: '+money(w.amount)+' so far, '+money(got.amount)+' saved. Add the day screens, or this screen again once the week ends.');continue;}
   const hours=num(w.minutes)>0?w.minutes/60:null,moreHours=hours&&got.online&&hours>got.hours?Math.round((hours-got.hours)*1e4)/1e4:null,open=[6,5,4,3,2,1,0].map(i=>shiftDay(w.start,i)).find(d=>!rows.some(r=>ledgerDay(r,tz)===d))||end;
   add({id:unique('screenshot-'+slug(w.platform)+'-week-'+w.start.replace(/-/g,'')),platform:w.platform,date:open,earnings:left,trips:w.trips!==null&&got.tripsKnown&&w.trips>=got.trips?w.trips-got.trips:null,hours:moreHours,hoursType:moreHours?'online':'unknown',filename:'WEEK TOTAL '+w.start+' to '+end+' '+money(w.amount)+(got.amount?' less '+money(got.amount)+' already saved':'')+' (Home Base AI, week screen)'});
   say(w.shot,'new',label+': '+money(left)+(got.amount?' not saved yet, on top of '+money(got.amount)+' already there.':(w.trips!==null?', '+plural(w.trips,'trip'):'')+'.'));
  }

  // Gas: one fill-up per receipt. An odometer photo goes with the fill-up closest to it.
  const fills=(existing.fills||[]).map(f=>({...f,_at:f.filledAt?Date.parse(f.filledAt):null})),sameFill=(f,x)=>(f._at!==null&&x.at!==null&&Math.abs(f._at-x.at)<=10*MIN&&same(f.totalCost,x.total))||(f.date===x.day&&same(f.totalCost,x.total)&&(f.gallons===null||x.gallons===null||Math.abs(f.gallons-x.gallons)<.02));
  for(const x of fuel){
   const twin=fills.find(f=>sameFill(f,x));
   if(twin){say(x.shot,'saved','This '+money(x.total)+' fill-up on '+pretty(x.day)+' is already saved.');if(x.odometer&&!twin.odometer)odometers.push({at:x.at??x.shot.at,day:x.day,miles:x.odometer,shot:x.shot});continue;}
   const p=x.at===null?null:parts(x.at,tz),fill={fillId:unique('fill-'+x.day.replace(/-/g,'')+(p?'-'+pad(p.h)+pad(p.m):'')),date:x.day,filledAt:x.at===null?null:new Date(x.at).toISOString(),timeNote:null,gallons:x.gallons,totalCost:x.total,pricePerGallon:x.price??(x.gallons?Math.round(x.total/x.gallons*1000)/1000:null),odometer:x.odometer,fullTank:x.full!==false,personal:x.personal===true,source:'screenshot',note:'Read by Home Base AI from the receipt'};
   out.fills.push(fill);fills.push(Object.assign(Object.create(fill),{_at:x.at,_new:fill}));say(x.shot,'new','Gas on '+pretty(x.day)+(x.at!==null?' at '+clockText(x.at,tz):'')+': '+money(x.total)+(x.gallons?' for '+x.gallons+' gallons':'')+'.');
  }
  // Miles log: a reading with no fill-up beside it is kept on its own. existing.odometers is null
  // while the server has no miles log yet; then a reading can only go with a fill-up.
  const milesLog=Array.isArray(existing.odometers),when=f=>f._at??zoned(f.date,12,0,tz),workDay=ms=>appDay('Uber',ms,tz),
   marks=[...fills.filter(f=>f.odometer).map(f=>({at:when(f),miles:f.odometer,noTime:f._at===null&&f.date})),...(existing.odometers||[]).map(o=>({at:Date.parse(o.readAt),miles:num(o.odometer)}))].filter(m=>Number.isFinite(m.at)&&m.miles>0);
  const misfit=(at,miles)=>{
   // A fill-up with only a date cannot say which came first that day.
   const known=marks.filter(m=>m.noTime!==dayKey(at,tz)),before=known.filter(m=>m.at<=at).sort((a,b)=>b.at-a.at)[0],after=known.filter(m=>m.at>at).sort((a,b)=>a.at-b.at)[0],most=(a,b)=>1200*Math.max(1,Math.ceil((b-a)/(24*HOUR)));
   return!!((before&&(miles<before.miles||miles-before.miles>most(before.at,at)))||(after&&(miles>after.miles||after.miles-miles>most(at,after.at))));
  };
  for(const o of odometers.sort((a,b)=>a.at-b.at)){
   const name='Odometer '+o.miles.toLocaleString('en-US');
   // Parked at the same number overnight, it is both yesterday's last reading and today's first.
   if(marks.some(m=>m.miles===o.miles&&(!milesLog||workDay(m.at)===workDay(o.at)))){say(o.shot,'saved',name+' is already saved.');continue;}
   // With a miles log, only a photo taken right at the pump goes with the fill-up.
   const alone=odometers.filter(x=>x.day===o.day).length===1,near=fills.filter(f=>!f.odometer&&(f._at!==null?Math.abs(f._at-o.at)<=(milesLog?30:90)*MIN:f.date===o.day&&(!milesLog||alone))).sort((a,b)=>Math.abs(when(a)-o.at)-Math.abs(when(b)-o.at))[0];
   if(!near&&!milesLog){say(o.shot,'check',name+': no gas fill-up near this time to put it with. Add the receipt in the same batch.');continue;}
   if(misfit(near?when(near):o.at,o.miles)&&!(o.shot.confirmed&&!near)){say(o.shot,'check',name+' does not fit between your other readings. Check the number.'+(near?'':' If it is right, for example in another car, tick it.'));continue;}
   marks.push({at:near?when(near):o.at,miles:o.miles});
   if(near){if(near._new)near._new.odometer=o.miles;else{const {_at,...f}=near;out.fillUpdates.push({...f,odometer:o.miles});}
    near.odometer=o.miles;say(o.shot,'new',name+' added to the '+pretty(near.date)+' fill-up.');continue;}
   const p=parts(o.at,tz);out.odometers.push({readingId:unique('odo-'+p.key.replace(/-/g,'')+'-'+pad(p.h)+pad(p.m)),readAt:new Date(o.at).toISOString(),odometer:o.miles,source:'screenshot'});
   const others=marks.filter(m=>workDay(m.at)===workDay(o.at)&&m.miles<=o.miles).map(m=>m.miles),driven=o.miles-Math.min(...others);
   say(o.shot,'new',name+' at '+clockText(o.at,tz)+' '+pretty(p.key)+(driven>0?': '+plural(driven,'mile')+' driven that day so far.':odometers.some(x=>x.miles>o.miles&&workDay(x.at)===workDay(o.at))?'.':'. Take one more when you finish, and the miles in between are your shift.'));
  }
  delete out._surge;delete out._alerts;out.items=shots.map(s=>{const i=items.get(s.id);if(s.skip)return{...i,status:'off',lines:['Left out.']};if(!s.reading)return{...i,status:'failed',lines:[s.error||'Not read yet.']};if(!i.lines.length)i.lines.push(i.status==='saved'?'Already saved.':'Nothing to log.');return i;});
  out.counts={earnings:out.ledger.length,trips:out.trips.length,fills:out.fills.length,odometers:out.fillUpdates.length+out.odometers.length,surge:out.surge.reduce((n,s)=>n+s.rows.length,0),added:r2(out.ledger.reduce((s,r)=>s+r.earnings,0))};
  return out;
 }
 function summary(plan){
  const c=plan.counts,bits=[];if(c.earnings)bits.push(money(c.added)+' in earnings');if(c.trips)bits.push(plural(c.trips,'trip'));if(c.surge)bits.push(plural(c.surge,'surge reading'));if(c.fills)bits.push(plural(c.fills,'gas fill-up'));if(c.odometers)bits.push(plural(c.odometers,'odometer reading'));
  const already=plan.items.filter(i=>i.status==='saved').length,check=plan.items.filter(i=>i.status==='check').length;
  return(bits.length?'New: '+bits.join(', ')+'.':'Nothing new to add.')+(already?' '+plural(already,'picture')+' already covered.':'')+(check?' '+plural(check,'picture')+' to check.':'');
 }
 // The phone's own free reader (used when today's AI readings are gone) in the same shape.
 function phoneReading(text,parse,alerts){
  const zones=alerts?.(text)||[];if(zones.length)return{app:'empower',screen:'surge_alerts',clock:null,date:null,unclear:false,zones:zones.map(z=>({...z,lat:null,lon:null}))};
  const p=parse(text),app=slug(p.platform||'other');
  if(p.trips?.length)return{app,screen:'trip_list',clock:null,date:p.date||null,unclear:p.trips.some(t=>t.fare===null),trips:p.trips.filter(t=>t.fare!==null).map(t=>({kind:t.canceled?'canceled':'trip',date:null,time:t.time,amount:t.fare,minutes:t.minutes,miles:t.miles,surge:t.surge,tip:null}))};
  if(p.dayTotal>0&&p.date)return{app,screen:'day_total',clock:null,date:p.date,selected_day:null,unclear:true,total:{amount:p.dayTotal,trips:null,minutes:null}};
  return null;
 }

 // ---------- the phone screen ----------
 const LOG='homeBaseShotLog',read=(k,f)=>{try{return JSON.parse(localStorage.getItem(k))??f;}catch{return f;}},write=(k,v)=>localStorage.setItem(k,JSON.stringify(v));
 const LIMIT_CODES=['daily_images_used_up','daily_messages_used_up','monthly_messages_used_up','free_pool_used_up','plan_required'];
 const backend=()=>window.HomeBaseAccounts?.backend,zone=()=>{try{return typeof marketTimeZone==='string'&&marketTimeZone?marketTimeZone:TZ;}catch{return TZ;}};
 let busy=false;
 async function fingerprint(buffer){try{const d=await crypto.subtle.digest('SHA-256',buffer);return[...new Uint8Array(d)].slice(0,16).map(x=>x.toString(16).padStart(2,'0')).join('');}catch{return null;}}
 function shrink(file,max=1600){return new Promise((ok,bad)=>{const url=URL.createObjectURL(file),img=new Image();img.onload=()=>{try{const k=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.naturalWidth*k));c.height=Math.max(1,Math.round(img.naturalHeight*k));c.getContext('2d').drawImage(img,0,0,c.width,c.height);ok(c.toDataURL('image/jpeg',.88));}catch(e){bad(e);}finally{URL.revokeObjectURL(url);}};img.onerror=()=>{URL.revokeObjectURL(url);bad(Error('That picture could not be opened.'));};img.src=url;});}
 async function savedRecords(b){
  const all=[];for(let offset=0;;offset+=500){const page=await b.listEarnings({offset});all.push(...page);if(page.length<500)break;}
  // An older server has no miles log: readings stays null and odometer photos go with fill-ups only.
  const [trips,fills,surge,miles]=await Promise.all([b.listDispatchTrips(),b.listFuelFills(),b.listSurgeObservations?.()||[],b.evaluateDispatch?.({operation:'miles',action:'list'}).catch(()=>null)]);
  const union=(cloud,phone,key)=>{const m=new Map(cloud.map(r=>[String(r[key]),r]));for(const r of phone)if(r?.[key]&&!m.has(String(r[key])))m.set(String(r[key]),r);return[...m.values()];};
  return{ledger:union(all,read('homeBaseLedger',[]),'id'),trips:union(trips,read('homeBaseTripRows',[]),'record_id'),fills,surge,odometers:Array.isArray(miles?.readings)?miles.readings:null};
 }
 function surgeTools(){const S=window.HomeBaseSurgeUpload,H=window.HomeBaseDemandHistory;if(!S?.toRecord||!H?.observationRows)return null;return{toRecord:S.toRecord,cloudRows:S.cloudRows,gaz:S.gazetteer(H.observationRows()),market:window.HomeBaseCopilot?.liveContext?.()?.market||'Baltimore metro'};}
 const planOf=(shots,records)=>planBatch(shots,records,{tz:zone(),surge:surgeTools()});

 async function readOne(shot,state){
  const b=backend();
  if(!state.phoneOnly)for(let attempt=0;;attempt++){
   try{const r=await b.evaluateDispatch({operation:'agent',task:'read-screenshot',market:window.HomeBaseCopilot?.liveContext?.()?.market||'Baltimore metro',attachments:[{dataUrl:await shrink(shot.file)}]});
    if(!r?.reading)throw Object.assign(Error('Reading screenshots is not switched on yet. Try again later.'),{code:'not_ready'});shot.reading=r.reading;shot.via='ai';return;}
   catch(error){
    if(LIMIT_CODES.includes(error?.code)){state.phoneOnly=true;state.limit=error.message;break;}
    if(['sign_in','email_unconfirmed','not_ready','ai_not_configured','ai_no_credit'].includes(error?.code)){state.stop=error.message;shot.error=error.message;return;}
    if(attempt<1&&error?.code!=='bad_image'){await new Promise(r=>setTimeout(r,1500));continue;}
    shot.error=error?.message||'This picture could not be read.';return;
   }
  }
  // One at a time on the phone: its reader is a single worker.
  state.queue=(state.queue||Promise.resolve()).then(async()=>{const ai=window.HomeBaseInternalAI;try{const text=await ai._readText(shot.file);shot.reading=phoneReading(text,t=>ai.parseScreenshotText(t,{now:new Date(shot.at)}),window.HomeBaseSurgeUpload?.parseEmpowerAlerts);shot.via='phone';if(!shot.reading)shot.error='Waiting for tomorrow\'s AI readings.';}catch{shot.error='Waiting for tomorrow\'s AI readings.';}});
  await state.queue;
 }

 // The clock printed on the screenshot settles a file date the picture itself does not confirm.
 function settleTime(s){if(s.sure)return;if(clockAgrees(s.reading?.clock,s.at,zone()))s.sure=true;else if(s.reading?.clock){const t=window.HomeBaseSurgeUpload?.clockToTime?.(s.reading.clock,s.at);if(Number.isFinite(t))s.at=t;}}

 // Pictures Home Base AI already read on the server (the driver's Dropbox folder). Same check list,
 // same rules, same Save. rows: [{id,name,modified_at,taken_local,reading}]. previews(show) may call
 // show(id,dataUrl) later. Returns null when the driver cancels, else {text, filed:[ids]}.
 async function openRead(rows){
  const b=backend(),me=await b.getUser();if(!me?.id||me.is_anonymous)throw Error('Sign in to check your screenshots.');
  let records;try{records=await savedRecords(b);}catch{throw Error('Your saved records could not be loaded, so nothing was added. Check your connection and try again.');}
  const shots=rows.filter(r=>r?.reading).slice(0,MAX_FILES).map(r=>({id:String(r.id).replace(/[^a-zA-Z0-9-]/g,''),name:r.name,reading:r.reading,via:'ai',...captureTime({taken:r.taken_local,name:r.name,lastModified:Date.parse(r.modified_at),tz:zone()})}));
  shots.forEach(settleTime);return{me,records,shots};
 }
 // Everything the rules are sure about; a picture with anything to check is left out whole, and the
 // rest is worked out again without it.
 function sureOnly(shots,plan){let list=shots.slice();for(;;){const p=plan(list),clear=list.filter((s,i)=>p.items[i].status!=='check'&&p.items[i].status!=='failed');if(clear.length===list.length)return{shots:list,plan:p};list=clear;}}
 // Saves the clear pictures without asking and leaves the others for the driver to check.
 async function fileSure(rows){
  if(busy)return null;busy=true;
  try{
   const {me,records,shots}=await openRead(rows),sure=sureOnly(shots,list=>planOf(list,records));if(!sure.shots.length)return{text:'',filed:[],added:false};
   const text=await save(sure.shots,me);return{text,filed:sure.shots.filter(s=>s.filed).map(s=>s.id),added:text.startsWith('Saved:')};
  }finally{busy=false;}
 }
 async function reviewRead(rows,{head='',previews=null}={}){
  if(busy)throw Error('Still working on the last batch.');busy=true;
  try{
   const {me,records,shots}=await openRead(rows);
   if(!shots.length)return null;
   const text=await review(shots,records,head,me,previews);
   return text===null?null:{text,filed:shots.filter(s=>s.filed||s.skip).map(s=>s.id)};
  }finally{busy=false;}
 }

 async function add(files,{status=()=>{}}={}){
  if(busy)return null;const picked=[...(files||[])].filter(f=>/^image\//.test(f.type)||/\.(png|jpe?g|webp|heic)$/i.test(f.name||''));if(!picked.length)return null;
  busy=true;const thumbs=[];
  try{
   const b=backend();let me=null;try{me=await b?.getUser?.();}catch{}
   if(!me?.id||me.is_anonymous)throw Error('Sign in to add screenshots, so they are filed to your own records.');
   status('Checking what is already saved…');
   let records;try{records=await savedRecords(b);}catch{throw Error('Your saved records could not be loaded, so nothing was added. Check your connection and try again.');}
   const log=read(LOG,{}),done=log.owner===me.id?log.files||{}:{},shots=[],seen=new Set();let repeats=0;
   for(const [i,file] of picked.slice(0,MAX_FILES).entries()){
    const buffer=await file.arrayBuffer(),hash=await fingerprint(buffer);
    if(hash&&(done[hash]||seen.has(hash))){repeats++;continue;}if(hash)seen.add(hash);
    shots.push({id:'s'+i,file,hash,name:file.name,...captureTime({buffer,name:file.name,lastModified:file.lastModified,tz:zone()})});
   }
   const extra=picked.length-MAX_FILES,head=[repeats?plural(repeats,'picture')+' you already added '+(repeats===1?'was':'were')+' skipped.':'',extra>0?'Only the first '+MAX_FILES+' were taken. Add the other '+extra+' next.':''].filter(Boolean).join(' ');
   if(!shots.length){status(head||'Nothing to add.');return null;}
   const state={},next=shots.slice();let finished=0;status('Reading 0 of '+shots.length+'…');
   await Promise.all([0,1,2].map(async()=>{while(next.length&&!state.stop){const s=next.shift();await readOne(s,state);status('Reading '+(++finished)+' of '+shots.length+'…');}}));
   if(state.stop&&!shots.some(s=>s.reading))throw Error(state.stop);
   for(const s of shots){settleTime(s);try{s.thumb=URL.createObjectURL(s.file);thumbs.push(s.thumb);}catch{}}
   status('');window.HomeBaseInternalAI?.refreshEntitlement?.();
   const result=await review(shots,records,[head,state.limit?state.limit+' The rest were read on this phone where it could.':''].filter(Boolean).join(' '),me);
   status(result||'Nothing was saved.');return result;
  }finally{busy=false;for(const t of thumbs)URL.revokeObjectURL(t);}
 }

 const FIELDS={day_total:s=>[['date','Date','date',s.reading.date],['total.amount','Total $','number',s.reading.total?.amount],['total.trips','Trips','number',s.reading.total?.trips],['total.minutes','Minutes online','number',s.reading.total?.minutes]],
  week_total:s=>[['total.amount','Week total $','number',s.reading.total?.amount],['total.trips','Trips','number',s.reading.total?.trips]],
  fuel_receipt:s=>[['fuel.date','Date','date',s.reading.fuel?.date],['fuel.total','Paid $','number',s.reading.fuel?.total],['fuel.gallons','Gallons','number',s.reading.fuel?.gallons],['odometer','Odometer','number',s.reading.odometer],['fuel.personal','Personal','check',s.reading.fuel?.personal]],
  odometer:s=>[['odometer','Odometer','number',s.reading.odometer]],
  trip_list:s=>[['date','Date','date',s.reading.date],...s.reading.trips.map((t,i)=>['trips.'+i+'.amount',t.time+' $','number',t.amount])],
  ride_history:s=>s.reading.trips.map((t,i)=>['trips.'+i+'.amount',(t.date||'')+' '+t.time+' $','number',t.amount]),
  day_list:s=>s.reading.days.map((d,i)=>['days.'+i+'.amount',d.date+' $','number',d.amount]),
  surge_map:s=>s.reading.zones.map((z,i)=>['zones.'+i+'.usd',z.place+' $','number',z.usd]),surge_alerts:s=>s.reading.zones.map((z,i)=>['zones.'+i+'.usd',z.place+' $','number',z.usd])};
 function change(shot,path,value){
  const keys=path.split('.'),r=shot.reading;let at=r;for(const k of keys.slice(0,-1)){if(at[k]===null||at[k]===undefined)at[k]={amount:null,trips:null,minutes:null,total:null,gallons:null};at=at[k];}at[keys.at(-1)]=value;
  if(path==='date'){r.selected_day=null;for(const t of r.trips||[])delete t._day;}
  // A cleared pay box means "leave this one out".
  if(value===null&&/^(trips|days|zones)\./.test(path))r[keys[0]].splice(+keys[1],1);
  if((path==='total.amount'||path==='fuel.total')&&value===null)r[keys[0]]=null;shot.confirmed=true;
 }
 const TITLE={day_total:'Day total',week_total:'Week total',trip_list:'Trip list',day_list:'Daily list',ride_history:'Ride history',surge_map:'Surge map',surge_alerts:'Surge alerts',fuel_receipt:'Gas receipt',odometer:'Odometer',other:'Other picture'};
 const BADGE={new:'NEW',saved:'ALREADY SAVED',check:'CHECK',skip:'NOTHING TO LOG',failed:'NOT READ',off:'LEFT OUT'};
 const localInput=(ms,tz)=>{const p=parts(ms,tz);return p.key+'T'+pad(p.h)+':'+pad(p.m);};
 const STYLE='#hbShotsReview .hb-shot{display:grid;grid-template-columns:44px 1fr;gap:10px;padding:10px 0;border-top:1px solid rgba(91,145,178,.3)}#hbShotsReview .hb-shot img{width:44px;height:78px;object-fit:cover;border-radius:6px;background:#061018}#hbShotsReview .hb-shot p{margin:4px 0;font-size:.74rem;line-height:1.4}#hbShotsReview .hb-shot-top{display:flex;align-items:center;gap:8px;font-size:.74rem}#hbShotsReview .hb-shot-top b{flex:1}#hbShotsReview .hb-tag{font-size:.56rem;letter-spacing:.06em;padding:3px 6px;border-radius:6px;border:1px solid rgba(91,145,178,.5)}#hbShotsReview .hb-tag.new{border-color:#35d39a;color:#35d39a}#hbShotsReview .hb-tag.check,#hbShotsReview .hb-tag.failed{border-color:#ffb84d;color:#ffb84d}#hbShotsReview .hb-shot-fields{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-top:6px}#hbShotsReview .hb-shot-fields label{display:grid;gap:3px;font-size:.62rem}#hbShotsReview .hb-shot-fields input:not([type=checkbox]){width:100%;box-sizing:border-box;min-height:38px;border-radius:8px;border:1px solid rgba(91,145,178,.5);background:#061018;color:#fff;font:700 .85rem Arial,sans-serif;padding:6px 8px}#hbShotsReview button.hb-shot-fix{background:none;border:0;color:inherit;text-decoration:underline;font-size:.68rem;padding:8px 8px 8px 0;min-height:36px}#hbShotsReview .hb-shot-list{max-height:56vh;overflow:auto}';
 function review(shots,records,head,me,previews=null){
  return new Promise(resolve=>{
   document.getElementById('hbShotsReview')?.remove();
   const box=document.createElement('div'),open=new Set(),tz=zone();box.id='hbShotsReview';box.className='hb-read-review';box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-label','Check your screenshots');document.body.append(box);
   const field=(s,[path,label,type,value],guess)=>{const day=type==='date'&&guess?guess:type==='date'?(s.reading.screen==='day_total'&&s.reading.selected_day?dayInWeek(s.reading.selected_day,weekOf(s.reading.date,s.at,appOf(s.reading),tz)||'2026-01-05'):printedDay(value,s.at,appOf(s.reading),tz)):null;return'<label>'+esc(label)+(type==='check'?'<input type="checkbox" data-shot="'+s.id+'" data-path="'+path+'"'+(value?' checked':'')+'>':'<input type="'+(type==='date'?'date':'text')+'"'+(type==='number'?' inputmode="decimal"':'')+' data-shot="'+s.id+'" data-path="'+path+'" value="'+esc(type==='date'?day||'':value??'')+'">')+'</label>';};
   const draw=()=>{
    const plan=planOf(shots,records),order={check:0,failed:1,new:2,saved:3,skip:4,off:5},rows=plan.items.map((item,i)=>({item,shot:shots[i]})).sort((a,b)=>order[a.item.status]-order[b.item.status]),top=box.querySelector('.hb-shot-list')?.scrollTop||0;
    box.innerHTML='<style>'+STYLE+'</style><div class="hb-read-card"><h3>Check your screenshots</h3><p class="hb-read-note" role="status">'+esc(summary(plan))+(head?' '+esc(head):'')+' Nothing is saved until you tap Save.</p><div class="hb-shot-list">'+rows.map(({item,shot:s})=>{
     const fields=s.reading&&!s.skip?(FIELDS[s.reading.screen]?.(s)||[]):[],show=open.has(s.id)||item.needsTime||item.guess;
     return'<div class="hb-shot">'+(s.thumb?'<img alt="" src="'+s.thumb+'">':'<span data-thumb="'+s.id+'"></span>')+'<div><div class="hb-shot-top"><input type="checkbox" data-on="'+s.id+'" aria-label="Include '+esc(TITLE[item.kind])+'"'+(s.skip||item.status==='check'&&!item.adds||!s.reading?'':' checked')+(s.reading?'':' disabled')+'><b>'+esc((appOf(s.reading)?appOf(s.reading)+' ':'')+(TITLE[item.kind]||'Picture').toLowerCase().replace(/^./,c=>appOf(s.reading)?c:c.toUpperCase()))+'</b><span class="hb-tag '+item.status+'">'+BADGE[item.status]+'</span></div>'+item.lines.map(l=>'<p>'+esc(l)+'</p>').join('')+
      (show?'<div class="hb-shot-fields"><label>Picture taken<input type="datetime-local" data-time="'+s.id+'" value="'+localInput(s.at,tz)+'"></label>'+fields.map(f=>field(s,f,item.guess)).join('')+'</div>':fields.length?'<button type="button" class="hb-shot-fix" data-fix="'+s.id+'">Fix a number</button>':'')+'</div></div>';}).join('')+
     '</div><div class="hb-read-actions"><button type="button" id="hbShotsCancel">Cancel</button><button type="button" id="hbShotsSave" class="primary-action"'+(plan.items.some(i=>i.adds||['saved','skip'].includes(i.status))?'':' disabled')+'>'+(plan.counts.earnings+plan.counts.trips+plan.counts.fills+plan.counts.odometers+plan.counts.surge?'Save':'Done')+'</button></div></div>';
    const list=box.querySelector('.hb-shot-list');list.scrollTop=top;
    const shotOf=id=>shots.find(s=>s.id===id);
    // Ticking a picture that needs a check says the driver has looked and it is right.
    box.querySelectorAll('[data-on]').forEach(el=>el.onchange=()=>{const s=shotOf(el.dataset.on);s.skip=!el.checked;if(el.checked)s.confirmed=true;draw();});
    box.querySelectorAll('[data-fix]').forEach(el=>el.onclick=()=>{open.add(el.dataset.fix);draw();});
    box.querySelectorAll('[data-time]').forEach(el=>el.onchange=()=>{const m=/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(el.value);if(m){const s=shotOf(el.dataset.time);s.at=zoned(m[1],+m[2],+m[3],tz);s.confirmed=true;open.add(s.id);draw();}});
    box.querySelectorAll('[data-path]').forEach(el=>el.onchange=()=>{const s=shotOf(el.dataset.shot),v=el.type==='checkbox'?el.checked:el.type==='date'?el.value||null:num(el.value.trim().replace(/[$,]/g,''));if(el.type==='text'&&v!==null&&v<0)return draw();open.add(s.id);change(s,el.dataset.path,v);draw();});
    box.querySelector('#hbShotsCancel').onclick=()=>{box.remove();resolve(null);};
    box.querySelector('#hbShotsSave').onclick=async event=>{event.target.disabled=true;event.target.textContent='Saving…';
     try{const text=await save(shots,me);box.remove();resolve(text);}catch(error){draw();const n=box.querySelector('.hb-read-note');n.textContent=error.message||'That could not be saved. Try again.';}};
   };
   draw();
   // Late pictures drop into place without redrawing, so a number being typed is not lost.
   previews?.((id,src)=>{const s=shots.find(x=>x.id===id);if(!s||!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(src||''))return;s.thumb=src;const slot=box.querySelector('[data-thumb="'+s.id+'"]');if(slot){const img=new Image();img.alt='';img.src=src;slot.replaceWith(img);}});
  });
 }

 async function save(shots,me){
  const b=backend();
  // Look again right before saving: another phone may have added something meanwhile.
  let records;try{records=await savedRecords(b);}catch{throw Error('Your saved records could not be loaded, so nothing was saved. Check your connection and tap Save again.');}
  const plan=planOf(shots,records),failed=[],attempt=async(what,run)=>{try{await run();}catch{failed.push(what);}};
  if(plan.ledger.length)await attempt('earnings',()=>b.saveEarnings(plan.ledger,{source:'csv'}));
  if(plan.trips.length)await attempt('trips',()=>b.saveDispatchTrips(plan.trips));
  const fills=[...plan.fills,...plan.fillUpdates];if(fills.length)await attempt('gas fill-ups',()=>b.saveFuelFills(fills));
  if(plan.odometers.length)await attempt('odometer readings',()=>b.evaluateDispatch({operation:'miles',action:'save',rows:plan.odometers}));
  if(plan.surge.length){await attempt('surge readings',()=>b.saveSurgeObservations(plan.surge.flatMap(s=>s.rows)));}
  if(!failed.length||failed.length<[plan.ledger,plan.trips,fills,plan.odometers,plan.surge].filter(x=>x.length).length){
   // The phone shows only what the account really holds; the rest is offered again.
   const merge=(key,id,rows)=>{const list=read(key,[]),have=new Set(list.map(r=>String(r?.[id])));write(key,[...list,...rows.filter(r=>!have.has(String(r[id])))]);};
   if(!failed.includes('earnings')&&plan.ledger.length)merge('homeBaseLedger','id',plan.ledger);
   if(!failed.includes('trips')&&plan.trips.length)merge('homeBaseTripRows','record_id',plan.trips);
   if(!failed.includes('surge readings')&&plan.surge.length)try{window.HomeBaseDemandHistory?.addDriverReadings?.(plan.surge.map(s=>s.record));const c=window.HomeBaseHeatControls;c?.setSurgeApps?.(c.getSurgeApps?.()||'both');}catch{}
   document.dispatchEvent(new Event('homebase:device-data-changed'));try{if(typeof updateEarnings==='function')updateEarnings();}catch{}
  }
  if(failed.length)throw Error('Your '+failed.join(' and ')+' could not be saved. Everything else is in. Tap Save to try those again; nothing will be added twice.');
  const log=read(LOG,{}),files=log.owner===me.id?log.files||{}:{};for(const [i,item] of plan.items.entries())if(['new','saved','skip'].includes(item.status)){shots[i].filed=true;if(shots[i].hash)files[shots[i].hash]=Date.now();}
  write(LOG,{owner:me.id,files:Object.fromEntries(Object.entries(files).sort((x,y)=>y[1]-x[1]).slice(0,4000))});
  return summary(plan).replace(/^New:/,'Saved:').replace('Nothing new to add.','Nothing new to add. Your records are up to date.');
 }

 const tracked=join=>{try{return currentApps.map(a=>a.name).join(join)||'Uber'+join+'Empower';}catch{return'Uber'+join+'Empower';}};
 function mount(rootEl){
  if(!rootEl||rootEl.querySelector('#hbShots'))return;
  const s=document.createElement('section'),st=window.HomeBaseInternalAI?.planStatus?.(),left=st&&Number.isFinite(Number(st.daily_images))?Math.max(0,Number(st.daily_images)-(Number(st.images_today)||0)):null;s.id='hbShots';s.className='workspace-section';
  s.innerHTML='<h3>ADD DRIVING SCREENSHOTS</h3><p class="earnings-data-note">Choose up to '+MAX_FILES+' at once: <bdi data-hb-apps=", ">'+esc(tracked(', '))+'</bdi>, surge maps, gas receipts and your odometer. Home Base AI skips what you already saved and shows you the list before filing anything. The pictures are not kept.'+(left!==null?' '+plural(left,'AI reading')+' left today.':'')+'</p>'+
   '<label class="csv-upload"><svg viewBox="0 0 24 24"><path d="M12 3v12M7 8l5-5 5 5M4 15v5h16v-5"/></svg><div><b>Add driving screenshots</b><span><bdi data-hb-apps=" · ">'+esc(tracked(' · '))+'</bdi> · gas · odometer</span></div><em>CHOOSE</em><input id="hbShotsInput" type="file" accept="image/*" multiple></label><p class="earnings-data-note" id="hbShotsStatus" role="status" aria-live="polite"></p>';
  // First thing on Earnings: it is what a driver does after a shift, and the screen below is long.
  const anchor=rootEl.querySelector('#hbWeeklyReport'),hero=rootEl.querySelector('.dashboard-hero');if(anchor)anchor.before(s);else if(hero)hero.after(s);else rootEl.prepend(s);
  const line=s.querySelector('#hbShotsStatus');
  s.querySelector('#hbShotsInput').onchange=async e=>{const files=[...(e.target.files||[])];e.target.value='';if(!files.length)return;if(busy){line.textContent='Still working on the last batch.';return;}
   try{const text=await add(files,{status:t=>line.textContent=t});if(text&&typeof window.renderEarningsPanel==='function'){window.renderEarningsPanel(text);const again=document.getElementById('hbShotsStatus');if(again)again.textContent=text;}}catch(error){line.textContent=error.message||'Those screenshots could not be read.';}};
 }
 if(typeof window!=='undefined'&&typeof document!=='undefined'){
  const hook=()=>{if(typeof window.renderEarningsPanel!=='function')return false;const base=window.renderEarningsPanel;window.renderEarningsPanel=function(...args){const out=base.apply(this,args);try{const el=document.getElementById('workspaceContent');if(el?.querySelector('#earningsCsv'))mount(el);}catch{}return out;};return true;};
  if(!hook())window.addEventListener('load',hook,{once:true});
 }
 return{MAX_FILES,reviewRead,fileSure,sureOnly,planBatch,summary,captureTime,clockAgrees,pictureTime,nameTime,printedDay,dayInWeek,appDay,phoneReading,add,mount};
});
