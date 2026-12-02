// Reads one driver surge screenshot (Uber Driver map, or Empower Driver alerts) with
// the vision model and returns only surge facts: place, amount, kind and the clock.
// Rider names, addresses, earnings and anything else on the screen are never returned.
import {claudeJson,claudeImage} from './claude.mjs';

const SCHEMA={type:'object',additionalProperties:false,properties:{
 app:{type:'string',enum:['uber','empower','other']},
 screen:{type:'string',enum:['surge_map','surge_alerts','other']},
 clock:{type:['string','null'],description:'Status-bar clock exactly as shown, like 5:17 or 11:02 PM. Null if not visible.'},
 zones:{type:'array',maxItems:40,items:{type:'object',additionalProperties:false,properties:{
  place:{type:'string',description:'Nearest printed map label or alert area name, like Towson or Fells Point.'},
  usd:{type:'number',description:'Dollar amount shown, like 12 for +$12.00.'},
  kind:{type:'string',enum:['per_trip','active_hour','alert']},
  time:{type:['string','null'],description:'Alert time if the alert shows one, like 7:51 AM or 2h ago.'},
  lat:{type:['number','null']},lon:{type:['number','null']}},required:['place','usd','kind']}}},
 required:['app','screen','zones']};

const SYSTEM=`You read a rideshare driver's screenshot for Home Base, a driver app.
Return only surge facts: each surge zone or alert with its place and dollar amount.
- Uber map "+$X" badges are per_trip. "+$X/active hour" promotions are active_hour. Wait-time chips ("1-5 min") are not money: skip them.
- Empower "Surging $X <area>" alerts are kind "alert"; skip "average suggested surge" lines.
- place is the closest printed map label or the alert's area. Give lat/lon only when you can place it from printed labels and roads; otherwise null.
- Never return rider names, street addresses, earnings, card numbers or other personal details.
- If the screen is not a surge map or surge alert list, set screen to "other" and zones to [].`;

const num=v=>Number.isFinite(Number(v))?Number(v):null;
export function cleanSurgeReading(raw){
 const app=['uber','empower'].includes(raw?.app)?raw.app:'other',screen=['surge_map','surge_alerts'].includes(raw?.screen)?raw.screen:'other';
 const clock=typeof raw?.clock==='string'&&/^\d{1,2}:\d{2}(\s?[AP]M)?$/i.test(raw.clock.trim())?raw.clock.trim():null;
 const zones=(Array.isArray(raw?.zones)?raw.zones:[]).slice(0,40).map(z=>{
  const usd=num(z?.usd),lat=num(z?.lat),lon=num(z?.lon);
  const place=String(z?.place||'').replace(/[^\p{L}\p{N} .,'&/()-]/gu,'').trim().slice(0,60);
  if(!place||usd===null||usd<=0||usd>100)return null;
  return{place,usd:Math.round(usd*100)/100,kind:['per_trip','active_hour','alert'].includes(z?.kind)?z.kind:(app==='empower'?'alert':'per_trip'),
   time:typeof z?.time==='string'?z.time.trim().slice(0,20):null,
   lat:lat!==null&&Math.abs(lat)<=90?lat:null,lon:lon!==null&&Math.abs(lon)<=180?lon:null};
 }).filter(Boolean);
 return{app,screen,clock,zones:screen==='other'?[]:zones};
}

export function makeSurgeReader({apiKey,model,fetchImpl=fetch,timeoutMs=30000}={}){
 return async({image,market='',hint=''}={})=>{
  if(!apiKey||!model)throw Object.assign(new Error('Home Base AI is not set up.'),{code:'ai_not_configured'});
  const picture=claudeImage(image);
  if(!picture||String(image).length>5_000_000)throw Object.assign(new Error('That screenshot could not be read.'),{code:'bad_image'});
  const text=`Driver market: ${String(market).slice(0,60)||'unknown'}. ${String(hint).slice(0,80)}`.trim();
  const raw=await claudeJson({apiKey,model,fetchImpl,timeoutMs,stage:'surge',maxTokens:1500,system:SYSTEM,name:'surge_reading',schema:SCHEMA,user:[{type:'text',text},picture]});
  return cleanSurgeReading(raw);
 };
}
