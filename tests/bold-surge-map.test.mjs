import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {parseBatch,buildBatch,mergeShared} from '../scripts/surge-batch.mjs';
const require=createRequire(import.meta.url);
const H=require('../dist/homebase-demand-history.js'),heat=require('../dist/homebase-heat.js'),publicData=require('../dist/homebase-public-data.js');
const loadHistory=require('./fixtures/load-history.cjs');
const read=p=>fs.readFileSync(new URL(p,import.meta.url),'utf8');
const html=read('../dist/index.html');
const at=(lat,lon,iso)=>H.forecastAt(lat,lon,new Date(iso));
const FELLS=[39.2826,-76.5928],FED=[39.2794,-76.6125],DOWNTOWN=[39.2911,-76.6152],MONDAWMIN=[39.3176,-76.6594];

test('November and December readings are on the map, Uber and Empower apart',()=>{
 const rows=loadHistory().filter(r=>/-b[thc]?(-|$)/.test(r.id)&&/202611|202612/.test(r.id)),n=a=>rows.filter(r=>r.record_type===a+'_reference').reduce((s,r)=>s+r.area_observations.filter(o=>o.shown_usd>0).length,0);
 assert.ok(n('uber')>=1200,`uber ${n('uber')}`);assert.ok(n('empower')>=500,`empower ${n('empower')}`);
 const days=new Set(rows.map(r=>r.captured_at.slice(0,10)));for(const d of ['2026-12-04','2026-12-17','2026-12-24'])assert.ok(days.has(d),d);
 for(const r of rows)assert.equal(Date.parse(r.captured_at)<=Date.parse('2026-12-27T05:00:00Z'),true,r.id);
 // Places, times and amounts only: this file is public and every driver sees the map.
 const block=read('../dist/homebase-demand-history.js').split('SURGE_READINGS:BEGIN')[1].split('SURGE_READINGS:END')[0];
 assert.ok(!/@|\d+ \w+ St\b|\bAve\b|\bearn|\btrip|\brider\b|odometer|\bmiles?\b/i.test(block));
});

test('bar runs are hot Friday and Saturday night and never spill into Saturday morning',()=>{
 for(const night of ['2026-12-26','2026-12-27'])assert.ok(at(...FELLS,`${night}T01:54:00-05:00`).strength>.2&&at(...DOWNTOWN,`${night}T02:00:00-05:00`).strength>.2,night);
 for(const clock of ['08:00','09:54','11:00'])for(const p of [FELLS,FED,DOWNTOWN,[39.4015,-76.6019],[39.536,-76.348],[38.978,-76.492]])assert.ok(at(...p,`2026-12-26T${clock}:00-05:00`).strength<=.03,clock+' '+p);
 // Tuesday 1:54 AM belongs to Monday night: a bar run does not make it hot.
 assert.ok(at(...FELLS,'2026-12-29T01:54:00-05:00').strength<at(...FELLS,'2026-12-26T01:54:00-05:00').strength/4);
});

test('Friday late evening is read with Saturday night, not with weeknights',()=>{
 const p={lat:44.98,lon:-93.26},log=(d,usd)=>H.recordObservation({...p,usd,platform:'Uber',at:`${d}T23:10:00-05:00`,area:'Test'},Date.parse(`${d}T23:10:00-05:00`));
 for(const d of ['2026-12-07','2026-12-08','2026-12-09','2026-12-10'])log(d,8); // Mon to Thu nights
 assert.ok(at(p.lat,p.lon,'2026-12-14T23:10:00-05:00').strength>.15);
 assert.equal(at(p.lat,p.lon,'2026-12-18T23:10:00-05:00').strength,0,'weeknights do not paint Friday night');
 log('2026-12-11',9);log('2026-12-12',9);
 assert.equal(at(p.lat,p.lon,'2026-12-18T23:10:00-05:00').distinctDates,2);
});

test('an alert counts only for its own area, not for every area stored that day',()=>{
 // Nov 24: Rosemont $5 at 7:35 AM and Union Square $6 at 5:45 PM share one stored day.
 const row=loadHistory().find(r=>r.id==='empower-baltimore-20261124-hd-0735');assert.ok(row.notifications.length>5);
 assert.equal(H.recurrenceAt(39.3065,-76.653,new Date('2026-12-29T18:45:00-05:00')).platforms.empower.toFixed(3),"0.000",'no Rosemont evening surge from a morning alert');
 assert.ok(H.recurrenceAt(39.3065,-76.653,new Date('2026-12-29T07:40:00-05:00')).platforms.empower>.2);
});

test('predicted surge is drawn boldly and stays out of the live purple',()=>{
 const strong=heat.composeFields(0,0,.05,.02,{},.4),fresh=heat.composeFields(0,0,.05,.02,{},.08),edge=heat.composeFields(0,0,0,0,{},.017);
 assert.ok(strong.opacity>=.75&&strong.level>=.65&&strong.level<=.7);
 assert.ok(fresh.opacity>=.35&&fresh.level<.5);assert.ok(edge.opacity<.15,'soft edge');
 assert.ok(heat.composeFields(.6,.6,0,0,{current:1,surge:.9}).level>.9,'live surge is purple');
 const [r,g,b]=heat.colorAt(strong.level);assert.ok(r>220&&g<110&&b<90,'red, not purple');
});

test('labels say live, recent or usual, and a past surge is never live',()=>{
 const now=Date.parse('2026-12-26T01:54:00-05:00'),usual=H.surgeLabels(now);
 assert.ok(usual.length&&usual.every(l=>l.status==='usual'&&l.dates>=2));
 const file={version:1,readings:[['U','t','2026-12-26T01:40',24,'Fells Point',39.2826,-76.5928,0],['E','a','2026-12-26T00:20',7,'Hampden',39.3305,-76.632,0],['U','t','2026-12-25T20:00',9,'Canton',39.2808,-76.574,0]]};
 assert.deepEqual(H.addSharedReadings(file,now),{added:3,duplicates:0});
 assert.deepEqual(H.addSharedReadings(file,now),{added:0,duplicates:3},'the same batch twice counts once');
 const l=H.surgeLabels(now);assert.deepEqual(l.filter(x=>x.status==='live').map(x=>[x.area,x.minutes]),[['Fells Point',14]]);
 assert.deepEqual(l.filter(x=>x.status==='recent').map(x=>x.area),['Hampden']);
 assert.equal(H.liveSources(now).length,1);assert.equal(H.liveSources(now+61*60000).length,0);
 assert.equal(H.addSharedReadings({version:1,readings:[['U','t','2026-12-27T01:40',24,'Later',39.2,-76.5,0],['U','t','bad',3,'X',1,1,0],['U','t','2026-12-25T01:40',400,'X',1,1,0],'junk']},now).added,0,'future, malformed and absurd rows are dropped');
});

test('one record morning is not called the usual amount',()=>{
 // Dec 3, 7:53 AM Roland Park paid +$21 once; its other mornings paid $1 to $5.50.
 const l=H.surgeLabels(new Date('2026-12-28T07:45:00-05:00')).find(x=>x.area==='Roland Park');
 assert.ok(!l||l.usd<8,String(l&&l.usd));
});

test('New York wall time converts without Intl, both sides of daylight time',()=>{
 for(const [t,iso] of [['2026-12-04T17:13','2026-12-04T22:13:00.000Z'],['2026-07-04T17:13','2026-07-04T21:13:00.000Z'],['2026-11-01T01:00','2026-11-01T05:00:00.000Z'],['2026-11-01T03:00','2026-11-01T08:00:00.000Z'],['2027-03-14T03:30','2027-03-14T07:30:00.000Z']])assert.equal(new Date(H.localToTime(t)).toISOString(),iso,t);
});

test('a batch file becomes shared readings; repeats and unknown places are reported, not guessed',()=>{
 const text='# comment\nU 1226 2310 Towson 11; Nowhere Place 4\nH 1226 2310 BWI 4.5\nE 1226 0641 Mondawmin 5; ~0737 Rosemont 7\nC 1226 1000\nU 1204 1713 Waldorf 17\n';
 assert.equal(parseBatch(text).length,7);assert.throws(()=>parseBatch('U 1226 Towson 11'));assert.throws(()=>parseBatch('U 1226 2310 Towson 1100'));
 const b=buildBatch(text,{year:2026,rows:loadHistory(),extra:{},toMs:H.localToTime});
 assert.deepEqual(b.unknown,['Nowhere Place']);assert.equal(b.duplicates,1,'Dec 4 Waldorf is already held');
 assert.deepEqual(b.rows.map(r=>r[4]),['Towson','BWI','Mondawmin','Rosemont','']);assert.equal(b.rows[3][7],1,'inferred time is marked');
 const first=mergeShared(null,b.rows),again=mergeShared(first.file,b.rows);
 assert.equal(first.added,5);assert.equal(again.added,0);assert.equal(again.file.readings.length,5);
});

test('the app checks for new surge batches while open, without a release',async()=>{
 let url='';const file=await publicData.loadSharedSurges(async u=>{url=u;return{version:1,readings:[]};},Date.parse('2026-12-26T12:00:00Z'));
 assert.ok(file&&url.startsWith('https://raw.githubusercontent.com/Home-base-drivers/Home-base-app/surge-readings/surge-readings.json?t='));
 assert.equal(await publicData.loadSharedSurges(async()=>({nope:1})),null);
 assert.match(html,/setInterval\(\(\)=>\{refreshHeatNow\(\);refreshSharedSurges\(\)\},120000\)/);
});

test('the heat shows now even when the route starts later, until the driver picks an hour',()=>{
 const slice=html.slice(html.indexOf('let heatHourPickedAt=0;'),html.indexOf('// New surge batches reach the map')),apply=html.slice(html.indexOf('function applyTimeForecast('),html.indexOf('\nfunction hourColor('));
 const drawn=[],noop=()=>{},ctx={Date,Math,hourlyDestinations:[[],[],[],[{lat:1,lon:1,name:'A',cat:'event'}]],forecastStartTime:new Date(),activeDemandSources:[{}],activeStops:[],routeStopsExpanded:false,selectedDestination:null,document:{visibilityState:'visible'},
  updateEarnings:noop,updateCityPulse:noop,renderDemandGrid:(s,i,when)=>drawn.push(when),$:()=>({}),marketTime:String,marketParts:()=>({hour:1}),renderRouteStopsPanel:noop,renderDemandCoach:noop,renderDestinationPoints:noop,show:noop,demandReason:()=>''};
 vm.createContext(ctx);vm.runInContext(slice+apply,ctx);
 ctx.applyTimeForecast(3);assert.ok(Math.abs(drawn.at(-1)-Date.now())<5000,'route at hour 3, heat at now');
 vm.runInContext('pickHeatHour(3)',ctx);ctx.applyTimeForecast(3);assert.ok(drawn.at(-1)-Date.now()>2.9*3600000,'picked hour shows that hour');
 const n=drawn.length;vm.runInContext('refreshHeatNow()',ctx);assert.equal(drawn.length,n,'a picked hour is not pulled back');
 vm.runInContext('pickHeatHour(0);refreshHeatNow()',ctx);assert.ok(Math.abs(drawn.at(-1)-Date.now())<5000);
});

test('the phone stores only its own readings, not the built-in history',()=>{
 const saved={},src=read('../dist/homebase-demand-history.js');
 const builtIn=JSON.stringify([{id:'uber-baltimore-20261009-1532'},{id:'driver-log:x',record_type:'uber_reference',captured_at:'2026-12-20T12:00:00Z',capture_hour_local:7,area_observations:[]}]);
 const ctx={localStorage:{getItem:()=>builtIn,setItem:(k,v)=>saved[k]=v},Intl,Date,Math,JSON,console};ctx.globalThis=ctx;ctx.window=ctx;vm.createContext(ctx);vm.runInContext(src,ctx);
 assert.deepEqual(JSON.parse(saved.homeBaseDemandBenchmarks).map(r=>r.id),['driver-log:x']);
 assert.ok(ctx.HomeBaseDemandHistory.observationRows().some(r=>r.id==='driver-log:x'));
});

test('a quiet Saturday morning names the next usual surge',()=>{
 let t=Date.parse('2026-12-26T10:30:00-05:00'),found=null;for(let i=0;i<=36&&!found;i++)found=H.usualSurgeAt(new Date(t+i*1800000),[39.31,-76.62]);
 assert.ok(found&&found.usd>=3&&found.at>t&&found.at-t<18*3600000,JSON.stringify(found));
 assert.equal(H.usualSurgeAt(new Date('2026-12-26T10:30:00-05:00'),[39.31,-76.62]),null);
 assert.match(html,/Next usual surge: /);
});

test('panning near home redraws the labels only, not the heat a second time',async()=>{
 const G=require('../dist/homebase-global-heat.js');let home=true,renders=0,moves=0;
 const e=G.create({load:async()=>[],center:()=>[39.3,-76.6],zoom:()=>12,nearHome:()=>home,render:()=>renders++,moved:()=>moves++,status(){}});
 await e.refresh();await e.refresh();assert.deepEqual([renders,moves],[0,2]);
 home=false;await e.refresh();const before=renders;home=true;await e.refresh();assert.equal(renders,before+1,'coming back home draws the heat again');
});

test('a full 12-hour route lookup over 1,500 places stays quick as history grows',()=>{
 const start=performance.now(),base=Date.parse('2026-12-28T07:45:00-05:00');
 for(let h=0;h<12;h++)for(let i=0;i<1500;i++)H.recurrenceAt(39.1+(i%50)*.01,-76.9+Math.floor(i/50)*.02,new Date(base+h*3600000),{route:true});
 assert.ok(performance.now()-start<2500,`${Math.round(performance.now()-start)} ms`);
});
