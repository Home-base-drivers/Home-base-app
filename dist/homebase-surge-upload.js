// Surge screenshots a driver adds (phase 2 of the surge heat map).
// Empower alert lists are read on the phone for free. Uber surge maps go to Home Base
// AI (the vision model, counted against the plan's screenshot readings). The driver
// checks every zone before it is saved. Only place, app, time and amount are kept:
// never the picture, a rider, an address or earnings. Readings merge in; the same
// app, minute and place is one reading, and nothing saved earlier is replaced.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HomeBaseSurgeUpload=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const TZ='America/New_York';
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const band=v=>v>=9?'very_high':v>=5?'high':v>=2?'elevated':'moderate';
 const norm=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();

 // Offset of New York from UTC at a moment, in minutes (handles daylight time).
 function nyOffset(ms){const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:TZ,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).formatToParts(new Date(ms)).map(x=>[x.type,x.value]));return(Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute)-Math.floor(ms/60000)*60000)/60000;}
 function nyParts(ms){const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:TZ,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).formatToParts(new Date(ms)).map(x=>[x.type,x.value]));return{y:+p.year,m:+p.month,d:+p.day,h:+p.hour,min:+p.minute};}
 function nyTime(y,m,d,h,min){const guess=Date.UTC(y,m-1,d,h,min);return guess-nyOffset(guess)*60000;}

 // A status-bar or alert clock ("5:17", "11:02 PM", "2h ago") placed near the base
 // time (the screenshot file's time). Without AM/PM, the reading closest to it wins.
 function clockToTime(clock,base){
  const b=Number(base);if(!Number.isFinite(b))return NaN;
  const ago=/^(\d{1,3})\s?(m|min|mins|h|hr|hrs)\b.*ago$/i.exec(String(clock||'').trim());
  if(ago)return b-Number(ago[1])*(/^h/i.test(ago[2])?3600000:60000);
  if(/^now$/i.test(String(clock||'').trim()))return b;
  const m=/^(\d{1,2}):(\d{2})\s?([AP]M)?$/i.exec(String(clock||'').trim());if(!m)return NaN;
  let h=Number(m[1])%12;const min=Number(m[2]);if(min>59)return NaN;
  const p=nyParts(b),ampm=m[3]?.toUpperCase();
  const candidates=[];
  for(const dayShift of[-1,0,1])for(const hh of ampm?[h+(ampm==='PM'?12:0)]:[h,h+12]){const t=nyTime(p.y,p.m,p.d+dayShift,hh,min);candidates.push(t);}
  // A screenshot can't be from the future: prefer the latest time at or before the base.
  const past=candidates.filter(t=>t<=b+2*60000).sort((x,y)=>y-x);
  return past.length?past[0]:candidates.sort((x,y)=>Math.abs(x-b)-Math.abs(y-b))[0];
 }

 // Empower lock-screen alerts read on the phone: "Surging $5 Rosemont" with its time.
 const TIME_RE=/\b(\d{1,2}:\d{2}\s?[AP]M)\b|\b(\d{1,3}\s?(?:m|min|h|hr)s?\s+ago)\b|\bnow\b/i;
 function parseEmpowerAlerts(text){
  const lines=String(text||'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean),out=[];
  lines.forEach((line,i)=>{
   const m=/surg\w*[^$\d]{0,12}\$\s?(\d{1,3}(?:\.\d{1,2})?)\s*(?:in\s+|at\s+|[-–:]\s*)?([A-Za-z][A-Za-z .'&-]{2,40})/i.exec(line);
   if(!m)return;const usd=Number(m[1]);if(!(usd>0&&usd<=100))return;
   const place=m[2].replace(TIME_RE,'').replace(/\s+(?:now|ago)$/i,'').trim();
   const t=[line,lines[i-1]||'',lines[i+1]||''].map(l=>TIME_RE.exec(l)).find(Boolean);
   out.push({place,usd,kind:'alert',time:t?(t[1]||t[2]||t[0]).trim():null});
  });
  return out;
 }

 // Place names already on Home Base's surge map (and their coordinates).
 function gazetteer(rows){
  const map=new Map();
  for(const row of rows||[])for(const item of row.area_observations||[])if(Number.isFinite(item.lat)&&Number.isFinite(item.lon)){
   const names=[item.area,...String(item.area||'').split(/\s*[\/&,]\s*/)];
   for(const n of names){const k=norm(n);if(k.length>=3&&!map.has(k))map.set(k,{area:item.area,lat:item.lat,lon:item.lon});}
  }
  return map;
 }
 function placeZone(zone,gaz){
  const k=norm(zone.place);
  const hit=gaz.get(k)||[...gaz.entries()].find(([name])=>name.length>=4&&(k.startsWith(name+' ')||k===name))?.[1];
  if(hit)return{area:zone.place,lat:hit.lat,lon:hit.lon,spatial_confidence:'named_place'};
  if(Number.isFinite(zone.lat)&&Number.isFinite(zone.lon))return{area:zone.place,lat:zone.lat,lon:zone.lon,spatial_confidence:'approximate'};
  return null;
 }

 // One checked screenshot becomes one surge record, in the same shape as stored history.
 function toRecord(reading,{capturedAt,market='Baltimore metro',gaz,via='ai',now=Date.now()}){
  const platform=reading.app==='empower'?'empower':'uber',at=Number(capturedAt);if(!Number.isFinite(at))return null;
  const iso=new Date(at).toISOString(),p=nyParts(at);
  const zones=(reading.zones||[]).filter(z=>z.keep!==false);
  const items=[],notifications=[];
  for(const z of zones){const place=placeZone(z,gaz);if(!place)continue;
   const zt=platform==='empower'&&z.time?clockToTime(z.time,at):at,ziso=new Date(Number.isFinite(zt)?zt:at).toISOString();
   items.push({area:place.area,band:platform==='empower'?'high':band(z.usd),lat:place.lat,lon:place.lon,radiusKm:1.6,spatial_confidence:place.spatial_confidence,shown_usd:z.usd,...(platform==='uber'?{metric_type:z.kind==='active_hour'?'uber_active_hour_bonus':'uber_map_bonus'}:{})});
   if(platform==='empower')notifications.push({at:ziso,surge_usd:z.usd,area:place.area});}
  if(!items.length)return null;
  const stamp=`${p.y}${String(p.m).padStart(2,'0')}${String(p.d).padStart(2,'0')}-${String(p.h).padStart(2,'0')}${String(p.min).padStart(2,'0')}`;
  const firstAt=notifications.length?notifications.map(n=>n.at).sort()[0]:iso;
  return{id:`driver-${platform}-${stamp}-${items.map(i=>norm(i.area)).join('-').slice(0,40).replace(/ /g,'')}`,record_type:platform+'_reference',
   source:`Driver ${platform==='uber'?'Uber map':'Empower alerts'} screenshot · read ${via==='ai'?'by Home Base AI':'on the phone'}, checked by the driver`,
   provenance:'SCREENSHOT-DERIVED',observed_at:new Date(now).toISOString(),captured_at:firstAt,capture_hour_local:nyParts(Date.parse(firstAt)).h,
   market,review_status:'driver_checked',area_observations:items,...(notifications.length?{notifications}:{})};
 }
 function cloudRows(record){
  const platform=record.record_type==='empower_reference'?'empower':'uber';
  return record.area_observations.map((item,i)=>({platform,captured_at:record.notifications?.[i]?.at||record.captured_at,area:item.area,lat:item.lat,lon:item.lon,shown_usd:item.shown_usd,kind:platform==='empower'?'alert':item.metric_type==='uber_active_hour_bonus'?'active_hour':'per_trip',market:record.market}));
 }

 // ---------- Phone screen ----------
 async function downscale(file,max=1600){
  const url=URL.createObjectURL(file);
  try{const img=await new Promise((ok,bad)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>bad(Error('That image could not be opened.'));i.src=url;});
   const k=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight)),c=document.createElement('canvas');c.width=Math.round(img.naturalWidth*k);c.height=Math.round(img.naturalHeight*k);
   c.getContext('2d').drawImage(img,0,0,c.width,c.height);return c.toDataURL('image/jpeg',.85);}
  finally{URL.revokeObjectURL(url);}
 }
 const localInput=ms=>{const p=nyParts(ms);return`${p.y}-${String(p.m).padStart(2,'0')}-${String(p.d).padStart(2,'0')}T${String(p.h).padStart(2,'0')}:${String(p.min).padStart(2,'0')}`;};
 const fromLocalInput=v=>{const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v||'');return m?nyTime(+m[1],+m[2],+m[3],+m[4],+m[5]):NaN;};
 let pending=[];
 async function readFile(file,status){
  const base=file.lastModified||Date.now(),ai=window.HomeBaseInternalAI;
  // Empower alert lists are plain text: read them on the phone first, for free.
  if(ai?._readText){try{const text=await ai._readText(file);const zones=parseEmpowerAlerts(text);if(zones.length)return{app:'empower',zones,via:'phone',base,clock:null};}catch{}}
  const backend=window.HomeBaseAccounts?.backend;
  if(!backend?.evaluateDispatch)throw Object.assign(Error('Sign in to read Uber surge maps with Home Base AI.'),{code:'sign_in'});
  status('Reading '+file.name+' with Home Base AI…');
  const r=await backend.evaluateDispatch({operation:'surge-read',image:await downscale(file),market:window.HomeBaseCopilot?.liveContext?.()?.market||'Baltimore metro'});
  return{...r,via:'ai',base};
 }
 function render(box){
  const list=box.querySelector('#hbSurgeReview');
  if(!pending.length){list.innerHTML='';return;}
  list.innerHTML=pending.map((p,i)=>`<div class="hb-surge-shot" data-shot="${i}"><div class="hb-surge-head"><b>${p.app==='empower'?'Empower alerts':'Uber map'}</b><label>Time <input type="datetime-local" data-time="${i}" value="${esc(localInput(p.capturedAt))}"></label></div>`+
   (p.zones.length?`<table class="shift-history"><thead><tr><th>KEEP</th><th>PLACE</th><th>$</th>${p.app==='empower'?'<th>ALERT TIME</th>':''}</tr></thead><tbody>`+p.zones.map((z,j)=>`<tr><td><input type="checkbox" data-keep="${i}:${j}" ${z.keep===false?'':'checked'} aria-label="Keep ${esc(z.place)}"></td><td>${esc(z.place)}${z.placed?'':' <small>(not on the map yet, skipped)</small>'}</td><td>+$${esc(z.usd)}${z.kind==='active_hour'?'/hr':''}</td>${p.app==='empower'?`<td>${esc(z.time||'screenshot time')}</td>`:''}</tr>`).join('')+'</tbody></table>':'<p class="earnings-data-note">No surge zones found on this screenshot.</p>')+'</div>').join('')+
   '<div class="inline-actions"><button type="button" class="primary-action" id="hbSurgeSave">SAVE SURGE READINGS</button><button type="button" class="secondary-action" id="hbSurgeClear">DISCARD</button></div>';
  list.querySelectorAll('[data-time]').forEach(el=>el.onchange=()=>{const t=fromLocalInput(el.value);if(Number.isFinite(t))pending[+el.dataset.time].capturedAt=t;});
  list.querySelectorAll('[data-keep]').forEach(el=>el.onchange=()=>{const[i,j]=el.dataset.keep.split(':').map(Number);pending[i].zones[j].keep=el.checked;});
  list.querySelector('#hbSurgeClear').onclick=()=>{pending=[];render(box);box.querySelector('#hbSurgeStatus').textContent='Discarded. Nothing was saved.';};
  list.querySelector('#hbSurgeSave').onclick=()=>save(box);
 }
 async function save(box){
  const H=window.HomeBaseDemandHistory,status=box.querySelector('#hbSurgeStatus');if(!H?.addDriverReadings)return;
  const gaz=gazetteer(H.observationRows()),records=pending.map(p=>toRecord(p,{capturedAt:p.capturedAt,gaz,via:p.via})).filter(Boolean);
  const local=H.addDriverReadings(records);let cloud='';
  const backend=window.HomeBaseAccounts?.backend;
  if(backend?.saveSurgeObservations&&records.length){try{const r=await backend.saveSurgeObservations(records.flatMap(cloudRows));cloud=' Saved to your account.';if(r?.duplicates)cloud+=` ${r.duplicates} already there.`;}catch{cloud=' Saved on this phone; your account will get them when you are online and signed in.';}}
  pending=[];render(box);
  status.textContent=local.added?`Added ${local.added} surge reading${local.added===1?'':'s'} to your heat map.${local.duplicates?` ${local.duplicates} were already saved.`:''}${cloud}`:local.duplicates?'Those readings were already saved.':'Nothing to save: no zones were kept or placed.';
  try{const c=window.HomeBaseHeatControls;c?.setSurgeApps?.(c.getSurgeApps?.()||'both');}catch{}
 }
 function mount(rootEl){
  if(!rootEl||rootEl.querySelector('#hbSurgeShots'))return;
  const box=document.createElement('section');box.id='hbSurgeShots';box.className='workspace-section';
  box.innerHTML='<h3>SURGE SCREENSHOTS</h3><p class="earnings-data-note">Add screenshots of the Uber surge map or Empower surge alerts. Empower alerts are read on this phone for free; Uber maps are read by Home Base AI and use your plan\'s screenshot readings. You check every zone before it is saved. Only the place, app, time and amount are kept, never the picture.</p>'+
   '<label class="csv-upload"><svg viewBox="0 0 24 24"><path d="M12 3v12M7 8l5-5 5 5M4 15v5h16v-5"/></svg><div><b>Add surge screenshots</b><span>Uber map · Empower alerts</span></div><em>CHOOSE</em><input id="hbSurgeInput" type="file" accept="image/*" multiple></label>'+
   '<p class="earnings-data-note" id="hbSurgeStatus" role="status"></p><div id="hbSurgeReview"></div>';
  const anchor=rootEl.querySelector('#hbScreenshotTrips');if(anchor)anchor.after(box);else rootEl.append(box);
  const status=box.querySelector('#hbSurgeStatus');
  box.querySelector('#hbSurgeInput').onchange=async e=>{
   const files=[...(e.target.files||[])].slice(0,20);e.target.value='';if(!files.length)return;
   const gaz=gazetteer(window.HomeBaseDemandHistory?.observationRows?.()||[]);
   for(const [n,file] of files.entries()){
    status.textContent=`Reading screenshot ${n+1} of ${files.length}…`;
    try{const r=await readFile(file,t=>status.textContent=t);
     if(!['uber','empower'].includes(r.app)||!r.zones?.length){status.textContent=`Screenshot ${n+1}: no Uber or Empower surge found.`;continue;}
     const at=r.clock?clockToTime(r.clock,r.base):r.base;
     pending.push({app:r.app,via:r.via,capturedAt:Number.isFinite(at)?at:r.base,zones:r.zones.map(z=>({...z,keep:true,placed:!!placeZone(z,gaz)}))});
    }catch(error){status.textContent=error.message||'That screenshot could not be read.';if(['sign_in','daily_images_used_up','plan_required'].includes(error.code))break;}
   }
   if(pending.length)status.textContent='Check the zones and times, then save.';
   render(box);
  };
 }
 if(typeof window!=='undefined'&&typeof document!=='undefined'){
  const hook=()=>{if(typeof window.renderEarningsPanel!=='function')return false;const base=window.renderEarningsPanel;window.renderEarningsPanel=function(...args){const out=base.apply(this,args);try{mount(document.getElementById('workspaceContent'));}catch{}return out;};return true;};
  if(!hook())window.addEventListener('load',hook,{once:true});
 }
 return{parseEmpowerAlerts,clockToTime,gazetteer,placeZone,toRecord,cloudRows,mount};
});
