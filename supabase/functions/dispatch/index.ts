import {createClient} from 'npm:@supabase/supabase-js@2.117.2';
import './engine.js';
import {makeLanguageParser,makeLanguageTranslator} from './language.mjs';
import {makeDispatchHandler} from './handler.mjs';
import {makeVoiceSynthesizer} from './voice.mjs';
import {makeLiveSessionCreator} from './live.mjs';
import {makeHomeBaseAgent,loadOpenMeteoForecast} from './agent.mjs';
import {withAllowedOrigin} from './cors.mjs';
import {makeSurgeReader} from './surge.mjs';
import {makeScreenshotReader} from './screenshots.mjs';
import {makeMilesLog} from './miles.mjs';
import {appFilter} from './records.mjs';
const engine=(globalThis as any).HomeBaseDispatch;
// Text intelligence runs on Claude when ANTHROPIC_API_KEY is set (AI_PROVIDER=openai forces OpenAI).
// GPT voice and GPT Live stay OpenAI-only and switch on only when OPENAI_API_KEY is set; without it
// spoken replies use the phone's own voice and the conversation still uses Home Base AI answers.
const openaiKey=Deno.env.get('OPENAI_API_KEY'),claudeKey=Deno.env.get('ANTHROPIC_API_KEY');
const provider=Deno.env.get('AI_PROVIDER')==='openai'||!claudeKey?'openai':'anthropic';
const textKey=provider==='anthropic'?claudeKey:openaiKey;
// Everyday answers use the small, inexpensive model; only driver-app screenshots
// (photos) use the larger vision model. CLAUDE_MODEL is no longer used for chat so an
// old setting cannot quietly raise the cost of every message.
const claudeModel=Deno.env.get('CLAUDE_CHAT_MODEL')||'claude-haiku-5-5',claudeVisionModel=Deno.env.get('CLAUDE_VISION_MODEL')||'claude-sonnet-5-5',claudeFastModel=Deno.env.get('CLAUDE_FAST_MODEL')||'claude-haiku-5-5';
// Usage, AI memory and conversation turns are written with the service role only, for the
// driver whose sign-in the handler has already verified; drivers cannot write or erase them
// (migration 20261116000000_least_privilege_grants.sql). Reads stay on the driver's own client.
const usageDb=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const fastModel=provider==='anthropic'?claudeFastModel:Deno.env.get('OPENAI_COPILOT_MODEL');
const parseLanguage=makeLanguageParser({engine,provider,apiKey:textKey,model:fastModel});
const translateLanguage=makeLanguageTranslator({provider,apiKey:textKey,model:fastModel});
// GPT voices and GPT Live stay off until an owner sets GPT_VOICE_ENABLED=true (OpenAI must be funded).
// While off, voice questions are answered by Claude and spoken in the phone's own voice; a GPT voice
// request returns configured:false so its usage claim is given back, and GPT Live reports live_unavailable.
const gptVoiceEnabled=Deno.env.get('GPT_VOICE_ENABLED')==='true'&&!!openaiKey;
const synthesizeVoice=gptVoiceEnabled?makeVoiceSynthesizer({apiKey:openaiKey,model:Deno.env.get('OPENAI_TTS_MODEL')||'gpt-4o-mini-tts'}):async()=>({configured:false,provider:'gpt_voice_off'});
const createLiveSession=gptVoiceEnabled?makeLiveSessionCreator({apiKey:openaiKey,liveModel:Deno.env.get('OPENAI_LIVE_MODEL')||'gpt-live-1',backendModel:Deno.env.get('OPENAI_LIVE_BACKEND_MODEL')||'gpt-6-luna'}):null;
// Driver surge screenshots: vision model only, never the chat model.
const surgeReader=provider==='anthropic'&&claudeKey?makeSurgeReader({apiKey:claudeKey,model:claudeVisionModel}):null;
// Every other driving screenshot (earnings, trips, surge, gas, odometer), same vision model.
const screenshotReader=provider==='anthropic'&&claudeKey?makeScreenshotReader({apiKey:claudeKey,model:claudeVisionModel}):null;
// Automatic screenshots live in their own function, which Dropbox itself also calls.
const forwardDropbox=async({token,origin,body}:{token:string,origin:string,body:unknown})=>{
 const r=await fetch(Deno.env.get('SUPABASE_URL')!+'/functions/v1/dropbox',{method:'POST',signal:AbortSignal.timeout(18000),headers:{'Content-Type':'application/json',Authorization:token,apikey:Deno.env.get('SUPABASE_ANON_KEY')!,...(origin?{Origin:origin}:{})},body:JSON.stringify(body)});
 if(r.status===404)return{configured:false};const out:any=await r.json().catch(()=>({}));
 if(!r.ok)throw Object.assign(new Error(out.error||'Dropbox did not answer. Try again in a moment.'),{code:out.code||'dropbox_error'});return out;
};
Deno.serve(withAllowedOrigin(async(request:Request)=>{
 const client=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization:request.headers.get('Authorization')||''}},auth:{persistSession:false,autoRefreshToken:false}});
 const agent=makeHomeBaseAgent({background:typeof (globalThis as any).EdgeRuntime?.waitUntil==='function'?(work:Promise<unknown>)=>(globalThis as any).EdgeRuntime.waitUntil(work):null,provider,apiKey:textKey,fastModel:claudeFastModel,visionModel:provider==='anthropic'?claudeVisionModel:undefined,model:provider==='anthropic'?claudeModel:Deno.env.get('OPENAI_AGENT_MODEL')||Deno.env.get('OPENAI_LIVE_BACKEND_MODEL')||'gpt-6-luna',
  loadMemory:async(userId:string)=>{const {data,error}=await client.from('homebase_agent_memory').select('memory_key,memory_type,content,confidence,source,learned_at').eq('user_id',userId).eq('active',true).order('learned_at',{ascending:false}).limit(80);if(error)throw error;return data||[];},
  loadTurns:async(userId:string,conversationId:string)=>{const {data,error}=await client.from('homebase_agent_turns').select('role,content,created_at').eq('user_id',userId).eq('conversation_id',conversationId).order('created_at',{ascending:false}).limit(60);if(error)throw error;return(data||[]).reverse();},
  // The driver's own saved rows, read with their sign-in so row security applies.
  loadRecords:async(userId:string,what:string,{from,to,platform,limit}:{from:string,to:string,platform?:string,limit:number})=>{
   if(what==='miles'){
    const [own,gas]=await Promise.all([client.from('odometer_readings').select('read_at,odometer').eq('user_id',userId).gte('read_at',from+'T00:00:00Z').lte('read_at',to+'T23:59:59Z').order('read_at').limit(1000),client.from('fuel_fills').select('filled_at,odometer').eq('user_id',userId).not('filled_at','is',null).not('odometer','is',null).gte('filled_at',from+'T00:00:00Z').lte('filled_at',to+'T23:59:59Z').order('filled_at').limit(1000)]);
    if(own.error)throw own.error;if(gas.error)throw gas.error;return[...(own.data||[]),...(gas.data||[]).map((f:any)=>({read_at:f.filled_at,odometer:f.odometer}))];
   }
   const T:any={earnings:['earnings_records','record_id,local_date,started_at,time_precision,platform,amount,pay_type,hours,hours_type,miles,trip_count','local_date','record_id'],trips:['trip_rows','platform,started_at,gross_earnings,normalized','started_at','id'],fuel:['fuel_fills','local_date,filled_at,gallons,total_cost,odometer,full_tank,personal','local_date','fill_id'],surge:['surge_observations','platform,captured_at,area,shown_usd,kind','captured_at','area']};
   const [table,columns,when,tie]=T[what],stamp=what==='trips'||what==='surge',rows:any[]=[];
   for(let offset=0;offset<limit;offset+=1000){
    let q=client.from(table).select(columns).eq('user_id',userId).gte(when,stamp?from+'T00:00:00Z':from).lte(when,stamp?to+'T23:59:59Z':to);
    if(platform&&what!=='fuel')q=q.ilike('platform',appFilter(platform));
    const {data,error}=await q.order(when).order(tie).range(offset,offset+999);if(error)throw error;rows.push(...(data||[]));if((data||[]).length<1000)break;
   }return rows;},
  loadForecast:(location:unknown)=>loadOpenMeteoForecast(location),
  saveTurn:async(userId:string,conversationId:string,role:string,content:string,context:any)=>{const {data,error}=await usageDb.from('homebase_agent_turns').insert({user_id:userId,conversation_id:conversationId,role,content,context}).select('id').single();if(error)throw error;return data?.id;},
  noteLearning:async(userId:string,turnId:number,context:any)=>{const {error}=await usageDb.from('homebase_agent_turns').update({context}).eq('id',turnId).eq('user_id',userId).eq('role','assistant');if(error)throw error;},
  forgetMemories:async(userId:string,keys:string[])=>{const {error}=await usageDb.from('homebase_agent_memory').update({active:false}).eq('user_id',userId).in('memory_key',keys.map(k=>String(k).slice(0,160)));if(error)throw error;},
  upsertMemories:async(userId:string,memories:any[])=>{for(const m of memories){const {error}=await usageDb.from('homebase_agent_memory').upsert({user_id:userId,memory_key:String(m.key).slice(0,160),memory_type:m.type,content:{summary:String(m.summary).slice(0,1200)},confidence:Math.max(0,Math.min(1,Number(m.confidence)||.7)),source:'agent_learning',active:true,learned_at:new Date().toISOString()},{onConflict:'user_id,memory_key'});if(error)throw error;}}
 });
 // Plan checks and GPT Live minutes run as the signed-in driver through
 // security-definer functions; the phone cannot change its own plan or usage.
 const rpc=async(name:string,args?:Record<string,unknown>)=>{const {data,error}=await client.rpc(name,args);if(error)throw Object.assign(new Error(error.message),{code:error.message?.includes('plan_required')?'plan_required':error.message?.includes('voice_minutes_used_up')?'voice_minutes_used_up':undefined});return data;};
 const entitlements={allowance:async()=>({...(await rpc('my_ai_allowance')||{}),gpt_voice:gptVoiceEnabled}),
  claim:async(userId:string,operation:string,image:boolean)=>{const {data,error}=await usageDb.rpc('claim_ai_usage',{p_user:userId,p_operation:operation,p_image:image});if(error)throw Object.assign(new Error(error.message),{code:error.message});return data;},
  release:async(id:number,userId:string)=>{const {error}=await usageDb.rpc('release_ai_usage',{p_usage:id,p_user:userId});if(error)throw error;},start:()=>rpc('start_voice_session'),heartbeat:(id:string)=>rpc('heartbeat_voice_session',{p_session:id}),end:(id:string,reason:string)=>rpc('end_voice_session',{p_session:id,p_reason:reason})};
 return makeDispatchHandler({engine,parseLanguage,translateLanguage,synthesizeVoice,createLiveSession,agent,surgeReader,screenshotReader,forwardDropbox,milesLog:makeMilesLog(client),entitlements,
  loadAgentAnswer:async(userId:string,conversationId:string,id:string)=>{const {data,error}=await client.from('homebase_agent_turns').select('content').eq('user_id',userId).eq('conversation_id',conversationId).eq('role','assistant').eq('context->>clientRequestId',id).order('created_at',{ascending:false}).limit(1).maybeSingle();if(error)throw error;return data;},
  authenticate:async(token:string)=>{const {data,error}=await client.auth.getUser(token.slice(7));if(error)throw error;return data.user;},
  loadState:async(userId:string)=>{const {data,error}=await client.from('driver_dispatch_state').select('settings').eq('user_id',userId).maybeSingle();if(error)throw error;return data?.settings||{};},
  loadTrips:async(userId:string)=>{const {data,error}=await client.from('dispatch_recommendations').select('outcome').eq('user_id',userId).not('outcome','is',null).limit(500);if(error)throw error;return(data||[]).map((r:any)=>r.outcome);}
 })(request);
}));
