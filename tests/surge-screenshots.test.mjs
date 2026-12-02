import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {makeDispatchHandler} from '../supabase/functions/dispatch/handler.mjs';
import {makeSurgeReader,cleanSurgeReading} from '../supabase/functions/dispatch/surge.mjs';
const require=createRequire(import.meta.url);
const D=require('../dist/homebase-dispatch.js');
const H=require('../dist/homebase-demand-history.js');
const S=require('../dist/homebase-surge-upload.js');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const PNG='data:image/png;base64,iVBORw0KGgo=';

test('server reading keeps only surge facts: place, amount, kind, clock', ()=>{
 const r=cleanSurgeReading({app:'uber',screen:'surge_map',clock:'5:17',rider:'Jane',zones:[
  {place:'Towson',usd:11,kind:'per_trip',lat:39.4,lon:-76.6,address:'123 Main St'},
  {place:'Cockeysville',usd:'10.004',kind:'per_trip'},
  {place:'',usd:5,kind:'per_trip'},{place:'Typo',usd:400,kind:'per_trip'},{place:'Zero',usd:0,kind:'per_trip'}]});
 assert.deepEqual(Object.keys(r).sort(),['app','clock','screen','zones']);
 assert.deepEqual(r.zones.map(z=>[z.place,z.usd]),[['Towson',11],['Cockeysville',10]]);
 assert.ok(!JSON.stringify(r).includes('Main St')&&!JSON.stringify(r).includes('Jane'));
 assert.deepEqual(cleanSurgeReading({app:'uber',screen:'other',zones:[{place:'X',usd:3,kind:'per_trip'}]}).zones,[]);
});

test('surge screenshots go to the vision model with the picture and come back cleaned', async ()=>{
 let body=null;
 const reader=makeSurgeReader({apiKey:'k',model:'claude-sonnet-5-5',fetchImpl:async(url,init)=>{body=JSON.parse(init.body);return new Response(JSON.stringify({stop_reason:'tool_use',content:[{type:'tool_use',name:'surge_reading',input:{app:'empower',screen:'surge_alerts',clock:null,zones:[{place:'Rosemont',usd:9,kind:'alert',time:'7:51 AM'}]}}]}),{status:200});}});
 const r=await reader({image:PNG,market:'Baltimore metro'});
 assert.equal(body.model,'claude-sonnet-5-5');
 assert.ok(body.messages[0].content.some(c=>c.type==='image'));
 assert.equal(r.zones[0].place,'Rosemont');
 await assert.rejects(reader({image:'not an image'}),{code:'bad_image'});
});

test('reading a surge screenshot is counted as one screenshot reading on the plan', async ()=>{
 const claims=[];
 const handler=makeDispatchHandler({engine:D,authenticate:async()=>({id:'driver'}),loadState:async()=>({}),loadTrips:async()=>[],
  surgeReader:async({image})=>({app:'uber',screen:'surge_map',clock:'5:17',zones:[],image:!!image}),
  entitlements:{claim:async(user,op,image)=>{claims.push([op,image]);return{usage_id:1};},release:async()=>{}}});
 const res=await handler(new Request('https://x.test',{method:'POST',headers:{Authorization:'Bearer t'},body:JSON.stringify({operation:'surge-read',image:PNG})}));
 assert.equal(res.status,200);
 assert.deepEqual(claims,[['surge-read',true]]);
 const off=makeDispatchHandler({engine:D,authenticate:async()=>({id:'driver'}),loadState:async()=>({}),loadTrips:async()=>[]});
 assert.equal((await off(new Request('https://x.test',{method:'POST',headers:{Authorization:'Bearer t'},body:JSON.stringify({operation:'surge-read',image:PNG})}))).status,503);
});

test('Empower alert lists are read on the phone, with each alert time', ()=>{
 const alerts=S.parseEmpowerAlerts('Empower Driver 7:51 AM\nSurging $9 Rosemont\nEmpower Driver 7:54 AM\nSurging $6 Frankford\nAverage suggested surge $1\nSurging $5 Mondawmin 2h ago');
 assert.deepEqual(alerts.map(a=>[a.place,a.usd,a.time]),[['Rosemont',9,'7:51 AM'],['Frankford',6,'7:54 AM'],['Mondawmin',5,'2h ago']]);
});

test('status-bar clocks land on the right day, and never in the future', ()=>{
 const base=Date.parse('2026-12-02T17:30:00-05:00');
 assert.equal(new Date(S.clockToTime('5:17',base)).toISOString(),'2026-12-02T22:17:00.000Z');
 assert.equal(new Date(S.clockToTime('11:58 PM',Date.parse('2026-12-03T00:05:00-05:00'))).toISOString(),'2026-12-03T04:58:00.000Z');
 assert.equal(S.clockToTime('2h ago',base),base-2*3600000);
});

test('checked readings merge into the map, count once, and show live for an hour', ()=>{
 const gaz=S.gazetteer(H.observationRows());
 const at=Date.parse('2026-12-02T17:17:00-05:00');
 const rec=S.toRecord({app:'uber',zones:[{place:'Towson',usd:11,kind:'per_trip'},{place:'Nowhere Placeville',usd:4,kind:'per_trip'}]},{capturedAt:at,gaz,now:at+60000});
 assert.equal(rec.area_observations.length,1,'unplaced zones are skipped');
 assert.equal(rec.review_status,'driver_checked');
 assert.deepEqual(H.addDriverReadings([rec],at+60000),{added:1,duplicates:0});
 // The same screenshot again (same app, minute and place) is a duplicate, not a second reading.
 assert.deepEqual(H.addDriverReadings([{...rec,id:rec.id+'-again'}],at+60000),{added:0,duplicates:1});
 const live=H.liveSources(at+15*60000).filter(s=>s.tags.liveReading);
 assert.equal(live.length,1);
 assert.ok(live[0].tags.boostUsdPerHour<11&&live[0].tags.boostUsdPerHour>8,'fades with age');
 assert.equal(H.liveSources(at+61*60000).filter(s=>s.tags.liveReading).length,0,'gone after an hour');
 try{H.setPlatformView('empower');assert.equal(H.liveSources(at+15*60000).filter(s=>s.tags.liveReading).length,0);}finally{H.setPlatformView('both');}
 assert.deepEqual(S.cloudRows(rec).map(r=>[r.platform,r.area,r.shown_usd,r.kind]),[['uber','Towson',11,'per_trip']]);
});

test('the app loads the surge screen and the heat map draws live readings', ()=>{
 const html=read('../dist/index.html'),heat=read('../dist/homebase-heat.js'),sw=read('../dist/sw.js');
 assert.match(html,/<script src="homebase-surge-upload\.js\?v=\d+"><\/script>/);
 assert.match(sw,/homebase-surge-upload\.js\?v=\d+/);
 assert.ok(heat.includes('historyApi.liveSources(this._when)'));
 const ui=read('../dist/homebase-surge-upload.js');
 assert.ok(ui.includes('never the picture')&&ui.includes('SAVE SURGE READINGS'));
});
