// The few Dropbox calls Home Base makes. The Dropbox app is an "App folder" app with read-only
// permissions: it can list and read Apps/<app name> in the driver's Dropbox and nothing else.
const API='https://api.dropboxapi.com',CONTENT='https://content.dropboxapi.com';
export const SCOPES='files.metadata.read files.content.read';
export const PICTURE=/\.(png|jpe?g|webp)$/i,UNREADABLE=/\.(heic|heif|avif)$/i,MAX_BYTES=20_000_000;

export class DropboxError extends Error{constructor(code,status){super('Dropbox: '+code);this.name='DropboxError';this.code=code;this.status=status;}}
const bytes=s=>new TextEncoder().encode(s),hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
export const base64=buf=>{const b=new Uint8Array(buf);let s='';for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(s);};
export const sha256=async text=>hex(await crypto.subtle.digest('SHA-256',bytes(text)));
export const randomTicket=()=>base64(crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');

// Dropbox signs each change notice: hex HMAC-SHA256 of the exact body, keyed with the app secret.
export async function signNotice(body,secret){const key=await crypto.subtle.importKey('raw',bytes(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return hex(await crypto.subtle.sign('HMAC',key,bytes(body)));}
export async function noticeIsReal(body,signature,secret){
 if(!secret||!/^[0-9a-f]{64}$/i.test(signature||''))return false;
 const want=await signNotice(body,secret),got=signature.toLowerCase();return[...want].reduce((d,c,i)=>d|(c.charCodeAt(0)^got.charCodeAt(i)),0)===0;
}

// The long-lived token is stored encrypted, bound to its driver: a copied row is useless without
// the app secret, and one driver's token cannot be read as another's.
const cipherKey=async secret=>{const base=await crypto.subtle.importKey('raw',bytes(secret),'HKDF',false,['deriveKey']);return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:bytes('home-base'),info:bytes('dropbox-refresh-token-v1')},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);};
export async function sealToken(token,userId,secret){const iv=crypto.getRandomValues(new Uint8Array(12)),out=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:bytes(userId)},await cipherKey(secret),bytes(token));return'v1.'+base64(iv)+'.'+base64(out);}
export async function openToken(sealed,userId,secret){
 const [v,iv,data]=String(sealed||'').split('.');if(v!=='v1'||!iv||!data)throw new DropboxError('token_unreadable',401);
 const raw=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
 try{return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:raw(iv),additionalData:bytes(userId)},await cipherKey(secret),raw(data)));}catch{throw new DropboxError('token_unreadable',401);}
}

const tag=body=>{const t=body?.error?.['.tag']||(typeof body?.error==='string'?body.error:'')||String(body?.error_summary||'').split('/')[0];return /^[a-z_]{1,40}$/.test(t)?t:'failed';};
export function makeDropbox({key,secret,fetchImpl=fetch,timeoutMs=20000}){
 const send=async(url,init)=>{try{return await fetchImpl(url,{...init,signal:AbortSignal.timeout(timeoutMs)});}catch{throw new DropboxError('unreachable',0);}};
 const refuse=async r=>{const body=await r.json().catch(()=>null);throw new DropboxError(r.status===429?'busy':tag(body),r.status);};
 const token=async fields=>{const r=await send(API+'/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...fields,client_id:key,client_secret:secret}).toString()});if(!r.ok)await refuse(r);return r.json();};
 const rpc=async(access,path,args)=>{const r=await send(API+'/2/'+path,{method:'POST',headers:{Authorization:'Bearer '+access,...(args===undefined?{}:{'Content-Type':'application/json'})},body:args===undefined?undefined:JSON.stringify(args)});if(!r.ok)await refuse(r);return r.json().catch(()=>null);};
 const content=async(access,path,arg,headers={})=>{const r=await send(CONTENT+'/2/'+path,{method:'POST',headers:{Authorization:'Bearer '+access,'Dropbox-API-Arg':JSON.stringify(arg),...headers}});if(!r.ok)await refuse(r);return r;};
 const thumb=(size,quality)=>async(access,fileId)=>{const r=await content(access,'files/get_thumbnail_v2',{resource:{'.tag':'path',path:fileId},format:'jpeg',size,mode:'bestfit'});const b=await r.arrayBuffer();if(!b.byteLength||b.byteLength>quality)throw new DropboxError('bad_picture',415);return'data:image/jpeg;base64,'+base64(b);};
 return{
  authorizeUrl:(state,redirect)=>'https://www.dropbox.com/oauth2/authorize?'+new URLSearchParams({client_id:key,response_type:'code',redirect_uri:redirect,token_access_type:'offline',scope:SCOPES,state}),
  exchange:(code,redirect)=>token({grant_type:'authorization_code',code,redirect_uri:redirect}),
  access:async refresh=>(await token({grant_type:'refresh_token',refresh_token:refresh})).access_token,
  revoke:access=>rpc(access,'auth/token/revoke'),
  // Everything in the folder the first time, then only what changed since.
  changes:(access,cursor)=>cursor?rpc(access,'files/list_folder/continue',{cursor}):rpc(access,'files/list_folder',{path:'',recursive:true,include_deleted:false,limit:500}),
  // A JPEG no larger than 2048 pixels, made by Dropbox: small enough for the reader, sharp enough for small print.
  picture:thumb('w2048h1536',3_700_000),preview:thumb('w480h320',400_000),
  // The first part of the original file, where a phone writes the time the picture was taken.
  head:async(access,fileId)=>{const r=await content(access,'files/download',{path:fileId},{Range:'bytes=0-131071'});
   if(r.status===206||Number(r.headers.get('content-length'))<=131072)return r.arrayBuffer();
   const reader=r.body.getReader(),parts=[];let n=0;while(n<131072){const {done,value}=await reader.read();if(done)break;parts.push(value);n+=value.length;}await reader.cancel().catch(()=>{});
   const out=new Uint8Array(n);let o=0;for(const p of parts){out.set(p,o);o+=p.length;}return out.buffer;}
 };
}
