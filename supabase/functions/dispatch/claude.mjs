// Claude (Anthropic Messages API) for Home Base text intelligence: the agent, chat,
// command understanding and translation. Claude has no realtime voice, so spoken
// replies use the phone's own voice; GPT Live stays optional when OpenAI is funded.
import {providerFailure} from './errors.mjs';
export const CLAUDE_URL='https://api.anthropic.com/v1/messages';
// An organization-level API key must name the workspace to bill
// (ANTHROPIC_WORKSPACE_ID); a workspace-scoped key needs nothing extra.
export function claudeHeaders(apiKey,workspaceId=globalThis.Deno?.env?.get?.('ANTHROPIC_WORKSPACE_ID')){
 const h={'x-api-key':apiKey,'anthropic-version':'2023-06-01','content-type':'application/json'};
 if(workspaceId&&/^[A-Za-z0-9_-]{4,80}$/.test(String(workspaceId).trim()))h['anthropic-workspace-id']=String(workspaceId).trim();
 return h;
}
export const WEB_SEARCH={type:'web_search_20250305',name:'web_search',max_uses:3};

// Claude needs alternating user/assistant turns that start with the user.
export function claudeMessages(turns){
 const out=[];
 for(const t of turns||[]){const role=t.role==='assistant'?'assistant':'user',content=t.content;if(!content||(typeof content==='string'&&!content.trim()))continue;
  if(!out.length&&role==='assistant')continue;
  const last=out[out.length-1];
  if(last&&last.role===role&&typeof last.content==='string'&&typeof content==='string')last.content+='\n\n'+content;
  else out.push({role,content});}
 return out;
}
export function claudeTools(tools){return(tools||[]).map(t=>t.type==='function'?{name:t.name,description:t.description,input_schema:t.parameters}:t);}
export function claudeImage(dataUrl){const m=/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl||''));if(!m)return null;return{type:'image',source:{type:'base64',media_type:m[1]==='image/jpg'?'image/jpeg':m[1],data:m[2]}};}
export function textOf(message){return(message?.content||[]).filter(b=>b.type==='text').map(b=>b.text||'').join('').trim();}
export function sourcesOf(message){const seen=new Map();for(const b of message?.content||[])for(const c of b.citations||[])if(c?.url&&!seen.has(c.url))seen.set(c.url,c.title||c.url);return[...seen].slice(0,5).map(([url,title])=>({url,title}));}
export function toolCalls(message){return(message?.content||[]).filter(b=>b.type==='tool_use').map(b=>({callId:b.id,name:b.name,arguments:b.input||{}}));}

// One request, continuing the server-side search loop if Claude pauses (pause_turn).
export async function callClaude({apiKey,fetchImpl=fetch,timeoutMs=60000,stage='messages',...body}){
 let messages=body.messages,last=null;
 for(let round=0;round<3;round++){
  let response;
  try{response=await fetchImpl(CLAUDE_URL,{method:'POST',signal:AbortSignal.timeout(timeoutMs),headers:claudeHeaders(apiKey),body:JSON.stringify({...body,messages})});}
  catch(error){if(error?.name==='TimeoutError'||error?.name==='AbortError')throw Object.assign(new Error('Home Base AI took too long to answer.'),{code:'ai_timeout'});throw error;}
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw providerFailure(response,payload,stage,'Anthropic');
  last=last?{...payload,content:[...last.content,...(payload.content||[])]}:payload;
  if(payload.stop_reason!=='pause_turn')return last;
  messages=[...messages,{role:'assistant',content:payload.content||[]}];
 }
 return last;
}
// Structured output: ask for one tool call and return its input. Newer Claude models (Opus and
// Sonnet 5.5 and later, Fable 5.1 and later) answer 400 to a forced tool call, so only models
// known to accept one get it; the rest are told to call the tool and get room to think first.
const TAKES_FORCED_TOOL=/^claude-(haiku-|(opus|sonnet)-(4-\d+|5)$)/;
export async function claudeJson({apiKey,model,system,user,name,schema,maxTokens=600,fetchImpl,timeoutMs=15000,stage}){
 const tools=[{name,description:'Return the result.',input_schema:schema}],messages=[{role:'user',content:user}];
 const request=TAKES_FORCED_TOOL.test(String(model))?{max_tokens:maxTokens,system,messages,tools,tool_choice:{type:'tool',name}}
  :{max_tokens:Math.max(maxTokens,4096),output_config:{effort:'low'},system:system+'\n\nReturn your result only by calling the '+name+' tool, exactly once.',messages,tools,tool_choice:{type:'auto'}};
 const message=await callClaude({apiKey,fetchImpl,timeoutMs,stage,model,...request});
 const call=(message.content||[]).find(b=>b.type==='tool_use'&&b.name===name);
 if(!call)throw Object.assign(new Error('Home Base AI returned no answer.'),{code:'ai_empty',provider_code:String(message.stop_reason||'none'),provider_stage:stage});
 return call.input||{};
}
