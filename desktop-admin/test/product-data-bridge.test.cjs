'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {installProductDataBridge}=require('../product-data-bridge.cjs');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333',other='44444444-4444-4444-8444-444444444444',generation='55555555-5555-4555-8555-555555555555',operationId='66666666-6666-4666-8666-666666666666';
const productId='nad-product',settings={minBid:100,maxBid:500,maxChange:50,windows:[{day:0,startMinute:540,endMinute:1080,pcRank:2,mobileRank:3,maxBid:300}],dailyBudget:30000};
const envelope={ok:true,mode:'draft_only',execution:'disabled',budgetEnforced:false};
const readReply=(extra={})=>Response.json({...envelope,generation,revision:1,settings,...extra});
function fixture(extra={}){
 const handlers=new Map(),mainFrame={url:'kitsadmin://ui/index.html'},webContents={mainFrame,isDestroyed:()=>false},event={sender:webContents,senderFrame:mainFrame};let session={actorId,sessionId,token:'MAIN-SECRET'},notify,subscriptions=0;const calls=[];
 const options={enabled:true,ipcMain:{handle:(channel,fn)=>{if(handlers.has(channel))throw Error('already registered');handlers.set(channel,fn)},removeHandler:channel=>handlers.delete(channel)},webContents,getSession:()=>session,subscribeSession:fn=>{notify=fn;subscriptions++;return()=>subscriptions--},serverOrigin:'https://api.example.invalid',requestOrigin:'https://admin.example.invalid',transport:async(url,init)=>{calls.push([url,init]);return JSON.parse(init.body).action==='save'?Response.json({...envelope,revision:2,replayed:false}):readReply()},...extra};
 const dispose=installProductDataBridge(options);return {handlers,event,options,calls,dispose,setSession:value=>{session=value},notify:()=>notify(),get subscriptions(){return subscriptions},call:(channel,input)=>handlers.get(channel)(event,input),read:input=>handlers.get('product-drafts:read')(event,input??{connectionId,productId}),save:input=>handlers.get('product-drafts:save')(event,input??{connectionId,productId,operationId,expectedRevision:1,settings})};
}

test('disabled bridge and invalid dependencies never expose IPC',()=>{assert.equal(typeof installProductDataBridge(),'function');assert.throws(()=>installProductDataBridge({enabled:true}),/invalid_configuration/);assert.throws(()=>fixture({serverOrigin:'http://example.invalid'}),/invalid_configuration/)});

test('exact draft read skips catalog discovery but verifies the whole target before reads and saves',async()=>{
 const scope={connectionId,campaignId:'cmp-one',groupId:'grp-one',productId},checks=[];let allowed=true;
 const f=fixture({ensureTargetFresh:async x=>{checks.push(x);return {ok:allowed};}});
 assert.equal((await f.read(scope)).status,'ready');assert.deepEqual(checks[0].scope,scope);assert.deepEqual(JSON.parse(f.calls[0][1].body),{action:'read',connectionId,productId});
 assert.deepEqual(await f.save(),{status:'saved',revision:2});assert.deepEqual(checks[1].scope,scope);
 allowed=false;const sent=f.calls.length;assert.equal((await f.read({...scope,groupId:'grp-other'})).status,'unavailable');assert.equal(f.calls.length,sent);f.dispose();
 const noProof=fixture();assert.equal((await noProof.read(scope)).status,'unavailable');assert.equal(noProof.calls.length,0);noProof.dispose();
});

test('draft read and save keep generation, token and server modes entirely in main',async()=>{
 const f=fixture(),read=await f.read();assert.equal(read.status,'ready');assert.equal(read.connectionId,connectionId);assert.equal(read.productId,productId);assert.match(read.loadId,/^[a-f0-9-]{36}$/);assert.equal('generation'in read,false);assert.equal('token'in read,false);
 assert.deepEqual(await f.save(),{status:'saved',revision:2});assert.deepEqual(await f.save(),{status:'unavailable'});assert.equal(f.calls.length,2);
 const [url,init]=f.calls[1];assert.equal(url,'https://api.example.invalid/api/autobid-product-drafts');assert.equal(init.method,'POST');assert.equal(init.headers.authorization,'Bearer MAIN-SECRET');assert.equal(init.headers.origin,'https://admin.example.invalid');assert.equal(JSON.parse(init.body).generation,generation);assert.equal('actorId'in JSON.parse(init.body),false);assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');
 f.dispose();assert.equal(f.handlers.size,0);assert.equal(f.subscriptions,0);
});

test('sender, exact input, target, revision and settings validation reject before transport',async()=>{
 const f=fixture(),read=f.handlers.get('product-drafts:read');assert.deepEqual(await read({...f.event,sender:{}},{connectionId,productId}),{status:'unavailable'});assert.deepEqual(await read({...f.event,senderFrame:{url:'kitsadmin://ui/index.html'}},{connectionId,productId}),{status:'unavailable'});
 for(const input of [{connectionId,productId,generation},{connectionId:other,productId:'bad'},{connectionId,productId,actorId}])assert.deepEqual(await f.read(input),{status:'unavailable'});
 for(const bad of [{...settings,secretKey:'NO'},{...settings,windows:[settings.windows[0],settings.windows[0]]},{...settings,minBid:101},{...settings,dailyBudget:-1}])assert.deepEqual(await f.save({connectionId,productId,operationId,expectedRevision:1,settings:bad}),{status:'unavailable'});
 assert.equal(f.calls.length,0);await f.read();assert.deepEqual(await f.save({connectionId:other,productId,operationId,expectedRevision:1,settings}),{status:'unavailable'});assert.deepEqual(await f.save({connectionId,productId:'nad-other',operationId,expectedRevision:1,settings}),{status:'unavailable'});assert.deepEqual(await f.save({connectionId,productId,operationId,expectedRevision:0,settings}),{status:'unavailable'});assert.equal(f.calls.length,1);f.dispose();
});

test('session epoch and token changes invalidate read proofs, including identical-token replacement',async()=>{
 for(const mode of ['notify','token','actor']){const f=fixture();await f.read();if(mode==='notify')f.notify();else f.setSession({actorId:mode==='actor'?other:actorId,sessionId,token:mode==='token'?'NEW-SECRET':'MAIN-SECRET'});assert.deepEqual(await f.save(),{status:'unavailable'});assert.equal(f.calls.length,1);f.dispose();}
});

test('stale read after logout cannot restore draft proof',async()=>{
 let release,entered;const wait=new Promise(r=>release=r),started=new Promise(r=>entered=r);const f=fixture({transport:async()=>{entered();await wait;return readReply()}}),pending=f.read();await started;f.notify();release();assert.deepEqual(await pending,{status:'unavailable'});assert.deepEqual(await f.save(),{status:'unavailable'});f.dispose();
});

test('a later read wins and a save consumes its proof once before transport completes',async()=>{
 let release,entered;const wait=new Promise(r=>release=r),started=new Promise(r=>entered=r);let reads=0,saves=0;
 const f=fixture({transport:async(url,init)=>{if(JSON.parse(init.body).action==='save'){saves++;entered();await wait;return Response.json({...envelope,revision:3,replayed:false})}reads++;if(reads===1){await new Promise(r=>setImmediate(r));return readReply()}return readReply({revision:2})}});
 const older=f.read(),newer=f.read();assert.equal((await newer).revision,2);assert.deepEqual(await older,{status:'unavailable'});
 const pending=f.save({connectionId,productId,operationId,expectedRevision:2,settings});await started;assert.deepEqual(await f.save({connectionId,productId,operationId,expectedRevision:2,settings}),{status:'unavailable'});assert.deepEqual(await f.read(),{status:'unavailable'});release();assert.deepEqual(await pending,{status:'saved',revision:3});assert.equal(saves,1);f.dispose();
});

test('untrusted modes, excessive bodies, wrong revisions and raw provider fields are rejected',async()=>{
 for(const response of [readReply({generation:'bad'}),readReply({execution:'enabled'}),readReply({budgetEnforced:true}),readReply({settings:{...settings,extra:'NO'}}),readReply({token:'NO'}),new Response('x'.repeat(16385)),new Response(new Uint8Array([255]))]){const f=fixture({transport:async()=>response});assert.deepEqual(await f.read(),{status:'unavailable'});assert.deepEqual(await f.save(),{status:'unavailable'});f.dispose()}
 const f=fixture({transport:async(url,init)=>JSON.parse(init.body).action==='read'?readReply():Response.json({...envelope,revision:4,replayed:false})});await f.read();assert.deepEqual(await f.save(),{status:'unavailable'});f.dispose();
});

test('version conflict stays explicit and requires a fresh authorized read',async()=>{
 const f=fixture({transport:async(url,init)=>JSON.parse(init.body).action==='read'?readReply():Response.json({ok:false,reason:'version_conflict'},{status:409})});await f.read();assert.deepEqual(await f.save(),{status:'conflict'});assert.deepEqual(await f.save(),{status:'unavailable'});f.dispose();
});

test('catalog validates safe fields for campaigns groups products and keywords',async()=>{
 const rows={campaigns:{id:'cmp-one',name:'합성 캠페인',status:'ELIGIBLE',type:'SHOPPING'},groups:{id:'grp-one',name:null,status:null,type:'SHOPPING',bid:300},products:{id:'nad-one',name:'합성 상품',status:'ELIGIBLE',useGroupBid:true,individualBid:null,groupBid:300,effectiveBid:300},keywords:{id:'nkw-one',name:'합성 키워드',status:'ELIGIBLE',useGroupBid:false,individualBid:200,groupBid:null,effectiveBid:200}};
 for(const action of Object.keys(rows)){
  const input={action,connectionId,...(action==='campaigns'?{}:{campaignId:'cmp-one'}),...(['products','keywords'].includes(action)?{groupId:'grp-one'}:{})};const f=fixture({transport:async(url,init)=>{assert.equal(url,'https://api.example.invalid/api/admin/catalog');assert.deepEqual(JSON.parse(init.body),input);return Response.json({ok:true,items:[rows[action]],complete:'unknown'})}});
  assert.deepEqual(await f.call('admin-catalog:read',input),{status:'ready',actorId,sessionId,connectionId,items:[rows[action]],complete:'unknown'});f.dispose();
 }
});

test('catalog has no automatic deadline while draft reads and saves retain ten seconds',async t=>{
 const deadlines=[];t.mock.method(AbortSignal,'timeout',ms=>{deadlines.push(ms);return new AbortController().signal;});
 const f=fixture({transport:async(url,init)=>{
  if(new URL(url).pathname==='/api/admin/catalog'){assert.ok(init.signal instanceof AbortSignal);assert.equal(init.signal.aborted,false);return Response.json({ok:true,items:[],complete:'unknown'});}
  assert.ok(init.signal instanceof AbortSignal);return JSON.parse(init.body).action==='save'?Response.json({...envelope,revision:2,replayed:false}):readReply();
 }});t.after(f.dispose);
 assert.equal((await f.call('admin-catalog:read',{action:'campaigns',connectionId})).status,'ready');
 assert.equal((await f.read()).status,'ready');assert.equal((await f.save()).status,'saved');assert.deepEqual(deadlines,[10000,10000]);
});

test('waiting catalog transport is aborted by logout disposal or a newer selection',async()=>{
 const input={action:'products',connectionId,campaignId:'cmp-one',groupId:'grp-one'};
 for(const mode of ['logout','dispose','replace']){
  let entered,signal;const started=new Promise(resolve=>entered=resolve);let calls=0;
  const f=fixture({transport:async(_url,init)=>{
   calls++;if(calls>1)return Response.json({ok:true,items:[],complete:'unknown'});
   signal=init.signal;entered();await new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
  }});
  const pending=f.call('admin-catalog:read',input);await started;
  if(mode==='logout')f.notify();else if(mode==='dispose')f.dispose();else assert.equal((await f.call('admin-catalog:read',{action:'campaigns',connectionId})).status,'ready');
  assert.equal(signal.aborted,true);assert.deepEqual(await pending,{status:'unavailable'});f.dispose();
 }
});

test('superseded catalog cannot publish a late result even if its transport ignores cancellation',async()=>{
 let release,entered;const held=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve);let calls=0;
 const f=fixture({transport:async()=>{if(++calls===1){entered();await held;}return Response.json({ok:true,items:[],complete:'unknown'});}});
 const first=f.call('admin-catalog:read',{action:'campaigns',connectionId});await started;assert.equal((await f.call('admin-catalog:read',{action:'campaigns',connectionId})).status,'ready');release();assert.deepEqual(await first,{status:'unavailable'});f.dispose();
});

test('catalog rejects secret fields, duplicate rows, unsafe bid semantics and oversized bodies',async()=>{
 const row={id:'nad-one',name:'상품',status:'ELIGIBLE',useGroupBid:false,individualBid:200,groupBid:null,effectiveBid:200};
 for(const response of [Response.json({ok:true,items:[{...row,secretKey:'NO'}],complete:'unknown'}),Response.json({ok:true,items:[row,row],complete:'unknown'}),Response.json({ok:true,items:[{...row,effectiveBid:400}],complete:'unknown'}),Response.json({ok:true,items:[row],complete:true}),new Response('x'.repeat(1048577))]){const f=fixture({transport:async()=>response});assert.deepEqual(await f.call('admin-catalog:read',{action:'products',connectionId,campaignId:'cmp-one',groupId:'grp-one'}),{status:'unavailable'});f.dispose();}
});

test('registration rollback and cleanup remove all handlers even when unsubscribe throws',()=>{
 const f=fixture({subscribeSession:()=>()=>{throw Error('failed')}});assert.doesNotThrow(f.dispose);assert.equal(f.handlers.size,0);
 const registered=new Set(),removed=[];assert.throws(()=>fixture({ipcMain:{handle(channel){if(registered.size===1)throw Error('register failed');registered.add(channel)},removeHandler:channel=>removed.push(channel)},subscribeSession:()=>()=>{throw Error('cleanup failed')}}),/register failed/);assert.deepEqual(removed,['admin-catalog:read']);
});

test('bridge composes the actual draft HTTP boundary without exposing generation',async()=>{
 const {createAutobidProductDraftHttp}=await import('../../keyword-api/src/autobid-product-draft-http.mjs');let row={revision:1,settings};const received=[];
 const handler=createAutobidProductDraftHttp({enabled:true,origin:'https://admin.example.invalid',verifySession:async token=>token==='MAIN-SECRET'?{id:actorId,sessionId}:null,verifyOperator:async id=>id===actorId,allowRequest:async()=>true,store:{
  read:async input=>{assert.deepEqual(input,{actor:{id:actorId,sessionId},connectionId,productId});return {ok:true,generation,...row}},
  save:async input=>{received.push(input);assert.equal(input.generation,generation);assert.equal(input.operationId,operationId);assert.equal(input.expectedRevision,row.revision);row={revision:row.revision+1,settings:input.settings};return {ok:true,revision:row.revision,replayed:false}},
 }});
 const f=fixture({transport:(url,init)=>handler(new Request(url,init))});assert.equal((await f.read()).revision,1);assert.deepEqual(await f.save(),{status:'saved',revision:2});const latest=await f.read();assert.equal(latest.revision,2);assert.equal('generation'in latest,false);assert.equal(received.length,1);f.dispose();
});

test('logout during save discards the late success and cannot reuse its proof',async()=>{
 let release,entered;const wait=new Promise(r=>release=r),started=new Promise(r=>entered=r);const f=fixture({transport:async(url,init)=>{if(JSON.parse(init.body).action==='read')return readReply();entered();await wait;return Response.json({...envelope,revision:2,replayed:false})}});
 await f.read();const pending=f.save();await started;f.notify();release();assert.deepEqual(await pending,{status:'unavailable'});assert.deepEqual(await f.save(),{status:'unavailable'});f.dispose();
});
test('account refresh and catalog remain independent under a configured timeout',async t=>{
 let current,enter;
 const started=new Promise(resolve=>{enter=resolve});
 const f=fixture({catalogTimeoutMs:12000,transport:async(url,options)=>{
  const query=JSON.parse(options.body);
  if(query.action==='bizmoney'){
   assert.equal(options.signal.aborted,false);
   return Response.json({ok:true,amount:1234.876543});
  }
  current=options.signal;
  enter();
  await new Promise(resolve=>current.addEventListener('abort',resolve,{once:true}));
  return Response.json({ok:true,items:[],complete:'unknown'});
 }});
 t.after(()=>f.dispose());
 const read=action=>f.call('admin-catalog:read',{action,connectionId});
 const pending=read('campaigns');
 await started;
 const balance=await read('bizmoney');
 assert.equal(balance.status,'ready');
 assert.equal(balance.amount,1234.876543);
 assert.equal(current.aborted,false);
 f.notify();
 assert.equal(current.aborted,true);
 assert.equal((await pending).status,'unavailable');
});
