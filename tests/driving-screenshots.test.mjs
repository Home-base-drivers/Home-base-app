// All names, places, dates and amounts here are invented.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {cleanReading,makeScreenshotReader,durationMinutes} from '../supabase/functions/dispatch/screenshots.mjs';
import {summarizeRecords,makeRecordLookup,recordSnapshot} from '../supabase/functions/dispatch/records.mjs';
import {makeHomeBaseAgent} from '../supabase/functions/dispatch/agent.mjs';
import {makeDispatchHandler} from '../supabase/functions/dispatch/handler.mjs';
const require=createRequire(import.meta.url);
const S=require('../dist/homebase-shots.js'),U=require('../dist/homebase-surge-upload.js'),D=require('../dist/homebase-dispatch.js');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const PNG='data:image/png;base64,iVBORw0KGgo=';
const now=Date.parse('2026-06-20T16:00:00Z');
const at=t=>Date.parse(t);
let n=0;const shot=(reading,time,more={})=>({id:'p'+(++n),at:at(time),sure:true,reading,...more});
const plan=(shots,existing={},opts={})=>S.planBatch(shots,existing,{now,...opts});
const day=(amount,sel,trips=null,minutes=null,date='Jun 8 - Jun 15')=>({app:'uber',screen:'day_total',date,selected_day:sel,total:{amount,trips,minutes}});
const trip=(time,amount,minutes=10,miles=3,more={})=>({kind:'trip',date:null,time,amount,minutes,miles,surge:null,tip:null,...more});
const list=(trips,date='6/9')=>({app:'uber',screen:'trip_list',date,trips});

test('a reading keeps driving numbers and drops everything personal',()=>{
 const r=cleanReading({app:'uber',screen:'trip_list',clock:'10:15',date:'6/9',rider:'Pat Example',trips:[{kind:'trip',time:'9:04 AM',amount:12.5,minutes:18.5,miles:9.2,address:'1 Sample St',label:'Pat'},{kind:'trip',time:'Pat Example',amount:5},{kind:'other',time:'8:00 AM',amount:20,label:'20-Trip Quest for Pat'}],odometer:5});
 assert.ok(!/Pat|Sample/.test(JSON.stringify(r)));assert.equal(r.trips.length,2);assert.equal(r.trips[1].label,'Quest');assert.ok(!('odometer' in r));
 assert.equal(cleanReading({app:'uber',screen:'day_total',date:'12 Sample Street',total:{amount:'55.5',online:'4 h 20 m'}}).date,null);
 assert.deepEqual(cleanReading({app:'x',screen:'y'}),{app:'other',screen:'other',clock:null,date:null,unclear:false});
 assert.equal(cleanReading({app:'uber',screen:'day_total',total:{amount:-4}}).total,null);
 assert.deepEqual(['4 h 20 m','0h 9m','42 min','4:20',null].map(durationMinutes),[260,9,42,260,null]);
});

test('each picture goes to the vision model alone, with room to think',async()=>{
 let body;const reader=makeScreenshotReader({apiKey:'k',model:'claude-sonnet-5-5',fetchImpl:async(u,i)=>{body=JSON.parse(i.body);return new Response(JSON.stringify({stop_reason:'tool_use',content:[{type:'tool_use',name:'screenshot_reading',input:{app:'other',screen:'odometer',odometer:91234}}]}));}});
 assert.equal((await reader({image:PNG,market:'Baltimore metro'})).odometer,91234);
 assert.equal(body.model,'claude-sonnet-5-5');assert.equal(body.messages[0].content.filter(c=>c.type==='image').length,1);assert.deepEqual(body.tool_choice,{type:'auto'});assert.ok(body.max_tokens>=4096);
 await assert.rejects(reader({image:'no'}),{code:'bad_image'});
});

test('reading a picture is one claimed message and one screenshot, given back if the provider refuses',async()=>{
 const claims=[],released=[];const make=reader=>makeDispatchHandler({engine:D,authenticate:async()=>({id:'driver'}),loadState:async()=>({}),loadTrips:async()=>[],agent:async()=>assert.fail('not a chat question'),screenshotReader:reader,reportFailure:()=>{},entitlements:{claim:async(...a)=>{claims.push(a);return{usage_id:7};},release:async(...a)=>released.push(a)}});
 const ask=h=>h(new Request('https://x.test',{method:'POST',headers:{Authorization:'Bearer t'},body:JSON.stringify({operation:'agent',task:'read-screenshot',attachments:[{dataUrl:PNG}]})}));
 const ok=await ask(make(async({image})=>({screen:'other',seen:image===PNG})));
 assert.deepEqual(await ok.json(),{reading:{screen:'other',seen:true}});assert.deepEqual(claims,[['driver','shot-read',true]]);
 await ask(make(async()=>{throw Object.assign(Error('x'),{provider_status:529});}));assert.deepEqual(released,[[7,'driver']]);
 assert.equal((await ask(make(null))).status,503);assert.equal(claims.length,2,'nothing is claimed when reading is off');
});

test('a day total is filed once; a later one adds only the difference and an earlier one changes nothing',()=>{
 const first=plan([shot(day(60,'9 Tue',4,120),'2026-06-09T17:00:00Z')]);
 assert.deepEqual(first.ledger.map(r=>[r.id,r.date,r.earnings,r.trips,r.hours,r.hoursType]),[['screenshot-uber-day-20260609','2026-06-09',60,4,2,'online']]);
 const more=plan([shot(day(100,'9 Tue',7,210),'2026-06-10T02:00:00Z')],{ledger:first.ledger});
 assert.deepEqual(more.ledger.map(r=>[r.id,r.earnings,r.trips,r.hours]),[['screenshot-uber-day-20260609-more',40,3,1.5]]);
 const all=[...first.ledger,...more.ledger];
 for(const amount of [100,60])assert.equal(plan([shot(day(amount,'9 Tue'),'2026-06-10T03:00:00Z')],{ledger:all}).ledger.length,0);
 const both=plan([shot(day(100,'9 Tue',7,210),'2026-06-10T02:00:00Z'),shot(day(60,'9 Tue',4,120),'2026-06-09T17:00:00Z')]);
 assert.equal(both.counts.added,100,'two pictures of one day count once');
});

test('trips are detail on a day with a total, and become earnings on a day without one',()=>{
 const trips=list([trip('9:04 PM',20),trip('8:00 PM',15),{kind:'canceled',time:'7:00 PM',amount:4},{kind:'canceled',time:'6:00 PM',amount:0}]);
 const alone=plan([shot(trips,'2026-06-10T02:00:00Z')]);assert.equal(alone.trips.length,2);assert.equal(alone.counts.added,39);assert.deepEqual(alone.ledger.map(r=>r.trips),[1,1,0]);
 const withDay=plan([shot(trips,'2026-06-10T02:00:00Z'),shot(day(60,'9 Tue',4),'2026-06-10T02:01:00Z')]);assert.equal(withDay.trips.length,2);assert.equal(withDay.counts.added,60);
 // The same list again, overlapping the next one, adds only the trip that is new.
 const again=plan([shot(list([trip('10:30 PM',9),trip('9:04 PM',20)]),'2026-06-10T03:00:00Z')],{ledger:alone.ledger,trips:alone.trips});assert.deepEqual(again.trips.map(t=>t.fare),[9]);assert.equal(again.counts.added,9);
 // A day total after itemized trips adds only what the trips do not cover.
 const total=plan([shot(day(50,'9 Tue',3,200),'2026-06-10T04:00:00Z')],{ledger:alone.ledger,trips:alone.trips});assert.equal(total.counts.added,11);
});

test('two trips in one minute both stay; a late tip on a saved trip is not a second trip',()=>{
 const saved=plan([shot(list([trip('9:04 PM',20,12,5),trip('9:04 PM',8,6,2)]),'2026-06-10T02:00:00Z')]);assert.equal(saved.trips.length,2);assert.equal(new Set(saved.trips.map(t=>t.record_id)).size,2);
 const tipped=plan([shot(list([trip('9:04 PM',23,12,5)]),'2026-06-10T12:00:00Z',{})],saved.ledger&&{ledger:saved.ledger,trips:saved.trips});
 assert.equal(tipped.trips.length,0);assert.match(tipped.items[0].lines.join(' '),/now shows \$23\.00, up from \$20\.00/);
});

test('Uber\'s day turns at 4 AM, and "Yesterday" is read from when the picture was taken',()=>{
 const p=plan([shot(list([trip('12:20 AM',11),trip('11:50 PM',7)],'Yesterday'),'2026-06-10T14:00:00Z')]);
 assert.deepEqual(p.trips.map(t=>t.request_time),['2026-06-10T04:20:00.000Z','2026-06-10T03:50:00.000Z']);assert.deepEqual([...new Set(p.ledger.map(r=>r.date))],['2026-06-09']);
 assert.equal(S.appDay('Uber',at('2026-06-10T07:30:00Z')),'2026-06-09');assert.equal(S.appDay('Empower',at('2026-06-10T07:30:00Z')),'2026-06-10');
 assert.equal(S.printedDay('12/30',at('2026-01-02T15:00:00Z'),'Uber'),'2025-12-30');assert.equal(S.dayInWeek('4 Wed','2026-06-08'),null,'a day outside the week is not guessed');
});

test('a week total waits for the week to end, then adds only what its days do not hold',()=>{
 const week={app:'uber',screen:'week_total',date:'Jun 8 - Jun 15',total:{amount:500,trips:40,minutes:1200}},days=plan([shot(day(60,'9 Tue',4,120),'2026-06-10T02:00:00Z')]).ledger;
 const early=plan([shot(week,'2026-06-13T12:00:00Z')],{ledger:days});assert.equal(early.ledger.length,0);assert.match(early.items[0].lines[0],/not over yet/);
 const done=plan([shot(week,'2026-06-16T12:00:00Z')],{ledger:days});assert.deepEqual(done.ledger.map(r=>[r.id,r.earnings,r.trips,r.hours]),[['screenshot-uber-week-20260608',440,36,18]]);
 const all=[...days,...done.ledger];assert.equal(plan([shot(week,'2026-06-16T12:00:00Z')],{ledger:all}).ledger.length,0);
 const late=plan([shot(day(80,'11 Thu',5),'2026-06-17T12:00:00Z')],{ledger:all});assert.equal(late.ledger.length,0,'a day inside a filed week is not counted again');
});

test('Empower days file by calendar day, and rides after fees stay detail',()=>{
 const p=plan([shot({app:'empower',screen:'day_list',days:[{date:'Jun 12, 2026',amount:42.5,rides:3,miles:15.2,minutes:40},{date:'Jun 03, 2026',amount:0,rides:0}]},'2026-06-13T03:00:00Z'),shot({app:'empower',screen:'ride_history',date:null,trips:[trip('8:10 PM',18,15,6,{date:'Jun 12'})]},'2026-06-13T03:01:00Z')]);
 assert.deepEqual(p.ledger.map(r=>[r.platform,r.date,r.earnings,r.trips,r.miles,r.hoursType]),[['Empower','2026-06-12',42.5,3,15.2,'active']]);assert.equal(p.trips.length,1);
});

test('a gas receipt is one fill-up and the odometer photo joins it',()=>{
 const gas={app:'other',screen:'fuel_receipt',fuel:{date:'06/09/2026',time:'08:15',gallons:11.5,total:40.25,price:null},odometer:null},odo=m=>({app:'other',screen:'odometer',odometer:m});
 const p=plan([shot(gas,'2026-06-09T12:16:00Z'),shot(odo(91234),'2026-06-09T12:20:00Z')]);assert.equal(p.fills.length,1);assert.deepEqual([p.fills[0].fillId,p.fills[0].odometer,p.fills[0].pricePerGallon],['fill-20260609-0815',91234,3.5]);
 const fills=[{...p.fills[0],odometer:null,note:'mine'}];
 const later=plan([shot(gas,'2026-06-09T12:16:00Z'),shot(odo(91234),'2026-06-09T12:20:00Z')],{fills});assert.equal(later.fills.length,0);assert.deepEqual(later.fillUpdates,[{...fills[0],odometer:91234}],'only the empty odometer is filled in');
 const wrong=plan([shot(odo(80000),'2026-06-12T12:20:00Z')],{fills:[p.fills[0],{fillId:'b',date:'2026-06-12',filledAt:'2026-06-12T12:10:00Z',totalCost:30,gallons:9,odometer:null}]});assert.equal(wrong.fillUpdates.length,0);assert.equal(wrong.items[0].status,'check');
 assert.equal(plan([shot(odo(91500),'2026-06-15T12:20:00Z')],{fills:[p.fills[0]]}).items[0].status,'check');
});

test('surge amounts are filed at the picture\'s time and never twice',()=>{
 const gaz=new Map([['northtown',{area:'Northtown',lat:39.3,lon:-76.6}],['southtown',{area:'Southtown',lat:39.2,lon:-76.6}]]),surge={toRecord:U.toRecord,cloudRows:U.cloudRows,gaz};
 const map={app:'uber',screen:'surge_map',zones:[{place:'Northtown',usd:4,kind:'per_trip'},{place:'Northtown',usd:7,kind:'per_trip'},{place:'Nowhere',usd:3,kind:'per_trip'}]};
 const p=plan([shot(map,'2026-06-10T01:00:00Z')],{},{surge}),rows=p.surge.flatMap(s=>s.rows);assert.deepEqual(rows.map(r=>[r.area,r.shown_usd,r.captured_at]),[['Northtown',7,'2026-06-10T01:00:00.000Z'],['Northtown (2)',4,'2026-06-10T01:00:00.000Z']]);assert.match(p.items[0].lines.join(' '),/1 surge amount could not be placed/);
 assert.equal(plan([shot(map,'2026-06-10T01:00:20Z')],{surge:rows},{surge}).surge.length,0);
 const alerts=time=>({app:'empower',screen:'surge_alerts',zones:[{place:'Southtown',usd:9,kind:'alert',time}]});
 assert.equal(plan([shot(alerts('2h ago'),'2026-06-10T01:00:00Z'),shot(alerts('2h ago'),'2026-06-10T01:20:00Z')],{},{surge}).counts.surge,1);
});

test('anything the picture does not settle is put to the driver, not guessed',()=>{
 const noTime=shot(list([trip('9:04 PM',20)],'Yesterday'),'2026-06-10T14:00:00Z',{sure:false}),p=plan([noTime]);assert.equal(p.trips.length,0);assert.equal(p.items[0].status,'check');assert.ok(p.items[0].needsTime);
 assert.equal(plan([{...noTime,confirmed:true}]).trips.length,1);
 const all=shot(list([trip('8:28 PM',27),trip('12:40 PM',9),trip('11:10 PM',6)],'All'),'2026-06-10T14:00:00Z');assert.equal(plan([all]).items[0].guess,'2026-06-09');
 assert.deepEqual(plan([{...all,confirmed:true}]).trips.map(t=>t.request_time.slice(0,13)),['2026-06-10T00','2026-06-09T16','2026-06-09T03'],'the list steps back a day where the clock jumps up');
 assert.equal(plan([shot({...day(60,'9 Tue'),unclear:true},'2026-06-10T02:00:00Z')]).ledger.length,0);
 assert.equal(plan([shot(list([trip('9:04 PM',20)],'6/19'),'2026-06-19T14:00:00Z')]).items[0].status,'check','a trip after the picture');
 assert.equal(plan([shot(day(60,'9 Tue'),'2026-06-10T02:00:00Z',{skip:true})]).items[0].status,'off');
});

test('a second pass over the same batch adds nothing',()=>{
 const shots=[shot(day(60,'9 Tue',4,120),'2026-06-10T02:00:00Z'),shot(list([trip('9:04 PM',20),trip('8:00 PM',15)]),'2026-06-10T02:01:00Z'),shot(list([trip('9:04 PM',21)],'6/12'),'2026-06-13T02:01:00Z')],a=plan(shots),b=plan(shots,{ledger:a.ledger,trips:a.trips,fills:a.fills});
 assert.deepEqual(b.counts,{earnings:0,trips:0,fills:0,odometers:0,surge:0,added:0});assert.ok(b.items.every(i=>i.status==='saved'));
});

test('the picture\'s own time is read from the file, then from its name, then only guessed',()=>{
 const text='2026:06:09 23:24:44\0',tiff=Buffer.concat([Buffer.from('MM\0*\0\0\0\x08\0\x01\x01\x32\0\x02\0\0\0\x14\0\0\0\x1a\0\0\0\0','latin1'),Buffer.from(text)]);
 const chunk=(type,data)=>{const len=Buffer.alloc(4);len.writeUInt32BE(data.length);return Buffer.concat([len,Buffer.from(type),data,Buffer.alloc(4)]);};
 const png=Buffer.concat([Buffer.from([0x89,0x50,0x4E,0x47,13,10,26,10]),chunk('IHDR',Buffer.alloc(13)),chunk('eXIf',tiff),chunk('IEND',Buffer.alloc(0))]);
 const app1=Buffer.concat([Buffer.from('Exif\0\0'),tiff]),size=Buffer.alloc(2);size.writeUInt16BE(app1.length+2);const jpg=Buffer.concat([Buffer.from([0xFF,0xD8,0xFF,0xE1]),size,app1,Buffer.from([0xFF,0xDA,0,2])]);
 const own=b=>b.buffer.slice(b.byteOffset,b.byteOffset+b.length),want=at('2026-06-10T03:24:00Z');
 for(const b of [png,jpg])assert.deepEqual(S.captureTime({buffer:own(b),name:'IMG_1.PNG',lastModified:now,now}),{at:want,sure:true});
 assert.deepEqual(S.captureTime({buffer:own(Buffer.alloc(40)),name:'Screenshot_20260609-232400_Uber.png',lastModified:now,now}),{at:want,sure:true});
 assert.deepEqual(S.captureTime({name:'image.png',lastModified:now-5000,now}),{at:now-5000,sure:false});
 assert.ok(S.clockAgrees('11:24',want)&&S.clockAgrees('11:25 PM',want)&&!S.clockAgrees('11:24 AM',want)&&!S.clockAgrees('9:10',want)&&!S.clockAgrees(null,want),'a matching status-bar clock settles the file date');
 assert.equal(S.pictureTime(own(png.subarray(0,60))),null,'a cut-off file is not read as a time');
});

test('the phone\'s own reader feeds the same rules when the day\'s AI readings are gone',()=>{
 const r=S.phoneReading('x',()=>({platform:'Uber',date:'2026-06-09',trips:[{time:'9:04 PM',fare:20,minutes:10,miles:3,surge:null}]}));assert.equal(plan([shot(r,'2026-06-10T02:00:00Z')]).counts.added,20);
 assert.equal(S.phoneReading('x',()=>({platform:'Uber',trips:[],dayTotal:null})),null);
});

// ---------- answers from the driver's own records ----------
const earnings=[{local_date:'2026-06-09',platform:'Uber',amount:'100.50',pay_type:'gross',hours:'4',hours_type:'online',trip_count:8},{local_date:'2026-06-12',platform:'Empower',amount:42.5,pay_type:'gross',hours:.5,hours_type:'active',miles:15.2,trip_count:3},{local_date:'2026-06-12',platform:'Uber',amount:300,pay_type:'payout'}];
test('totals are added on the server: payouts stay apart and empty periods are not zero',()=>{
 const s=summarizeRecords('earnings',earnings,{group:'platform',from:'2026-06-08',to:'2026-06-14'});
 assert.deepEqual([s.total.gross,s.total.trips,s.total.gross_per_online_hour,s.total.payouts_not_in_gross],[143,11,25.13,300]);assert.deepEqual(s.by.map(b=>[b.platform,b.gross]),[['Empower',42.5],['Uber',100.5]]);
 assert.match(summarizeRecords('earnings',[],{from:'2026-01-01',to:'2026-01-02'}).note,/not that it was zero/);
 const trips=[{platform:'Uber',started_at:'2026-06-10T01:04:00Z',gross_earnings:20,normalized:{trip_time:30,trip_distance:10}},{platform:'Uber',started_at:'2026-06-10T01:30:00Z',gross_earnings:10,normalized:{}}],h=summarizeRecords('trips',trips,{group:'hour',from:'2026-06-09',to:'2026-06-09'});
 assert.deepEqual(h.by,[{hour:'9 PM',trips:2,pay:30,pay_per_trip:15,rider_minutes:30,pay_per_rider_hour:40,rider_miles:10,pay_per_mile:2}]);
 const fuel=[{local_date:'2026-06-01',gallons:10,total_cost:35,odometer:1000,full_tank:true},{local_date:'2026-06-05',gallons:11,total_cost:38},{local_date:'2026-06-09',gallons:9,total_cost:30,odometer:1500,full_tank:true}];
 assert.equal(summarizeRecords('fuel',fuel,{from:'2026-06-01',to:'2026-06-30'}).odometer.miles_per_gallon,25);
});
test('a lookup needs real dates and says when it could not read everything',async()=>{
 const asked=[],lookup=makeRecordLookup({load:async(...a)=>{asked.push(a);return earnings;}});
 assert.ok((await lookup({what:'earnings',from:'2026-02-31',to:'2026-06-14'})).error);assert.ok((await lookup({what:'riders',from:'2026-06-01',to:'2026-06-14'})).error);assert.equal(asked.length,0);
 assert.equal((await lookup({what:'earnings',from:'2026-06-08',to:'2026-06-14'})).total.gross,143);
 const snap=await recordSnapshot({load:async()=>earnings,now:new Date('2026-06-13T15:00:00Z')});assert.equal(snap.this_week.gross,143);assert.equal(snap.this_week.from,'2026-06-08');
});
const say=(content,stop='end_turn')=>({stop_reason:stop,content}),use=(name,input,id='t1')=>({type:'tool_use',id,name,input});
function assistant(replies,more={}){const calls=[],turns=[];const agent=makeHomeBaseAgent({provider:'anthropic',apiKey:'k',model:'claude-haiku-5-5',fetchImpl:async(u,i)=>{const b=JSON.parse(i.body);if(b.tool_choice?.name==='save_memories')return new Response(JSON.stringify(say([use('save_memories',{memories:[],forget:[]})],'tool_use')));calls.push(b);return new Response(JSON.stringify(replies.shift()));},loadMemory:async()=>[],loadTurns:async()=>[],saveTurn:async(u,c,r,t)=>{turns.push(t);return turns.length;},upsertMemories:async()=>{},loadRecords:async(user)=>{assert.equal(user,'u1');return earnings;},reportLearning:()=>{},...more});return{agent,calls,turns};}
test('the AI looks up the driver\'s records inside one message and answers from them',async()=>{
 const thinking={type:'thinking',thinking:'',signature:'s'},{agent,calls,turns}=assistant([say([thinking,use('my_records',{what:'earnings',from:'2026-06-08',to:'2026-06-14'})],'tool_use'),say([{type:'text',text:'You made $143 that week.'}])]);
 const r=await agent({userId:'u1',utterance:'How much did I make the week of June 8?',channel:'chat'});assert.equal(r.answer,'You made $143 that week.');
 assert.match(calls[0].system,/THE DRIVER'S SAVED RECORDS/);assert.deepEqual(calls[1].messages.at(-2).content[0],thinking,'thinking goes back unchanged');
 const result=calls[1].messages.at(-1).content[0];assert.equal(result.tool_use_id,'t1');assert.equal(JSON.parse(result.content).total.gross,143);assert.equal(turns.length,2,'only the question and the answer are kept');
});
test('lookups are bounded, a failed one is not guessed over, and app actions still run',async()=>{
 const again=()=>say([use('my_records',{what:'earnings',from:'2026-06-08',to:'2026-06-14'})],'tool_use'),many=assistant([again(),again(),again(),say([{type:'text',text:'Done.'}])]);
 assert.equal((await many.agent({userId:'u1',utterance:'compare',channel:'chat'})).answer,'Done.');assert.equal(many.calls.length,4);assert.deepEqual(many.calls[3].tool_choice,{type:'none'});
 let reads=0;const broken=assistant([again(),say([{type:'text',text:'I could not read your records just now.'}])],{loadRecords:async()=>{reads++;throw Error('down');}});await broken.agent({userId:'u1',utterance:'total?',channel:'chat'});assert.equal(broken.calls[1].messages.at(-1).content[0].is_error,true);assert.equal(reads,2);
 const act=assistant([say([use('my_records',{what:'earnings',from:'2026-06-08',to:'2026-06-14'}),use('refresh',{},'t2')],'tool_use'),say([{type:'text',text:'Refreshing.'}])]);const a=await act.agent({userId:'u1',utterance:'refresh and tell me my week',channel:'voice'});assert.deepEqual(a.actions.map(x=>x.name),['refresh']);assert.equal(act.calls[1].messages.at(-1).content.length,2);
 const plain=assistant([say([{type:'text',text:'Hi.'}])],{loadRecords:null});await plain.agent({userId:'u1',utterance:'hi',channel:'chat'});assert.ok(!plain.calls[0].tools.some(t=>t.name==='my_records'));assert.doesNotMatch(plain.calls[0].system,/my_records/);
});

test('the app loads the batch screen, keeps it offline, and reads rows only for the signed-in driver',()=>{
 const html=read('../dist/index.html'),sw=read('../dist/sw.js'),index=read('../supabase/functions/dispatch/index.ts');
 assert.match(html,/<script src="homebase-shots\.js\?v=\d+"><\/script>/);assert.match(sw,/homebase-shots\.js\?v=\d+/);assert.ok(html.indexOf('homebase-shots.js')>html.indexOf('homebase-surge-upload.js'));
 assert.match(index,/let q=client\.from\(table\)\.select\(columns\)\.eq\('user_id',userId\)/,'the driver\'s own client, not the service role');
});
