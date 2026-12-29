// Reads what is new in one driver's Home Base folder. Runs in the background after Dropbox says
// something changed, or when the driver opens the app. Each picture is one claim in the same usage
// ledger as a picture added by hand, so this can never cost more than the driver's plan allows.
import {DropboxError,PICTURE,UNREADABLE,MAX_BYTES,openToken} from './api.mjs';
import {takenInFile,takenInName} from './taken.mjs';
const LIMITS=['daily_images_used_up','daily_messages_used_up','monthly_messages_used_up','free_pool_used_up','email_unconfirmed'];
// Messages left alone each day so automatic reading cannot use up the driver's questions.
export const KEEP_FOR_CHAT={free:4,plus:15,pro:15},KEEP_DAYS=30;
const limitOf=e=>LIMITS.find(c=>(String(e?.message||'')+' '+String(e?.code||'')).includes(c));
const day=86_400_000;

// store: the database calls (see index.ts). Returns {read, left, paused, again}.
export async function readFolder({userId,store,dropbox,secret,reader,now=Date.now,budgetMs=85_000,lanes=3,log=()=>{}}){
 const run=await store.claim(userId);if(!run)return null;
 const started=now();let read=0,paused=null,again=false;
 try{
  const access=await dropbox.access(await openToken(run.token_cipher,userId,secret));
  let cursor=run.folder_cursor||null;
  for(let page=0;page<40;page++){
   let r;try{r=await dropbox.changes(access,cursor);}catch(e){if(e.code==='reset'&&cursor){cursor=null;continue;}throw e;}
   const fresh=(r.entries||[]).filter(f=>f['.tag']==='file'&&f.content_hash&&f.id&&(PICTURE.test(f.name)||UNREADABLE.test(f.name))&&Date.parse(f.client_modified||f.server_modified)>=now()-KEEP_DAYS*day).map(f=>{
    const unreadable=UNREADABLE.test(f.name)||Number(f.size)>MAX_BYTES;
    return{user_id:userId,file_id:f.id,content_hash:f.content_hash,name:String(f.name).slice(-160),modified_at:f.client_modified||f.server_modified,...(unreadable?{status:'failed'}:{status:'waiting'})};});
   if(fresh.length)await store.addShots(fresh);
   // The cursor moves only after its pictures are safely listed.
   cursor=r.cursor;await store.saveCursor(userId,cursor);if(!r.has_more)break;
  }
  const waiting=await store.waiting(userId,new Date(now()-KEEP_DAYS*day).toISOString(),120),next=waiting.slice();
  const one=async shot=>{
   let claim=null;
   try{claim=await store.claimUsage(userId);}catch(e){paused=limitOf(e)||'unavailable';return;}
   if(Number(claim.messages_left_today)<(KEEP_FOR_CHAT[claim.plan]??4)){await store.releaseUsage(claim.usage_id,userId);paused='kept_for_chat';return;}
   try{
    const image=await dropbox.picture(access,shot.file_id);
    const taken=takenInFile(await dropbox.head(access,shot.file_id).catch(()=>new ArrayBuffer(0)))||takenInName(shot.name);
    const reading=await reader({image});
    // A picture that is not about driving is forgotten, not shown: only its fingerprint stays.
    await store.finishShot(shot.id,reading.screen==='other'?{status:'done',reading:null}:{status:'read',reading,taken_local:taken});read++;
   }catch(e){
    // Nothing was billed when Dropbox or the AI service refused before reading.
    const refused=e instanceof DropboxError||['ai_not_configured','ai_no_credit','bad_image'].includes(e?.code)||[400,401,403,404,413,429,529].includes(Number(e?.provider_status));
    if(refused)await store.releaseUsage(claim.usage_id,userId).catch(()=>{});
    if(['ai_not_configured','ai_no_credit'].includes(e?.code)||[401,403,429,529].includes(Number(e?.provider_status))||e?.code==='busy'){paused='unavailable';return;}
    if(e instanceof DropboxError&&e.status===401)throw e;
    log({stage:'shot',code:e?.code||'failed'});
    const attempts=(shot.attempts||0)+1,gone=e instanceof DropboxError&&['path','not_found','bad_picture','unsupported_image','unsupported_extension','conversion_error'].includes(e.code);
    await store.finishShot(shot.id,{attempts,...(gone||attempts>=3?{status:'failed'}:{})});
   }
  };
  let broken=null;
  await Promise.all(Array.from({length:lanes},async()=>{while(next.length&&!paused&&!broken&&now()-started<budgetMs){try{await one(next.shift());}catch(e){broken=e;}}}));
  if(broken)throw broken;
  // More to do and this run got somewhere: ask for another run instead of overstaying this one.
  if(!paused&&read&&(next.length||waiting.length===120))again=true;
 }catch(e){
  // The driver removed Home Base in Dropbox, or the token no longer opens: ask them to connect again.
  if(e instanceof DropboxError&&(e.status===401||['invalid_grant','token_unreadable','expired_access_token','invalid_access_token'].includes(e.code))){await store.needsReconnect(userId);log({stage:'folder',code:'reconnect'});}
  else{paused='unavailable';log({stage:'folder',code:e?.code||'failed'});}
 }finally{
  try{if(await store.finish(userId,paused)&&!paused)again=true;}catch{log({stage:'finish',code:'failed'});}
 }
 return{read,paused,again};
}
