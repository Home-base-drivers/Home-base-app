import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require=createRequire(import.meta.url);
const H=require('../dist/homebase-demand-history.js');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

test('November surge history (Nov 6-30) is in the app, Uber and Empower kept as separate records',()=>{
 const rows=H.observationRows().filter(r=>/^(uber-baltimore-202611(0[6-9]|[12]\d|30)|empower-baltimore-202611(0[6-9]|[12]\d|30)-hd-)/.test(r.id));
 const uber=rows.filter(r=>r.record_type==='uber_reference'),empower=rows.filter(r=>r.record_type==='empower_reference');
 assert.ok(uber.length>=100&&empower.length>=25,`uber ${uber.length} empower ${empower.length}`);
 assert.ok(rows.some(r=>r.id==='uber-baltimore-20261130-2319'));
 for(const r of rows){
  assert.ok(Number.isFinite(r.capture_hour_local)&&r.captured_at,r.id);
  // Dollars per trip, dollars per active hour (kept apart), or a map checked with no dollar zones.
  for(const a of r.area_observations){assert.ok(Number.isFinite(a.lat)&&Number.isFinite(a.lon)&&(a.shown_usd>0||a.metric_type==='uber_active_hour_bonus'&&a.active_hour_usd>0&&a.shown_usd==null||a.band==='calm'),r.id+' '+a.area);}
 }
 // Shared logs only: no rider names, streets or earnings in the stored text.
 assert.ok(!rows.some(r=>/rider name|\$\d+\.\d\d per online hour|odometer/i.test(JSON.stringify(r))));
});

test('surge history switch shows Uber or Empower alone and never blends them',()=>{
 const weekdayMorning=new Date('2026-12-08T07:50:00-05:00'); // Tue: Empower west-side wave
 try{
  H.setPlatformView('both');const both=H.recurrenceAt(39.3065,-76.653,weekdayMorning);
  assert.ok(both.platforms.empower>0);
  H.setPlatformView('uber');const uberOnly=H.recurrenceAt(39.3065,-76.653,weekdayMorning);
  assert.equal(uberOnly.platforms.empower,0);
  H.setPlatformView('empower');const empowerOnly=H.recurrenceAt(39.3065,-76.653,weekdayMorning);
  assert.equal(empowerOnly.platforms.uber,0);
  assert.equal(empowerOnly.platforms.empower,both.platforms.empower);
  assert.equal(H.setPlatformView('nonsense'),'both');
 }finally{H.setPlatformView('both');}
});

test('heat menu offers Both, Uber and Empower and redraws the map',()=>{
 const copilot=read('../dist/homebase-copilot.js'),html=read('../dist/index.html');
 for(const v of ['both','uber','empower'])assert.ok(copilot.includes(`data-surge-apps="${v}"`),v);
 assert.match(html,/setSurgeApps:view=>\{[^}]*setPlatformView[^}]*renderDemandGrid/);
});

test('Refresh does not zoom or move the map while the driver is looking around',()=>{
 const html=read('../dist/index.html');
 assert.ok(html.includes('if(Date.now()-mapTouchedAt>=20*60000)liveMap.flyTo([lat,lon],13'));
 assert.ok(!/configurePlatforms\(locale\);liveMap\.flyTo/.test(html));
});
