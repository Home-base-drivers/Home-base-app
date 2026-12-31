// All names, dates and amounts here are invented.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import {mergeProgress,toEarningsRecord} from '../src/backend-client.mjs';
import {cleanReading,APPS} from '../supabase/functions/dispatch/screenshots.mjs';
import {summarizeRecords,makeRecordLookup,appName,appFilter,foldEntries as serverFold,RECORDS_TOOL} from '../supabase/functions/dispatch/records.mjs';
const require=createRequire(import.meta.url);
const P=require('../dist/homebase-platforms.js'),S=require('../dist/homebase-shots.js'),Planner=require('../dist/homebase-planner.js'),W=require('../dist/homebase-weekly-report.js'),AI=require('../dist/homebase-internal-ai.js');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const html=read('../dist/index.html');
const NAMES=['Uber Eats','DoorDash','Grubhub','Amazon Flex','Spark'];
const store=(seed={})=>{const m=new Map(Object.entries(seed).map(([k,v])=>[k,JSON.stringify(v)]));return{getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),json:k=>JSON.parse(m.get(k)||'null')};};
const now=Date.parse('2026-06-20T16:00:00Z');
const pay=(platform,earnings,more={})=>({id:platform+earnings+(more.date||''),platform,date:'2026-06-10',startedAt:null,timePrecision:false,earnings,payType:'gross',hours:null,hoursType:'unknown',miles:null,trips:null,...more});

test('the five delivery apps are offered beside rides, and each spelling lands on one name',()=>{
 assert.deepEqual(P.DELIVERY.map(d=>d.name),NAMES);
 for(const [spelled,name] of [['Walmart Spark','Spark'],['Spark Driver','Spark'],['Doordash','DoorDash'],['Door Dash','DoorDash'],['GrubHub','Grubhub'],['amazon flex','Amazon Flex'],['UberEats','Uber Eats'],['Uber','Uber'],['Empower','Empower'],['Lyft','Lyft'],['Other','Other'],['Sparkle Taxi','Sparkle Taxi']]){assert.equal(P.canonical(spelled),name);assert.equal(appName(spelled),name);}
 assert.equal(P.canonical(null),null);
 assert.deepEqual(P.deliveryFor('CA').map(d=>d.name),['Uber Eats']);
});

test('a driver who never chose keeps exactly the apps they had, and delivery stays off',()=>{
 const all=['Uber','Lyft','Empower',...NAMES];
 assert.deepEqual(P.trackedNames(all,['Uber','Lyft','Empower'],store()),['Uber','Lyft','Empower']);
 assert.deepEqual(P.trackedNames(all,['Uber','Empower'],store({homeBaseDriverProfile:{name:'A'}})),['Uber','Empower']);
});

test('a choice changes only that app and leaves the rest of the profile alone',()=>{
 const s=store({homeBaseDriverProfile:{name:'A',apps:['Uber'],radius:25}});
 P.setTracked({Spark:true,Lyft:false},s,1000);
 const all=['Uber','Lyft','Empower',...NAMES];
 assert.deepEqual(P.trackedNames(all,['Uber','Lyft','Empower'],s),['Uber','Empower','Spark']);
 const profile=s.json('homeBaseDriverProfile');assert.equal(profile.name,'A');assert.deepEqual(profile.apps,['Uber']);assert.equal(profile.radius,25);
 for(const n of all)P.setTracked({[n]:false},s,2000);assert.deepEqual(P.trackedNames(all,['Uber'],s),['Uber'],'never an empty screen');
});

test('two phones merging their profiles keep the newest tap, whichever side it is on',()=>{
 const a=store({homeBaseDriverProfile:{name:'A'}}),b=store({homeBaseDriverProfile:{name:'A'}});
 P.setTracked({Spark:true},a,1000);P.setTracked({Spark:false,DoorDash:true},b,2000);
 for(const [cloud,device] of [[a,b],[b,a]]){
  const merged=mergeProgress({homeBaseDriverProfile:cloud.json('homeBaseDriverProfile')},{homeBaseDriverProfile:device.json('homeBaseDriverProfile')}),s=store(merged);
  assert.equal(P.choice('Spark',s),false);assert.equal(P.choice('DoorDash',s),true);assert.equal(P.choice('Grubhub',s),null);assert.equal(merged.homeBaseDriverProfile.name,'A');
 }
 P.setTracked({Spark:true},b,500);assert.equal(P.choice('Spark',b),true,'a slow phone clock cannot lose the latest tap');
});

test('apps are compared from saved pay only, and the two kinds of hours are never mixed',()=>{
 const rows=P.compare([pay('Uber',100,{hours:5,hoursType:'online',trips:8,miles:50}),pay('DoorDash',90,{hours:5,hoursType:'online',trips:9}),pay('Walmart Spark',60,{hours:2,trips:3}),pay('Uber',500,{payType:'payout'}),pay('Uber',500,{date:'2026-01-02'})],{names:['Uber','DoorDash','Spark','Grubhub'],now});
 const by=Object.fromEntries(rows.map(r=>[r.name,r]));
 assert.equal(by.Uber.perOnline,20);assert.equal(by.Uber.perMile,2);assert.equal(by.Uber.perJob,12.5);assert.equal(by.DoorDash.perOnline,18);
 assert.equal(by.Spark.perOnline,null);assert.equal(by.Spark.perActive,30);assert.equal(by.Spark.assumed,true);
 assert.equal(by.Grubhub.gross,0);assert.equal(by.Grubhub.perOnline,null,'no invented rate for an app with nothing logged');
 const v=P.verdict(rows);assert.equal(v.best,'Uber','Spark\'s time on jobs is not ranked against whole hours');assert.match(v.text,/\$20\.00 an hour, waiting included, against \$18\.00 on DoorDash/);
 assert.match(P.verdict([by.Uber,by.Spark]).text,/Not enough hours measured the same way/);assert.match(P.verdict([by.Uber]).text,/two of your apps/);
});

test('a delivery tile shows what the driver was paid and never a forecast',()=>{
 assert.deepEqual(P.tile([],'Spark',{now}),{value:'Log pay',note:'nothing logged yet'});
 assert.deepEqual(P.tile([pay('Spark',60,{hours:2})],'Spark',{now}),{value:'$30.00/hr',note:'your pay · on jobs only, no waiting'});
 assert.equal(P.tile([pay('DoorDash',90,{hours:5,hoursType:'online'})],'DoorDash',{now}).value,'$18.00/hr');
 assert.deepEqual(P.tile([pay('Grubhub',40)],'Grubhub',{now}),{value:'$40.00',note:'logged · add hours to see $/hr'});
});

test('typed delivery work, late tips and removals are only ever added, on the phone and on the server',()=>{
 const entry=P.entryRow({platform:'Spark',date:'2026-06-10',pay:'40',hours:'1',minutes:'30',jobs:'2',miles:'11.5'},{now}),tip=P.tipRow(entry,5,now+1),gone=P.voidRow(entry,now+2);
 assert.equal(entry.hours,1.5);assert.equal(entry.hoursType,'active');assert.equal(entry.trips,2);
 assert.equal(P.entryRow({platform:'Amazon Flex',date:'2026-06-10',pay:72,hours:4},{now}).hoursType,'online');
 const total=P.foldEntries([tip,entry]);assert.equal(total.length,1);assert.equal(total[0].earnings,45);assert.equal(total[0].hours,1.5);
 assert.deepEqual(P.foldEntries([entry,tip,gone]),[]);
 const db=rows=>rows.map(r=>toEarningsRecord(r,{source:'manual'}));
 const looked=summarizeRecords('earnings',db([entry,tip]),{group:'platform',from:'2026-06-08',to:'2026-06-14'});
 assert.equal(looked.total.gross,45);assert.equal(looked.total.active_hours,1.5);assert.equal(looked.total.trips,2);
 assert.equal(serverFold(db([entry,tip,gone])).length,0);
 const other=pay('Uber',20);assert.deepEqual(P.foldEntries([other]),[other]);
 for(const bad of [{pay:''},{pay:-4},{date:'2026-06-21'},{date:'junk'},{hours:25},{jobs:1.5},{miles:-1},{platform:'Uber'}])assert.throws(()=>P.entryRow({platform:'Spark',date:'2026-06-10',pay:40,...bad},{now}));
});

test('pay that may already be saved is pointed out before it counts twice',()=>{
 const eats=P.entryRow({platform:'Uber Eats',date:'2026-06-10',pay:30},{now});
 assert.match(P.doubleCount(eats,[pay('Uber',120)]),/count it twice/);assert.equal(P.doubleCount(eats,[]),null);
 const spark=P.entryRow({platform:'Spark',date:'2026-06-10',pay:30},{now});assert.match(P.doubleCount(spark,[pay('Walmart Spark',53)]),/\$53\.00 from Spark is already saved/);
 assert.equal(P.doubleCount(spark,[pay('Uber',120)]),null);
});

test('importing a delivery file twice adds nothing the second time',()=>{
 const csv='Date,Platform,Earnings,Hours\n2026-06-10,Walmart Spark,40.00,1.5\n2026-06-11,Doordash,55.00,3\n',a=Planner.parseImport(csv,'pay.csv'),b=Planner.parseImport(csv,'pay.csv'),rows=x=>x.records||x.rows||x;
 assert.deepEqual(rows(a).map(r=>r.platform),['Spark','DoorDash']);assert.deepEqual(rows(a).map(r=>r.id),rows(b).map(r=>r.id));
});

test('a delivery screenshot is read, and pay already saved under another spelling is not added again',()=>{
 for(const a of ['ubereats','doordash','grubhub','flex','spark'])assert.ok(APPS.includes(a));
 const reading=cleanReading({app:'spark',screen:'day_total',date:'6/10',total:{amount:40,trips:1,online:'1 h 30 m',time_kind:'active'}});assert.equal(reading.total.time_kind,'active');
 assert.equal(cleanReading({app:'doordash',screen:'day_total',date:'6/10',total:{amount:40,time_kind:'nonsense'}}).total.time_kind,null);
 assert.ok(!('time_kind' in cleanReading({app:'uber',screen:'day_total',date:'6/10',total:{amount:40}}).total),'ride readings are unchanged');
 const shot={id:'s1',at:Date.parse('2026-06-11T01:00:00Z'),sure:true,reading},plan=ledger=>S.planBatch([shot],{ledger},{now});
 const fresh=plan([]);assert.equal(fresh.ledger.length,1);assert.equal(fresh.ledger[0].platform,'Spark');assert.equal(fresh.ledger[0].earnings,40);assert.equal(fresh.ledger[0].hoursType,'active');
 assert.equal(plan([pay('Walmart Spark',40,{hours:1.5,trips:1})]).ledger.reduce((s,r)=>s+r.earnings,0),0);
});

test('an Uber Eats screen on a day Uber already has does not count the pay twice',()=>{
 const shot={id:'e1',at:Date.parse('2026-06-11T01:00:00Z'),sure:true,reading:cleanReading({app:'ubereats',screen:'day_total',date:'6/10',total:{amount:80,trips:6}})};
 assert.equal(S.planBatch([shot],{ledger:[pay('Uber',80,{trips:6})]},{now}).ledger.reduce((s,r)=>s+r.earnings,0),0);
 assert.equal(S.planBatch([shot],{ledger:[]},{now}).ledger[0].platform,'Uber','rides and deliveries on one Uber account share a total');
});

test('the server looks up each delivery app by any spelling, and keeps its names equal to the app\'s',async()=>{
 for(const n of NAMES)assert.ok(RECORDS_TOOL.input_schema.properties.platform.enum.includes(n));
 assert.equal(appFilter('Uber'),'Uber');assert.equal(appFilter('Spark'),'%spark%');
 for(const s of ['Walmart Spark','Doordash','Grub Hub','Amazon Flex','Uber Eats']){const like=new RegExp('^'+appFilter(appName(s)).replace(/%/g,'.*')+'$','i');assert.match(s,like);assert.match(appName(s),like);assert.doesNotMatch('Uber',like);}
 const looked=await makeRecordLookup({load:async()=>[{platform:'Walmart Spark',local_date:'2026-06-10',amount:'53',pay_type:'gross',hours:'2',hours_type:'unknown',trip_count:1}]})({what:'earnings',from:'2026-06-08',to:'2026-06-14',platform:'Spark'});
 assert.equal(looked.total.gross,53);assert.equal(looked.total.hours_not_labeled,2);assert.ok(!('gross_per_online_hour' in looked.total));
 assert.match(read('../supabase/functions/dispatch/index.ts'),/earnings_records','record_id,/);
});

test('the weekly report never tells a driver to lean on an app measured a different way',()=>{
 const rec=(platform,earnings,hours,hoursType)=>pay(platform,earnings,{date:'2026-11-24',hours,hoursType,trips:2});
 const tips=rows=>W.build({records:rows,weekStart:'2026-11-23',now:Date.parse('2026-12-01T12:00:00Z')}).suggestions.filter(s=>s.kind==='apps').map(s=>s.text).join();
 assert.equal(tips([rec('Uber',100,5,'online'),rec('Spark',60,2,'active')]),'');
 assert.match(tips([rec('Uber',100,5,'online'),rec('DoorDash',50,5,'online'),rec('Spark',60,2,'active')]),/Uber paid \$20\.00\/hr against \$10\.00\/hr on DoorDash/);
});

test('trip pictures name the delivery app, and an unknown picture is still Uber as before',()=>{
 globalThis.HomeBasePlatforms=P;const app=text=>AI.parseScreenshotText(text,{now}).platform;
 assert.equal(app('Walmart Spark trip earnings'),'Spark');assert.equal(app('Dasher earnings'),'DoorDash');assert.equal(app('UberX 9:04 PM Spark St'),'Uber');assert.equal(app('nothing here'),'Uber');assert.equal(app('Empower'),'Empower');delete globalThis.HomeBasePlatforms;
});

test('the map screen follows the choice: old picks stay, delivery joins when turned on, nothing is lost',()=>{
 const line=re=>html.match(re)?.[0]||assert.fail('missing '+re);
 const configure=html.slice(html.indexOf('function configurePlatforms('),html.indexOf('function ensurePlatformSlots(')).trim();
 const run=seed=>{const localStorage=store(seed),chips=[],node=()=>({textContent:'',innerHTML:'',dataset:{},style:{setProperty(){}},classList:{toggle(){},add(){},remove(){}},hidden:false,setAttribute(){},addEventListener(){},append(x){chips.push(x);},querySelector:()=>node(),querySelectorAll:()=>[],appendChild(x){chips.push(x);}});
  const context={HomeBasePlatforms:{...P,trackedNames:(a,b)=>P.trackedNames(a,b,localStorage),choice:n=>P.choice(n,localStorage)},localStorage,appsForLocale:()=>[{name:'Uber',base:30},{name:'Lyft',base:28},{name:'Empower',base:31}],moneyForLocale:()=>({code:'USD',symbol:'$',suffix:''}),safeText:String,Event,earningsProfile:null,$:node,$$:()=>[],document:{createElement:node,querySelector:node,getElementById:node,dispatchEvent(){}},ensurePlatformSlots(){},updateEarnings(){},selectPlatform(){},compareLocale:null,availableApps:[],currentApps:[],selectedAppNames:[],currentMoney:'$',selectedForecastTime:now,window:{}};
  context.globalThis=context;vm.createContext(context);vm.runInContext(configure+'\nconfigurePlatforms({name:"Baltimore",countryCode:"US"});',context);return Array.from(context.currentApps,a=>a.name);};
 assert.deepEqual(run({}),['Uber','Lyft','Empower']);
 assert.deepEqual(run({'homeBaseCompareApps:US':['Uber','Empower']}),['Uber','Empower']);
 assert.deepEqual(run({'homeBaseCompareApps:US':['Uber','Empower'],homeBaseDriverProfile:{trackedPlatforms:{Spark:{1:true},DoorDash:{1:true},Uber:{1:false}}}}),['Empower','DoorDash','Spark']);
 line(/homebase-platforms\.js\?v=1/);assert.match(read('../dist/sw.js'),/homebase-platforms\.js\?v=1/);
});

test('saving the profile form keeps the choice of apps, and no other company\'s logo is used',()=>{
 assert.match(html,/\.\.\.readProfile\(\)/);
 assert.doesNotMatch(read('../dist/homebase-platforms.js'),/<img|\.png|\.svg/);
});
