import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {summarizeRecords,RECORDS_TOOL} from '../supabase/functions/dispatch/records.mjs';
import {cleanReadings,makeMilesLog} from '../supabase/functions/dispatch/miles.mjs';
import {makeDispatchHandler} from '../supabase/functions/dispatch/handler.mjs';
const require=createRequire(import.meta.url),S=require('../dist/homebase-shots.js'),M=require('../dist/homebase-miles.js'),UI=require('../dist/homebase-dropbox.js'),read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
// Made-up readings. June is EDT, so 13:00Z is 9:00 AM.
let n=0;const odo=(miles,at,more={})=>({id:'s'+(++n),at:Date.parse(at),sure:true,reading:{app:'other',screen:'odometer',odometer:miles},...more});
const gas=(total,at,time=null)=>({id:'s'+(++n),at:Date.parse(at),sure:true,reading:{app:'other',screen:'fuel_receipt',fuel:{date:'06/09/2026',time,gallons:10,total,price:null},odometer:null}});
const plan=(shots,existing={})=>S.planBatch(shots,{odometers:[],...existing},{now:Date.parse('2026-06-20T12:00:00Z')});

test('start and finish photos are kept on their own, and the shift is the miles in between',()=>{
 const p=plan([odo(50140,'2026-06-10T04:30:00Z'),odo(50000,'2026-06-09T13:00:00Z')]);
 assert.deepEqual(p.odometers,[{readingId:'odo-20260609-0900',readAt:'2026-06-09T13:00:00.000Z',odometer:50000,source:'screenshot'},{readingId:'odo-20260610-0030',readAt:'2026-06-10T04:30:00.000Z',odometer:50140,source:'screenshot'}]);
 assert.equal(p.counts.odometers,2);assert.match(p.items[0].lines[0],/140 miles driven that day so far/,'a shift past midnight is one working day');assert.match(plan([odo(50000,'2026-06-09T13:00:00Z')]).items[0].lines[0],/Take one more when you finish/);assert.match(S.summary(p),/2 odometer readings/);
 // The same pictures again add nothing; the same number the next morning is that day's start.
 const have={odometers:p.odometers};assert.equal(plan([odo(50140,'2026-06-10T04:31:00Z'),odo(50000,'2026-06-09T13:00:00Z')],have).counts.odometers,0);
 assert.deepEqual(plan([odo(50140,'2026-06-10T14:00:00Z')],have).odometers.map(o=>o.odometer),[50140]);
});

test('a photo at the pump goes with the fill-up, a later one does not',()=>{
 const p=plan([gas(31,'2026-06-09T16:01:00Z','12:00 PM'),odo(50060,'2026-06-09T16:05:00Z'),odo(50100,'2026-06-09T17:20:00Z')]);
 assert.equal(p.fills[0].odometer,50060);assert.deepEqual(p.odometers.map(o=>o.odometer),[50100]);
 const late=plan([gas(31,'2026-06-09T16:01:00Z','12:00 PM'),odo(50100,'2026-06-09T17:00:00Z')]);assert.equal(late.fills[0].odometer,null);assert.equal(late.odometers.length,1);
 // A receipt with no time takes the day's only odometer photo, and guesses nothing when there are two.
 const dateOnly={...gas(31,'2026-06-12T16:01:00Z')};assert.equal(plan([dateOnly,odo(50060,'2026-06-09T16:05:00Z')]).fills[0].odometer,50060);
 const two=plan([dateOnly,odo(50000,'2026-06-09T13:00:00Z'),odo(50060,'2026-06-09T22:05:00Z')]);assert.equal(two.fills[0].odometer,null);assert.equal(two.odometers.length,2);
});

test('a number that does not fit is asked about, and the driver has the last word',()=>{
 const have={odometers:[{readingId:'a',readAt:'2026-06-09T13:00:00Z',odometer:50000}]};
 for(const wrong of [49000,750000]){const p=plan([odo(wrong,'2026-06-10T13:00:00Z')],have);assert.equal(p.odometers.length,0);assert.equal(p.items[0].status,'check');}
 assert.equal(plan([odo(49000,'2026-06-10T13:00:00Z',{confirmed:true})],have).odometers.length,1);
 assert.equal(plan([odo(50100,'2026-06-10T13:00:00Z',{sure:false})],have).items[0].needsTime,true);
 // A server without the miles log yet: nothing is promised that cannot be saved.
 const old=plan([odo(50100,'2026-06-10T13:00:00Z')],{odometers:null});assert.equal(old.odometers.length,0);assert.match(old.items[0].lines[0],/no gas fill-up near/);
});

test('without asking, only pictures the rules are sure about are saved, and the rest is worked out without them',()=>{
 const day=(amount,more={})=>({id:'d'+(++n),at:Date.parse('2026-06-10T02:00:00Z'),sure:true,reading:{app:'uber',screen:'day_total',date:'6/9',total:{amount,trips:9,minutes:260},...more}});
 const blurry=day(999,{unclear:true}),good=day(132.4),noTime=odo(50000,'2026-06-09T13:00:00Z',{sure:false}),start=odo(50000,'2026-06-09T13:00:00Z'),wrong=odo(41000,'2026-06-09T23:00:00Z');
 const r=S.sureOnly([blurry,good,noTime,start,wrong],list=>plan(list));
 assert.deepEqual(r.shots.map(s=>s.id),[good.id,start.id]);assert.equal(r.plan.counts.added,132.4);assert.equal(r.plan.odometers.length,1);assert.ok(r.plan.items.every(i=>i.status==='new'));
 const app=read('../dist/homebase-dropbox.js');assert.match(app,/Show me every picture before saving/);assert.match(UI.card({configured:true,connected:true,folder:'F',ask:true}),/data-dropbox-ask checked/);
});

test('the log measures only days with two readings and never counts a ride twice',()=>{
 const now=Date.parse('2026-06-11T16:00:00Z'),r=(id,readAt,odometer)=>({readingId:id,readAt,odometer});
 const v=M.milesView({readings:[r('a','2026-06-09T13:00:00Z',50000),r('b','2026-06-10T05:00:00Z',50150),r('c','2026-06-10T14:00:00Z',50160),r('d','2026-05-20T14:00:00Z',10),r('e','2026-05-20T15:00:00Z',9000)],
  fills:[{filledAt:'2026-06-09T18:00:00Z',odometer:50070},{date:'2026-06-10',filledAt:null,odometer:50200}],
  trips:[{platform:'Uber',request_time:'2026-06-09T20:00:00Z',trip_distance:60},{platform:'Uber',request_time:'2026-06-10T04:50:00Z',trip_distance:20}],
  ledger:[{platform:'Uber',timePrecision:true,startedAt:'2026-06-09T20:00:00Z',miles:60},{platform:'Empower',date:'2026-06-09',miles:15},{platform:'Uber',payType:'payout',date:'2026-06-09',miles:99}]},{now});
 assert.deepEqual(v.days.map(d=>[d.day,d.driven,d.withRider,d.between]),[['2026-06-10',null,0,null],['2026-06-09',150,95,55],['2026-05-20',null,0,null]]);assert.equal(v.days[2].odd,true);
 assert.deepEqual([v.week.driven,v.month.driven,v.month.between],[150,150,55]);
 const html=M.html(v,[r('"><img src=x>','2026-06-09T13:00:00Z',50000)]);assert.ok(!html.includes('<img'));assert.match(html,/150 mi/);assert.match(html,/One reading only/);assert.match(html,/Check the readings/);
});

test('Home Base AI can look up miles driven, one working day at a time',()=>{
 assert.ok(RECORDS_TOOL.input_schema.properties.what.enum.includes('miles'));
 const rows=[['2026-06-09T13:00:00Z',50000],['2026-06-10T05:00:00Z',50150],['2026-06-10T14:00:00Z',50160]].map(([read_at,odometer])=>({read_at,odometer}));
 const s=summarizeRecords('miles',rows,{from:'2026-06-08',to:'2026-06-14',group:'day'});assert.deepEqual([s.total.miles_driven,s.total.days_measured,s.total.days_not_measured],[150,1,1]);assert.deepEqual(s.by.map(d=>d.day),['2026-06-09','2026-06-10']);
 assert.match(summarizeRecords('miles',[],{from:'2026-06-08',to:'2026-06-14'}).note,/No odometer readings saved/);
});

test('the server keeps only sane readings, under the signed-in driver, and the calls are free',async()=>{
 const now=new Date().toISOString();assert.equal(cleanReadings([{readingId:'a',readAt:now,odometer:5},{readingId:'b;drop',readAt:now,odometer:5},{readingId:'c',readAt:'2099-01-01',odometer:5},{readingId:'d',readAt:now,odometer:-1}]).length,1);
 const calls=[],q=new Proxy({},{get:(_,k)=>k==='then'?ok=>ok({data:[{reading_id:'a',read_at:now,odometer:'5.0',source:'manual'}],error:null}):(...a)=>{calls.push([k,...a]);return q;}}),log=makeMilesLog({from:t=>{calls.push(['from',t]);return q;}});
 assert.deepEqual(await log({action:'list'},'me'),{readings:[{readingId:'a',readAt:now,odometer:5,source:'manual'}]});assert.ok(calls.some(c=>c[0]==='eq'&&c[1]==='user_id'&&c[2]==='me'));
 calls.length=0;await log({action:'save',rows:[{readingId:'a',readAt:now,odometer:5,user_id:'someone'}]},'me');assert.equal(calls.find(c=>c[0]==='upsert')[1][0].user_id,'me');
 await assert.rejects(log({action:'save',rows:[{readingId:'a',readAt:now,odometer:0}]},'me'),{code:'bad_reading'});await assert.rejects(log({action:'remove',id:'x y'},'me'),{code:'bad_reading'});
 const make=over=>makeDispatchHandler({engine:{},authenticate:async()=>({id:'me'}),loadState:async()=>({}),loadTrips:async()=>[],entitlements:{claim:()=>assert.fail('the miles log is free')},...over}),post=(h,b)=>h(new Request('https://x/',{method:'POST',headers:{Authorization:'Bearer t'},body:JSON.stringify(b)})).then(r=>r.json());
 assert.deepEqual(await post(make({}),{operation:'miles',action:'list'}),{readings:null});
 let seen;await post(make({milesLog:async(b,u)=>{seen=[b,u];return{};}}),{operation:'miles',action:'remove',id:'a',user_id:'other'});assert.deepEqual(seen,[{action:'remove',rows:undefined,id:'a'},'me']);
});

test('the lesson and the app teach the same steps, and nothing personal is asked for',()=>{
 const page=read('../dist/tracking.html'),html=read('../dist/index.html'),sw=read('../dist/sw.js');
 assert.match(page,/D\.steps\(/);assert.match(page,/D\.SHIFT/);assert.match(page,/noindex/);assert.match(page,/Never while the car is moving/);
 assert.match(sw,/homebase-miles\.js\?v=\d+/);assert.ok(html.indexOf('homebase-miles.js')>html.indexOf('homebase-shots.js'));assert.equal(/homebase-dropbox\.js\?v=\d+/.exec(page)[0],/homebase-dropbox\.js\?v=\d+/.exec(html)[0]);
 const ok='https://www.icloud.com/shortcuts/'+'a'.repeat(32);assert.match(UI.steps('F','iphone',ok).join(' '),/Add the Home Base shortcut/);
 for(const bad of [null,'https://evil.example/shortcuts/'+'a'.repeat(32),ok+'" onclick="x'])assert.doesNotMatch(UI.steps('F','iphone',bad).join(' '),/href/);
 for(const s of [{configured:true,connected:false},{configured:true,connected:true,folder:'F'}])assert.match(UI.card(s),/href="tracking\.html"/);
 assert.match(UI.card({configured:true,connected:true,folder:'F'}),/Your odometer again/);
});
