import {createClient} from 'npm:@supabase/supabase-js@2.117.2';
import {dropboxHandler} from './handler.mjs';
import {makeStore} from './store.mjs';
import {makeScreenshotReader} from '../dispatch/screenshots.mjs';
// verify_jwt must be off: Dropbox's notices are signed by Dropbox and its sign-in return carries a
// one-time ticket. App requests are checked against the driver's session inside the handler.
const env=(name:string)=>Deno.env.get(name),options={auth:{persistSession:false,autoRefreshToken:false}};
const db=createClient(env('SUPABASE_URL')!,env('SUPABASE_SERVICE_ROLE_KEY')!,options);
const apiKey=env('ANTHROPIC_API_KEY'),model=env('CLAUDE_VISION_MODEL')||'claude-sonnet-5-5';
Deno.serve(dropboxHandler({env,store:makeStore(db),reader:apiKey?makeScreenshotReader({apiKey,model,timeoutMs:45000}):null,
 authenticate:async(token:string)=>{const {data,error}=await db.auth.getUser(token.slice(7));if(error)throw error;return data.user;},
 background:(work:Promise<unknown>)=>{const safe=work.catch(()=>{}),run=(globalThis as any).EdgeRuntime;if(typeof run?.waitUntil==='function')run.waitUntil(safe);return safe;}}));
