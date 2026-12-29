import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dropboxHandler} from '../supabase/functions/dropbox/handler.mjs';
import {readFolder} from '../supabase/functions/dropbox/sync.mjs';
import {signNotice,sealToken,openToken,sha256,SCOPES} from '../supabase/functions/dropbox/api.mjs';
import {takenInFile,takenInName} from '../supabase/functions/dropbox/taken.mjs';
import {cleanReading} from '../supabase/functions/dispatch/screenshots.mjs';
import {makeDispatchHandler} from '../supabase/functions/dispatch/handler.mjs';
const require=createRequire(import.meta.url),S=require('../dist/homebase-shots.js'),UI=require('../dist/homebase-dropbox.js'),read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const alice='10000000-0000-4000-8000-000000000001',bob='10000000-0000-4000-8000-000000000002',SECRET='app-secret',SELF='https://x.supabase.co/functions/v1/dropbox';
const uuid=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');

// The same rules as the migration, in memory. The real SQL runs in backend-dropbox.test.mjs.
function memory({limits={}}={}){
 const links=new Map(),tickets=new Map(),shots=[],usage=[];let n=0;
 const st={links,tickets,shots,usage,log:[],
  addTicket:async r=>{for(const [k,t] of tickets)if(t.user_id===r.user_id)tickets.delete(k);tickets.set(r.ticket_hash,r);},useTicket:async h=>{const t=tickets.get(h);tickets.delete(h);return t||null;},
  link:async u=>links.get(u)||null,linkByAccount:async a=>[...links.values()].find(l=>l.account_id===a)||null,linksByAccounts:async a=>[...links.values()].filter(l=>a.includes(l.account_id)&&l.status==='connected'),
  saveLink:async r=>links.set(r.user_id,{...r,status:'connected',folder_cursor:null,busy:false,again:false}),needsReconnect:async u=>{links.get(u).status='reconnect';},forget:async u=>{links.delete(u);for(let i=shots.length;i--;)if(shots[i].user_id===u)shots.splice(i,1);},
  claim:async u=>{const l=links.get(u);if(!l||l.status!=='connected')return null;if(l.busy){l.again=true;return null;}l.busy=true;l.again=false;return{...l};},finish:async(u,p)=>{const l=links.get(u);if(!l)return false;const a=l.again;l.busy=false;l.again=false;l.paused=p;l.synced_at='now';return a;},
  saveCursor:async(u,c)=>{links.get(u).folder_cursor=c;},addShots:async rows=>{for(const r of rows)if(!shots.some(s=>s.user_id===r.user_id&&s.content_hash===r.content_hash))shots.push({id:uuid(++n),attempts:0,reading:null,...r});},
  waiting:async(u,since,k)=>shots.filter(s=>s.user_id===u&&s.status==='waiting').slice(0,k),finishShot:async(id,c)=>Object.assign(shots.find(s=>s.id===id),c),
  claimUsage:async u=>{const live=usage.filter(x=>x.u===u&&!x.back).length,l={plan:'pro',images:100,messages:120,...limits};if(live>=l.images)throw Error('daily_images_used_up');usage.push({u});return{usage_id:usage.length-1,plan:l.plan,messages_left_today:l.messages-live-1};},releaseUsage:async(id,u)=>{assert.equal(usage[id].u,u);usage[id].back=true;},
  counts:async u=>{const c=s=>shots.filter(x=>x.user_id===u&&x.status===s).length;return{ready:c('read'),waiting:c('waiting'),failed:c('failed')};},ready:async(u,k)=>shots.filter(s=>s.user_id===u&&s.status==='read').slice(0,k),files:async(u,l)=>shots.filter(s=>s.user_id===u&&l.includes(s.id)),
  done:async(u,l)=>{for(const s of shots)if(s.user_id===u&&l.includes(s.id)){s.status='done';s.reading=null;}},clearReady:async u=>{for(const s of shots)if(s.user_id===u&&['read','failed'].includes(s.status)){s.status='done';s.reading=null;}}};
 return st;
}
const live=st=>st.usage.filter(u=>!u.back).length;
const file=(name,more={})=>({'.tag':'file',id:'id:'+name,name,content_hash:'h-'+name,size:900000,client_modified:new Date(Date.now()-3600e3).toISOString(),...more});
// A pretend Dropbox that answers the real addresses and records every call.
function cloud({files=[],pageSize=500,fail={}}={}){
 const calls=[],reply=(b,status=200)=>new Response(b instanceof Uint8Array?b:JSON.stringify(b),{status});
 const f=async(url,init={})=>{
  const u=new URL(url),arg=init.headers?.['Dropbox-API-Arg']?JSON.parse(init.headers['Dropbox-API-Arg']):null;calls.push({url:u.origin+u.pathname,arg,init});
  if(u.href===SELF)return reply({ok:true});
  assert.ok(['https://api.dropboxapi.com','https://content.dropboxapi.com'].includes(u.origin),'no other address is ever called: '+u.origin);
  if(fail[u.pathname])return fail[u.pathname](calls);
  if(u.pathname==='/oauth2/token'){const b=new URLSearchParams(init.body);assert.equal(b.get('client_secret'),SECRET);return reply(b.get('grant_type')==='refresh_token'?{access_token:'short'}:{access_token:'short',refresh_token:'long-'+b.get('code'),account_id:'dbid:'+b.get('code')});}
  if(u.pathname==='/2/files/list_folder'){const b=JSON.parse(init.body);assert.equal(b.path,'','only the app\'s own folder');return reply({entries:files.slice(0,pageSize),cursor:String(Math.min(pageSize,files.length)),has_more:files.length>pageSize});}
  if(u.pathname==='/2/files/list_folder/continue'){const at=+JSON.parse(init.body).cursor;return reply({entries:files.slice(at,at+pageSize),cursor:String(Math.min(at+pageSize,files.length)),has_more:files.length>at+pageSize});}
  if(u.pathname==='/2/files/get_thumbnail_v2')return reply(new TextEncoder().encode(arg.resource.path));
  if(u.pathname==='/2/files/download')return reply(new Uint8Array(40),206);
  if(u.pathname==='/2/auth/token/revoke')return reply(null);
  throw Error('unexpected '+u.pathname);
 };return{f,calls,files};
}
const dayTotal=(amount=132.4)=>cleanReading({app:'uber',screen:'day_total',date:'6/9',total:{amount,trips:9,online:'4 h 20 m'}});
function server({store=memory(),box=cloud(),reader=async()=>dayTotal(),env={}}={}){
 const jobs=[],vars={SUPABASE_URL:'https://x.supabase.co',DROPBOX_APP_KEY:'key',DROPBOX_APP_SECRET:SECRET,DROPBOX_FOLDER_NAME:'Home Base Drivers',...env};
 const handle=dropboxHandler({env:k=>vars[k],store,reader,fetchImpl:box.f,log:d=>store.log.push(d),background:p=>{jobs.push(p.catch(e=>{throw e;}));},authenticate:async t=>({'Bearer alice':{id:alice},'Bearer bob':{id:bob}})[t]||null});
 const app=async(action,{as='alice',origin='https://homebasedrivers.com',...more}={})=>{const r=await handle(new Request(SELF,{method:'POST',headers:{Authorization:'Bearer '+as,Origin:origin},body:JSON.stringify({action,...more})}));return{status:r.status,...await r.json()};};
 const settle=async()=>{while(jobs.length)await jobs.shift();};
 const connect=async(code='acct1',opts={})=>{const {url}=await app('connect',opts),r=await handle(new Request(SELF+'?code='+code+'&state='+new URL(url).searchParams.get('state')));return{url,where:r.headers.get('Location'),status:r.status};};
 const notice=async(accounts,secret=SECRET)=>{const body=JSON.stringify({list_folder:{accounts}});return handle(new Request(SELF,{method:'POST',headers:{'X-Dropbox-Signature':await signNotice(body,secret)},body}));};
 return{handle,app,settle,connect,notice,store,box};
}

test('a driver connects one folder with look-only permission, and pictures are read without an upload',async()=>{
 const s=server({box:cloud({files:[file('IMG_1.PNG'),file('IMG_2.PNG'),file('notes.pdf'),{'.tag':'folder',name:'x',id:'id:x'}]})});
 assert.deepEqual(await s.app('status'),{status:200,configured:true,connected:false,folder:'Home Base Drivers'});
 const c=await s.connect();const u=new URL(c.url);
 assert.equal(u.origin+u.pathname,'https://www.dropbox.com/oauth2/authorize');assert.equal(u.searchParams.get('scope'),SCOPES);assert.equal(SCOPES,'files.metadata.read files.content.read');assert.equal(u.searchParams.get('token_access_type'),'offline');assert.equal(u.searchParams.get('redirect_uri'),SELF);
 assert.equal(c.status,303);assert.equal(c.where,'https://homebasedrivers.com/dropbox.html?result=connected');
 await s.settle();const st=await s.app('status');assert.deepEqual([st.connected,st.ready,st.waiting],[true,2,0]);assert.equal(live(s.store),2,'only pictures are read, one claim each');
 const {shots}=await s.app('readings');assert.equal(shots.length,2);assert.equal(shots[0].reading.total.amount,132.4);
 assert.ok(!JSON.stringify([...s.store.links.values()]).includes('long-acct1'),'the token is stored encrypted');
});

test('a changed folder is announced by a signed notice, and the same picture is never read or paid for twice',async()=>{
 const box=cloud({files:[file('a.png')]}),s=server({box});await s.connect();await s.settle();assert.equal(live(s.store),1);
 box.files.push(file('b.png'),{...file('copy.png'),content_hash:'h-a.png'});
 assert.equal((await s.notice(['dbid:acct1'],'wrong')).status,403);await s.settle();assert.equal(live(s.store),1,'a forged notice does nothing');
 assert.equal((await s.notice(['dbid:acct1','dbid:nobody'])).status,200);await s.settle();assert.equal(live(s.store),2);assert.equal(s.store.shots.length,2);
 await s.notice(['dbid:acct1']);await s.settle();assert.equal(live(s.store),2);
 const r=await s.handle(new Request(SELF+'?challenge=abc'));assert.equal(await r.text(),'abc');assert.equal(r.headers.get('X-Content-Type-Options'),'nosniff');
});

test('one driver never reaches another driver\'s pictures, and one Dropbox serves one account',async()=>{
 const s=server({box:cloud({files:[file('a.png')]})});await s.connect('acct1');await s.settle();
 const mine=(await s.app('readings')).shots[0].id;
 assert.equal((await s.app('readings',{as:'bob'})).status,409);
 const taken=await s.connect('acct1',{as:'bob'});assert.match(taken.where,/result=in-use$/);assert.equal(s.store.links.has(bob),false);assert.ok(s.box.calls.some(c=>c.url.endsWith('/auth/token/revoke')));
 await s.connect('acct2',{as:'bob'});await s.settle();
 assert.deepEqual((await s.app('previews',{as:'bob',ids:[mine]})).previews,{});await s.app('done',{as:'bob',ids:[mine]});assert.equal((await s.app('status')).ready,1);
 assert.equal((await s.app('status',{as:'nobody'})).status,401);
 assert.match(Object.values((await s.app('previews',{ids:[mine]})).previews)[0],/^data:image\/jpeg;base64,/);
});

test('a sign-in ticket works once, only for the driver who asked, and a refusal connects nothing',async()=>{
 const s=server(),{url}=await s.app('connect',{origin:'https://home-base-drivers.github.io'}),state=new URL(url).searchParams.get('state');
 assert.ok(s.store.tickets.has(await sha256(state))&&!s.store.tickets.has(state),'only a fingerprint of the ticket is kept');
 assert.equal((await s.handle(new Request(SELF+'?error=access_denied&state='+state))).headers.get('Location'),'https://home-base-drivers.github.io/Home-base-app/dropbox.html?result=declined');
 assert.match((await s.handle(new Request(SELF+'?code=x&state='+state))).headers.get('Location'),/result=expired$/);assert.match((await s.handle(new Request(SELF+'?code=x&state=guess'))).headers.get('Location'),/result=expired$/);
 assert.equal(s.store.links.size,0);
 const {url:again}=await s.app('connect',{origin:'https://evil.example'});const r=await s.handle(new Request(SELF+'?code=x&state='+new URL(again).searchParams.get('state')));assert.match(r.headers.get('Location'),/^https:\/\/homebasedrivers\.com\//,'never sent to an unknown site');
});

test('plan limits stop the reading, leave messages for chat, and the rest waits',async()=>{
 const many=Array.from({length:6},(_,i)=>file(i+'.png'));
 const free=server({store:memory({limits:{plan:'free',images:2,messages:10}}),box:cloud({files:many})});await free.connect();await free.settle();
 let st=await free.app('status');assert.deepEqual([st.ready,st.waiting,st.paused],[2,4,'daily_images_used_up']);assert.match(UI.statusLine(st),/2 pictures read and ready to check\. Today's screenshot readings on your plan are used\. 4 pictures will be read tomorrow\./);
 await free.settle();
 const chat=server({store:memory({limits:{plan:'plus',images:50,messages:18}}),box:cloud({files:many})});await chat.connect();await chat.settle();st=await chat.app('status');assert.equal(st.paused,'kept_for_chat');assert.equal(live(chat.store),3,'15 messages are left for questions');
});

test('a picture that is not about driving is forgotten; saved ones keep only a fingerprint',async()=>{
 const s=server({box:cloud({files:[file('cat.png'),file('day.png')]}),reader:async({image})=>atob(image.split(',')[1]).includes('cat')?cleanReading({app:'other',screen:'other'}):dayTotal()});await s.connect();await s.settle();
 const cat=s.store.shots.find(x=>x.name==='cat.png');assert.deepEqual([cat.status,cat.reading],['done',null]);
 const {shots}=await s.app('readings');assert.equal(shots.length,1);await s.app('done',{ids:[shots[0].id,'not-an-id']});assert.ok(s.store.shots.every(x=>x.reading===null));assert.equal((await s.app('status')).ready,0);
});

test('failures: a refused reading is not charged, a broken picture stops after three tries, a removed connection asks to reconnect',async()=>{
 const busy=server({box:cloud({files:[file('a.png')]}),reader:async()=>{throw Object.assign(Error('busy'),{provider_status:529});}});await busy.connect();await busy.settle();assert.equal(live(busy.store),0);assert.equal((await busy.app('status')).paused,'unavailable');await busy.settle();
 const bad=server({box:cloud({files:[file('a.png'),file('b.heic'),file('huge.png',{size:3e7})]}),reader:async()=>{throw Error('no answer');}});await bad.connect();await bad.settle();for(let i=0;i<4;i++){await bad.notice(['dbid:acct1']);await bad.settle();}
 assert.equal(live(bad.store),3,'three tries, then left for the driver');let st=await bad.app('status');assert.deepEqual([st.failed,st.waiting],[3,0]);assert.match(UI.statusLine(st),/3 pictures could not be read\. Add them by hand below\./);
 const gone=server({box:cloud({fail:{'/2/files/list_folder':()=>new Response(JSON.stringify({error:{'.tag':'expired_access_token'}}),{status:401})}})});await gone.connect();await gone.settle();st=await gone.app('status');assert.deepEqual([st.connected,st.reconnect],[false,true]);assert.match(UI.card(st),/Connect again/);
 const out=server();await out.connect();await out.settle();assert.equal((await out.app('disconnect')).connected,false);assert.equal(out.store.links.size,0);assert.ok(out.box.calls.some(c=>c.url.endsWith('/auth/token/revoke')));
});

test('a long backlog is read in runs, and a picture that lands during a run is not missed',async()=>{
 const secret=SECRET,store=memory();await store.saveLink({user_id:alice,account_id:'dbid:a',token_cipher:await sealToken('long',alice,secret)});
 const box=cloud({files:Array.from({length:8},(_,i)=>file(i+'.png')),pageSize:3});let t=Date.now();
 const {makeDropbox}=await import('../supabase/functions/dropbox/api.mjs'),dropbox=makeDropbox({key:'key',secret,fetchImpl:box.f}),run=()=>readFolder({userId:alice,store,dropbox,secret,now:()=>t,lanes:1,budgetMs:85000,reader:async()=>{t+=30000;return dayTotal();}});
 let r=await run();assert.deepEqual([r.read,r.again],[3,true]);r=await run();r=await run();assert.deepEqual([r.read,r.again],[2,false]);assert.equal(store.shots.filter(s=>s.status==='read').length,8);
 store.links.get(alice).busy=true;assert.equal(await run(),null);assert.equal(store.links.get(alice).again,true);
 // Dropbox forgets old positions: start over without paying again.
 store.links.get(alice).busy=false;const reset=cloud({files:box.files,fail:{'/2/files/list_folder/continue':()=>new Response(JSON.stringify({error:{'.tag':'reset'}}),{status:409})}});
 const before=live(store);await readFolder({userId:alice,store,dropbox:makeDropbox({key:'key',secret,fetchImpl:reset.f}),secret,reader:async()=>dayTotal()});assert.equal(live(store),before);
 assert.equal(await openToken(await sealToken('t',alice,secret),alice,secret),'t');await assert.rejects(openToken(await sealToken('t',alice,secret),bob,secret),{code:'token_unreadable'});await assert.rejects(openToken(await sealToken('t',alice,secret),alice,'other'),{code:'token_unreadable'});
});

test('the server and the phone read the same time from a picture or its name',()=>{
 const text='2026:06:09 23:24:44\0',tiff=Buffer.concat([Buffer.from('MM\0*\0\0\0\x08\0\x01\x01\x32\0\x02\0\0\0\x14\0\0\0\x1a\0\0\0\0','latin1'),Buffer.from(text)]),chunk=(type,data)=>{const len=Buffer.alloc(4);len.writeUInt32BE(data.length);return Buffer.concat([len,Buffer.from(type),data,Buffer.alloc(4)]);};
 const png=Buffer.concat([Buffer.from([0x89,0x50,0x4E,0x47,13,10,26,10]),chunk('IHDR',Buffer.alloc(13)),chunk('eXIf',tiff),chunk('IDAT',Buffer.alloc(9000))]),head=png.buffer.slice(png.byteOffset,png.byteOffset+400);
 assert.equal(takenInFile(head),'2026-06-09T23:24','the first part of the file is enough');assert.equal(takenInFile(new ArrayBuffer(0)),null);
 const now=Date.parse('2026-06-20T12:00:00Z');assert.deepEqual(S.captureTime({taken:takenInFile(head),lastModified:now,now}),S.captureTime({buffer:head,lastModified:now,now}));
 for(const n of ['Screenshot_20260609-232400_Uber.png','2026-06-09 23.24.10.png','Screenshot 2026-06-09 at 11.24.10 PM.png','IMG_4410.PNG']){const p=S.nameTime(n);assert.equal(takenInName(n),p?p.key+'T'+String(p.h).padStart(2,'0')+':'+String(p.m).padStart(2,'0'):null,n);}
 assert.equal(takenInName('June 09, 2026 at 11:24PM.png'),'2026-06-09T23:24');assert.equal(takenInName('Mayhem 40, 2026 at 11:24PM.png'),null);
});

test('off until it is set up: the server says so and the app shows nothing',async()=>{
 const s=server({env:{DROPBOX_APP_SECRET:undefined}});assert.deepEqual(await s.app('status'),{status:200,configured:false});assert.equal((await s.app('status',{as:'nobody'})).status,401);assert.equal((await s.notice(['dbid:a'])).status,403);assert.equal(UI.card({configured:false}),'');assert.equal(UI.card(null),'');
 const dispatch=over=>makeDispatchHandler({engine:{},authenticate:async()=>({id:alice}),loadState:async()=>({}),loadTrips:async()=>[],entitlements:{claim:()=>assert.fail('asking for status is free')},...over}),post=(h,b)=>h(new Request('https://x/',{method:'POST',headers:{Authorization:'Bearer t',Origin:'https://homebasedrivers.com'},body:JSON.stringify(b)})).then(r=>r.json());
 assert.deepEqual(await post(dispatch({}),{operation:'dropbox',action:'status'}),{configured:false});
 let seen;await post(dispatch({forwardDropbox:async x=>{seen=x;return{ok:true};}}),{operation:'dropbox',action:'done',ids:['a'],user_id:bob});assert.deepEqual(seen,{token:'Bearer t',origin:'https://homebasedrivers.com',body:{action:'done',ids:['a']}});
});

test('the card says what Home Base can see, escapes names, and shows the right phone first',()=>{
 const off=UI.card({configured:true,connected:false,folder:'F'});assert.match(off,/one folder/);assert.match(off,/cannot see anything else there, your other photos included/);
 const on=UI.card({configured:true,connected:true,folder:'<b>x',ready:3,waiting:0,failed:0,synced_at:'t'},{android:true});assert.ok(!on.includes('<b>x'));assert.match(on,/Check 3 pictures/);assert.ok(on.indexOf('my Android phone')<on.indexOf('an iPhone'));
 const page=read('../dist/dropbox.html');assert.ok(!/innerHTML/.test(page));for(const r of ['connected','declined','expired','in-use','failed'])assert.ok(page.includes(r));
 const html=read('../dist/index.html'),sw=read('../dist/sw.js');assert.ok(html.indexOf('homebase-dropbox.js')>html.indexOf('homebase-shots.js'));assert.match(sw,/homebase-dropbox\.js\?v=\d+/);
 assert.match(sw,/never legal\.html, dropbox\.html or tracking\.html/,'the return page must not replace the offline app');
 assert.match(read('../dist/legal.html'),/Dropbox \(optional, off unless you connect it\)/);
});
