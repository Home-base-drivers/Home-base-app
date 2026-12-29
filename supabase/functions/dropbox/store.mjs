// Database calls for automatic screenshots, with the server role. Every call that touches a
// driver's rows names the driver, whose sign-in or Dropbox account was verified by the handler.
const ok=({data,error})=>{if(error)throw Object.assign(new Error(error.message),{code:'database'});return data;};
export function makeStore(db){
 const links=()=>db.from('dropbox_links'),shots=()=>db.from('dropbox_shots');
 return{
  addTicket:async row=>{ok(await db.from('dropbox_signins').delete().eq('user_id',row.user_id));ok(await db.from('dropbox_signins').insert(row));},
  // Deleting the ticket is what uses it, so it can work only once.
  useTicket:async hash=>{const t=ok(await db.from('dropbox_signins').delete().eq('ticket_hash',hash).select('user_id,origin,expires_at').maybeSingle());return t&&Date.parse(t.expires_at)>Date.now()?t:null;},
  link:async user=>ok(await links().select('user_id,account_id,token_cipher,status,paused,synced_at').eq('user_id',user).maybeSingle()),
  linkByAccount:async account=>ok(await links().select('user_id').eq('account_id',account).maybeSingle()),
  linksByAccounts:async accounts=>accounts.length?ok(await links().select('user_id,account_id').in('account_id',accounts).eq('status','connected')):[],
  saveLink:async row=>ok(await links().upsert({...row,status:'connected',folder_cursor:null,paused:null,busy_until:null,again:false,connected_at:new Date().toISOString()})),
  needsReconnect:async user=>ok(await links().update({status:'reconnect'}).eq('user_id',user)),
  forget:async user=>{ok(await shots().delete().eq('user_id',user));ok(await links().delete().eq('user_id',user));},
  claim:async user=>ok(await db.rpc('claim_dropbox_run',{p_user:user})),
  finish:async(user,paused)=>ok(await db.rpc('finish_dropbox_run',{p_user:user,p_paused:paused})),
  saveCursor:async(user,cursor)=>ok(await links().update({folder_cursor:cursor}).eq('user_id',user)),
  addShots:async rows=>{const once=[...new Map(rows.map(r=>[r.content_hash,r])).values()];ok(await shots().upsert(once,{onConflict:'user_id,content_hash',ignoreDuplicates:true}));},
  waiting:async(user,since,limit)=>ok(await shots().select('id,file_id,name,attempts').eq('user_id',user).eq('status','waiting').gte('added_at',since).order('modified_at').limit(limit)),
  finishShot:async(id,change)=>ok(await shots().update({...change,...(change.reading!==undefined?{read_at:new Date().toISOString()}:{})}).eq('id',id)),
  claimUsage:async user=>ok(await db.rpc('claim_ai_usage',{p_user:user,p_operation:'dropbox-shot',p_image:true})),
  releaseUsage:async(id,user)=>ok(await db.rpc('release_ai_usage',{p_usage:id,p_user:user})),
  counts:async user=>{const n=async status=>{const {count,error}=await shots().select('id',{count:'exact',head:true}).eq('user_id',user).eq('status',status);if(error)throw Object.assign(new Error(error.message),{code:'database'});return count||0;};const [ready,waiting,failed]=await Promise.all([n('read'),n('waiting'),n('failed')]);return{ready,waiting,failed};},
  ready:async(user,limit)=>ok(await shots().select('id,name,modified_at,taken_local,reading').eq('user_id',user).eq('status','read').order('modified_at').limit(limit)),
  files:async(user,list)=>list.length?ok(await shots().select('id,file_id').eq('user_id',user).in('id',list)):[],
  // The numbers are in the driver's records now, so the copy here is dropped; the fingerprint stays
  // so the same picture is never read or offered twice.
  done:async(user,list)=>{if(list.length)ok(await shots().update({status:'done',reading:null}).eq('user_id',user).in('id',list));},
  clearReady:async user=>ok(await shots().update({status:'done',reading:null}).eq('user_id',user).in('status',['read','failed']))
 };
}
