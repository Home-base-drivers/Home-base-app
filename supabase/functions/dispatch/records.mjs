// The driver's own records, for Home Base AI. The model asks for a period and a grouping; the
// server reads the rows with the driver's own sign-in (row security: nobody else's rows can
// come back) and adds them up here, so an answer quotes exact totals instead of guessing.
export const RECORDS_TOOL={name:'my_records',description:'Look up this driver\'s own saved records and get exact totals: earnings, single trips, gas fill-ups, miles driven or surge sightings. Use it for any question about their money, hours, trips, best times, areas they saw surge, gas or mileage. Ask for only the period you need; call it more than once to compare periods.',input_schema:{type:'object',additionalProperties:false,required:['what','from','to'],properties:{
 what:{type:'string',enum:['earnings','trips','fuel','miles','surge'],description:'earnings = day, week and trip money (use this for totals); trips = single rides with time, pay, minutes and miles with a rider; fuel = gas fill-ups; miles = all miles driven on a working day, from the first to the last odometer reading of that day (take trips rider_miles away from it for miles without a rider); surge = surge amounts the driver saw.'},
 from:{type:'string',description:'First day, YYYY-MM-DD.'},to:{type:'string',description:'Last day, YYYY-MM-DD.'},
 group:{type:'string',enum:['none','day','week','month','weekday','hour','platform','place'],description:'How to split the totals. hour works for trips and surge, place for surge. Weeks start on Monday.'},
 platform:{type:'string',enum:['Uber','Empower','Lyft','Uber Eats','DoorDash','Grubhub','Amazon Flex','Spark'],description:'Only this app. Leave out for all apps.'}}}};
// The delivery apps, however a file spelled them. Same names as dist/homebase-platforms.js; a test keeps them equal.
const DELIVERY=[['Uber Eats',/uber.?eats/i,'%uber%eats%'],['DoorDash',/door.?dash|\bdasher\b/i,'%door%dash%'],['Grubhub',/grub.?hub/i,'%grub%hub%'],['Amazon Flex',/amazon.?flex/i,'%amazon%flex%'],['Spark',/\bspark\b/i,'%spark%']];
export const appName=name=>DELIVERY.find(([,match])=>match.test(String(name??'')))?.[0]||name;
// The database filter for one app.
export const appFilter=name=>DELIVERY.find(([app])=>app===name)?.[2]||name;
// Delivery work typed in the app is only added to: a late tip (-tip-) joins its entry, and a removed
// entry (-void) drops out with everything that belongs to it, its hours and miles too.
export function foldEntries(rows){
 const re=/^(delivery-[a-z]+-\d{8}-[a-z0-9]+)(?:-(tip|void)(?:-[a-z0-9]+)?)?$/,gone=new Set(),bases=new Map(),out=[];
 for(const r of rows||[]){const m=re.exec(String(r?.record_id||''));if(m?.[2]==='void')gone.add(m[1]);}
 for(const r of rows||[]){const m=re.exec(String(r?.record_id||''));if(m&&!m[2]&&!gone.has(m[1])){const base={...r};bases.set(m[1],base);}}
 for(const r of rows||[]){const m=re.exec(String(r?.record_id||''));if(!m){out.push(r);continue;}if(gone.has(m[1]))continue;const base=bases.get(m[1]);if(!base){out.push(r);continue;}if(m[2])base.amount=r2((num(base.amount)||0)+(num(r.amount)||0));else out.push(base);}
 return out;
}
export const RECORD_ROUNDS=3;
// More than this in one day is a misread number or a different car.
const MAX_DAY_MILES=1200;
const MAX_ROWS=6000,MAX_GROUPS=62;
const r2=n=>Math.round(n*100)/100,num=v=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))?null:Number(v);
const DAY=/^\d{4}-\d{2}-\d{2}$/,WEEKDAYS=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const validDay=d=>DAY.test(String(d))&&!Number.isNaN(Date.parse(d+'T12:00:00Z'))&&new Date(d+'T12:00:00Z').toISOString().slice(0,10)===d;
export const shiftDay=(day,n)=>{const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
const monday=day=>shiftDay(day,-((new Date(day+'T12:00:00Z').getUTCDay()+6)%7));
export function localParts(value,timeZone){
 const at=new Date(value);if(Number.isNaN(+at))return null;
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).formatToParts(at).map(x=>[x.type,x.value]));
 return{day:`${p.year}-${p.month}-${p.day}`,hour:Number(p.hour)%24,time:`${p.hour}:${p.minute}`};
}
const hourName=h=>(h%12||12)+(h<12?' AM':' PM');

// One shape for every kind of row: the day, hour, app and place it belongs to.
function normalize(what,row,tz){
 if(what==='earnings'){const at=row.started_at&&row.time_precision?localParts(row.started_at,tz):null,day=row.local_date||at?.day;return day?{day,hour:at?.hour??null,platform:appName(row.platform),row}:null;}
 if(what==='fuel')return row.local_date?{day:row.local_date,hour:null,platform:null,row}:null;
 const at=localParts(what==='trips'?row.started_at:what==='miles'?row.read_at:row.captured_at,tz);if(!at)return null;
 // A shift that ends after midnight is one working day, which turns over at 4 AM.
 if(what==='miles')return num(row.odometer)>0?{day:at.hour<4?shiftDay(at.day,-1):at.day,hour:at.hour,time:at.time,platform:null,row}:null;
 const platform=appName(String(row.platform||'').replace(/^./,c=>c.toUpperCase()));
 return{day:at.day,hour:at.hour,time:at.time,platform,place:row.area||null,row};
}
function keyOf(item,group){
 if(group==='day')return item.day;if(group==='week')return'week of '+monday(item.day);if(group==='month')return item.day.slice(0,7);
 if(group==='weekday')return WEEKDAYS[new Date(item.day+'T12:00:00Z').getUTCDay()];
 if(group==='hour')return item.hour===null?'time not recorded':String(item.hour).padStart(2,'0');
 if(group==='platform')return item.platform||'not recorded';if(group==='place')return item.place||'not recorded';return'all';
}
const totals={
 earnings(items){
  let gross=0,payouts=0,trips=0,tripsKnown=true,online=0,onlineGross=0,active=0,unlabeled=0,miles=0;const days=new Set();
  for(const{row:r,day}of items){const a=num(r.amount)||0;if(r.pay_type==='payout'){payouts+=a;continue;}gross+=a;if(a)days.add(day);
   if(num(r.trip_count)!==null)trips+=num(r.trip_count);else if(a)tripsKnown=false;
   const h=num(r.hours);if(h>0&&r.hours_type==='online'){online+=h;onlineGross+=a;}else if(h>0&&r.hours_type==='active')active+=h;else if(h>0)unlabeled+=h;miles+=num(r.miles)||0;}
  return{gross:r2(gross),trips,...(tripsKnown?{}:{trips_note:'some rows have no trip count, so this is a minimum'}),days_worked:days.size,...(online?{online_hours:r2(online),gross_per_online_hour:r2(onlineGross/online)}:{}),...(active?{active_hours:r2(active)}:{}),...(unlabeled?{hours_not_labeled:r2(unlabeled)}:{}),...(miles?{[items.some(i=>DELIVERY.some(([app])=>app===i.platform))?'trip_and_delivery_miles':'rider_miles']:r2(miles)}:{}),...(payouts?{payouts_not_in_gross:r2(payouts)}:{})};
 },
 trips(items){
  let pay=0,minutes=0,timedPay=0,miles=0,milesPay=0,surge=0;
  for(const{row:r}of items){const n=r.normalized||{},f=num(r.gross_earnings)??num(n.fare)??0,m=num(n.trip_time),d=num(n.trip_distance);pay+=f;if(m>0){minutes+=m;timedPay+=f;}if(d>0){miles+=d;milesPay+=f;}surge+=num(n.surge)||0;}
  return{trips:items.length,pay:r2(pay),pay_per_trip:items.length?r2(pay/items.length):null,...(minutes?{rider_minutes:r2(minutes),pay_per_rider_hour:r2(timedPay/minutes*60)}:{}),...(miles?{rider_miles:r2(miles),pay_per_mile:r2(milesPay/miles)}:{}),...(surge?{surge_included:r2(surge)}:{})};
 },
 fuel(items){
  const own=items.filter(i=>!i.row.personal),personal=items.filter(i=>i.row.personal),sum=(a,k)=>a.reduce((s,i)=>s+(num(i.row[k])||0),0),priced=own.filter(i=>num(i.row.gallons)>0);
  return{fill_ups:own.length,spent:r2(sum(own,'total_cost')),gallons:r2(sum(own,'gallons')),...(priced.length?{average_price_per_gallon:Math.round(sum(priced,'total_cost')/sum(priced,'gallons')*1000)/1000}:{}),...(personal.length?{personal_fill_ups:personal.length,personal_spent:r2(sum(personal,'total_cost'))}:{})};
 },
 miles(items){
  const by=new Map();for(const i of items)(by.get(i.day)||by.set(i.day,[]).get(i.day)).push(num(i.row.odometer));
  let miles=0,days=0,single=0;for(const v of by.values()){const d=Math.max(...v)-Math.min(...v);if(v.length<2||d>MAX_DAY_MILES)single++;else{miles+=d;days++;}}
  return{miles_driven:r2(miles),days_measured:days,readings:items.length,...(single?{days_not_measured:single,days_note:'a day needs a reading at the start and at the end'}:{})};
 },
 surge(items){const v=items.map(i=>num(i.row.shown_usd)).filter(x=>x!==null);return{sightings:v.length,...(v.length?{average_usd:r2(v.reduce((a,b)=>a+b,0)/v.length),highest_usd:Math.max(...v)}:{})};}
};
// Miles per gallon between the first and last full fill with an odometer reading.
function odometerSpan(items){
 const rows=items.map(i=>i.row).sort((a,b)=>String(a.filled_at||a.local_date).localeCompare(String(b.filled_at||b.local_date))),marks=rows.flatMap((r,i)=>num(r.odometer)!==null&&r.full_tank!==false?[i]:[]);
 if(marks.length<2)return null;const a=marks[0],b=marks.at(-1),miles=num(rows[b].odometer)-num(rows[a].odometer),between=rows.slice(a+1,b+1);
 if(!(miles>0)||between.some(r=>!(num(r.gallons)>0)))return null;const gallons=between.reduce((s,r)=>s+num(r.gallons),0);
 return{from_odometer:num(rows[a].odometer),to_odometer:num(rows[b].odometer),miles:r2(miles),miles_per_gallon:r2(miles/gallons)};
}
export function summarizeRecords(what,rows,{group='none',timeZone='America/New_York',from,to,platform}={}){
 const items=(what==='earnings'?foldEntries(rows):rows||[]).map(r=>normalize(what,r,timeZone)).filter(i=>i&&(!from||i.day>=from)&&(!to||i.day<=to)&&(!platform||!i.platform||i.platform===platform));
 const out={what,from,to,...(platform?{platform}:{}),total:totals[what](items)};
 if(!items.length)return{...out,note:'No '+(what==='fuel'?'fill-ups':what==='miles'?'odometer readings':what==='surge'?'surge sightings':what)+' saved for this period. That means nothing was logged, not that it was zero.'};
 if(what==='fuel'){const span=odometerSpan(items);if(span)out.odometer=span;out.latest=items.slice().sort((a,b)=>b.day.localeCompare(a.day)).slice(0,8).map(({row:r})=>({date:r.local_date,gallons:num(r.gallons),paid:num(r.total_cost),odometer:num(r.odometer),...(r.personal?{personal:true}:{})}));}
 if(what==='trips')out.best_paid=items.slice().sort((a,b)=>(num(b.row.gross_earnings)||0)-(num(a.row.gross_earnings)||0)).slice(0,5).map(i=>({day:i.day,time:i.time,app:i.platform,pay:num(i.row.gross_earnings),minutes:num(i.row.normalized?.trip_time),miles:num(i.row.normalized?.trip_distance)}));
 if(group&&group!=='none'){
  const by=new Map();for(const i of items){const k=keyOf(i,group);(by.get(k)||by.set(k,[]).get(k)).push(i);}
  let keys=[...by.keys()].sort();if(group==='weekday')keys=[...WEEKDAYS.slice(1),WEEKDAYS[0]].filter(d=>by.has(d));if(group==='place')keys.sort((a,b)=>by.get(b).length-by.get(a).length);
  const shown=group==='place'?keys.slice(0,20):keys.slice(-MAX_GROUPS);
  out.by=shown.map(k=>({[group]:group==='hour'&&/^\d+$/.test(k)?hourName(+k):k,...totals[what](by.get(k))}));if(shown.length<keys.length)out.by_note=`showing ${shown.length} of ${keys.length}`;
 }
 return out;
}

// load(what,{from,to,platform,limit}) returns the driver's own rows. Trips and surge are stored in
// UTC, so the loader is asked for one extra day on each side and the local day decides here.
export function makeRecordLookup({load,timeZone='America/New_York'}){
 return async input=>{
  const what=input?.what,from=String(input?.from||''),to=String(input?.to||'');
  if(!totals[what])return{error:'what must be earnings, trips, fuel, miles or surge'};
  if(!validDay(from)||!validDay(to)||from>to)return{error:'from and to must be real dates, YYYY-MM-DD, first day first'};
  const platform=RECORDS_TOOL.input_schema.properties.platform.enum.includes(input.platform)?input.platform:undefined,group=RECORDS_TOOL.input_schema.properties.group.enum.includes(input.group)?input.group:'none';
  const rows=await load(what,{from:shiftDay(from,-1),to:shiftDay(to,1),platform,limit:MAX_ROWS});
  const out=summarizeRecords(what,rows,{group,timeZone,from,to,platform});
  return rows.length>=MAX_ROWS?{...out,warning:'Too many rows for one lookup, so totals may be incomplete. Ask for a shorter period.'}:out;
 };
}
// A few always-present lines, so simple questions need no lookup and the AI knows what is on file.
export async function recordSnapshot({load,timeZone='America/New_York',now=new Date()}){
 const today=localParts(now,timeZone).day,start=monday(today),rows=await load('earnings',{from:shiftDay(start,-7),to:today,limit:MAX_ROWS});
 const week=(from,to)=>{const s=summarizeRecords('earnings',rows,{timeZone,from,to,group:'platform'});return{...s.total,...(s.by?.length>1?{by_app:Object.fromEntries(s.by.map(b=>[b.platform,b.gross]))}:{})};};
 const last=rows.map(r=>r.local_date).filter(Boolean).sort().at(-1)||null;
 return{today:{date:today,...summarizeRecords('earnings',rows,{timeZone,from:today,to:today}).total},this_week:{from:start,...week(start,today)},last_week:{from:shiftDay(start,-7),to:shiftDay(start,-1),...week(shiftDay(start,-7),shiftDay(start,-1))},latest_logged_day_in_these_two_weeks:last};
}
