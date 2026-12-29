// Dropbox side of automatic screenshots. Three callers reach this function:
//  1. Dropbox, to check the address (GET ?challenge) and to say a folder changed (signed POST);
//  2. the driver's browser coming back from Dropbox's own sign-in page (GET ?code&state);
//  3. the dispatch function, passing on what the signed-in driver asked for in the app.
// It must be deployed with verify_jwt off, because 1 and 2 carry no Home Base sign-in; every app
// request is checked against the driver's session here.
import {isAllowedOrigin} from './cors.mjs';
import {DropboxError,makeDropbox,noticeIsReal,signNotice,sealToken,openToken,sha256,randomTicket} from './api.mjs';
import {readFolder} from './sync.mjs';
const HOME='https://homebasedrivers.com';
const siteFor=origin=>origin==='https://home-base-drivers.github.io'?origin+'/Home-base-app/':(isAllowedOrigin(origin)?origin:HOME)+'/';
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
const UUID=/^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
const ids=v=>Array.isArray(v)?[...new Set(v)].filter(x=>UUID.test(x)).slice(0,100):[];

export function dropboxHandler({env,store,authenticate,reader,background=p=>p,fetchImpl=fetch,log=d=>console.error(JSON.stringify({event:'homebase_dropbox',...d}))}){
 const key=env('DROPBOX_APP_KEY'),secret=env('DROPBOX_APP_SECRET'),folder=env('DROPBOX_FOLDER_NAME')||'Home Base Drivers',shortcut=/^https:\/\/www\.icloud\.com\/shortcuts\/[0-9a-f]{32}$/.test(env('DROPBOX_IPHONE_SHORTCUT')||'')?env('DROPBOX_IPHONE_SHORTCUT'):null,self=env('SUPABASE_URL')+'/functions/v1/dropbox',configured=!!(key&&secret&&reader);
 const dropbox=configured?makeDropbox({key,secret,fetchImpl}):null;
 // Another run is asked for the way Dropbox asks: a signed notice to this same address.
 const nudge=async account=>{const body=JSON.stringify({list_folder:{accounts:[account]}});await fetchImpl(self,{method:'POST',headers:{'Content-Type':'application/json','X-Dropbox-Signature':await signNotice(body,secret)},body}).catch(()=>{});};
 const work=async(userId,account)=>{const r=await readFolder({userId,store,dropbox,secret,reader,log});if(r?.again)await nudge(account);};

 async function comeBack(url){
  const go=(result,origin)=>new Response(null,{status:303,headers:{Location:siteFor(origin)+'dropbox.html?result='+result,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
  if(!configured)return go('failed');
  const state=url.searchParams.get('state')||'',ticket=/^[A-Za-z0-9_-]{40,60}$/.test(state)?await store.useTicket(await sha256(state)):null;
  if(!ticket)return go('expired');
  if(url.searchParams.get('error'))return go('declined',ticket.origin);
  let got=null;
  try{
   got=await dropbox.exchange(url.searchParams.get('code')||'',self);
   if(!got?.refresh_token||!got.account_id)throw new DropboxError('no_token',502);
   const other=await store.linkByAccount(got.account_id);
   if(other&&other.user_id!==ticket.user_id){await dropbox.revoke(got.access_token).catch(()=>{});return go('in-use',ticket.origin);}
   await store.saveLink({user_id:ticket.user_id,account_id:got.account_id,token_cipher:await sealToken(got.refresh_token,ticket.user_id,secret)});
   background(work(ticket.user_id,got.account_id));return go('connected',ticket.origin);
  }catch(e){log({stage:'connect',code:e?.code||'failed'});if(got?.access_token)await dropbox.revoke(got.access_token).catch(()=>{});return go('failed',ticket.origin);}
 }

 async function appRequest(request,raw){
  const token=request.headers.get('Authorization')||'';if(!token.startsWith('Bearer '))return json({error:'Sign in first',code:'sign_in'},401);
  let user;try{user=await authenticate(token);}catch{user=null;}
  if(!user?.id||user.is_anonymous)return json({error:'Sign in first',code:'sign_in'},401);
  let p;try{p=JSON.parse(raw);}catch{return json({error:'Bad request'},400);}
  if(!configured)return json({configured:false});
  if(p.action==='connect'){
   const ticket=randomTicket(),origin=isAllowedOrigin(request.headers.get('Origin'))?request.headers.get('Origin'):HOME;
   await store.addTicket({ticket_hash:await sha256(ticket),user_id:user.id,origin});return json({url:dropbox.authorizeUrl(ticket,self)});
  }
  const link=await store.link(user.id);
  if(p.action==='disconnect'){
   if(link){try{await dropbox.revoke(await dropbox.access(await openToken(link.token_cipher,user.id,secret)));}catch(e){log({stage:'revoke',code:e?.code||'failed'});}await store.forget(user.id);}
   return json({connected:false});
  }
  if(p.action==='status'){
   if(!link)return json({configured:true,connected:false,folder});
   const c=await store.counts(user.id);
   // Opening the app is a second chance for anything a notice missed or a daily limit held back.
   if(link.status==='connected')background(work(user.id,link.account_id));
   return json({configured:true,connected:link.status==='connected',reconnect:link.status==='reconnect',folder,...(shortcut?{shortcut}:{}),...c,paused:link.paused||null,synced_at:link.synced_at});
  }
  if(!link)return json({error:'Connect Dropbox first.',code:'not_connected'},409);
  if(p.action==='readings')return json({shots:await store.ready(user.id,80)});
  if(p.action==='previews'){
   const rows=await store.files(user.id,ids(p.ids).slice(0,12)),out={};
   if(rows.length){const access=await dropbox.access(await openToken(link.token_cipher,user.id,secret));await Promise.all(rows.map(async r=>{try{out[r.id]=await dropbox.preview(access,r.file_id);}catch{}}));}
   return json({previews:out});
  }
  if(p.action==='done'){await store.done(user.id,ids(p.ids));return json({ok:true});}
  if(p.action==='clear'){await store.clearReady(user.id);return json({ok:true});}
  return json({error:'Unsupported action'},400);
 }

 return async request=>{
  const url=new URL(request.url);
  if(request.method==='GET'){
   const challenge=url.searchParams.get('challenge');
   if(challenge!==null)return new Response(challenge.slice(0,500),{headers:{'Content-Type':'text/plain','X-Content-Type-Options':'nosniff'}});
   return comeBack(url);
  }
  if(request.method!=='POST')return json({error:'POST required'},405);
  const raw=await request.text();if(raw.length>200_000)return json({error:'Request too large'},413);
  const signature=request.headers.get('X-Dropbox-Signature');
  if(signature!==null){
   if(!configured||!await noticeIsReal(raw,signature,secret))return json({error:'Bad signature'},403);
   let accounts=[];try{accounts=JSON.parse(raw).list_folder?.accounts||[];}catch{}
   // Dropbox waits ten seconds, so the reading happens after the answer.
   const links=await store.linksByAccounts(accounts.filter(a=>typeof a==='string').slice(0,200));
   for(const l of links)background(work(l.user_id,l.account_id));
   return json({ok:true});
  }
  try{return await appRequest(request,raw);}catch(e){log({stage:'app',code:e?.code||'failed'});return json({error:e instanceof DropboxError?'Dropbox did not answer. Try again in a moment.':'That did not work. Try again in a moment.',code:'dropbox_error'},502);}
 };
}
