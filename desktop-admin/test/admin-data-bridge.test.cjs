'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {installAdminDataBridge}=require('../admin-data-bridge.cjs');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333';
function fixture(extra={}){
 const handlers=new Map(),mainFrame={url:'kitsadmin://ui/index.html'},webContents={mainFrame,isDestroyed:()=>false},event={sender:webContents,senderFrame:mainFrame};let session={actorId,sessionId,token:'SECRET-TOKEN'},notify,subscriptions=0,calls=[];
 const ipcMain={handle:(name,fn)=>{if(handlers.has(name))throw Error('already registered');handlers.set(name,fn)},removeHandler:name=>handlers.delete(name)};
 const options={enabled:true,ipcMain,webContents,getSession:()=>session,subscribeSession:fn=>{notify=fn;subscriptions++;return()=>{subscriptions--}},serverOrigin:'https://api.example.invalid',requestOrigin:'https://admin.example.invalid',transport:async(url,init)=>{calls.push([url,init]);return Response.json({ok:true,items:[{connectionId,accountSuffix:'1234'}],nextCursor:null})},...extra};
 const dispose=installAdminDataBridge(options);return {handlers,event,options,dispose,calls,setSession:value=>{session=value},notify:()=>notify(),get subscriptions(){return subscriptions},list:(...args)=>handlers.get('admin-accounts:list')(event,...args)};
}
test('disabled and invalid configuration never install an IPC handler',()=>{
 assert.equal(typeof installAdminDataBridge(),'function');assert.throws(()=>installAdminDataBridge({enabled:true}),/invalid_configuration/);
 assert.throws(()=>fixture({serverOrigin:'http://example.invalid'}),/invalid_configuration/);
});
test('account list binds exact sender and passes only sanitized scope identifiers to renderer',async()=>{
 const f=fixture(),list=f.handlers.get('admin-accounts:list');
 assert.deepEqual(await list({...f.event,sender:{}}),{status:'unavailable'});assert.deepEqual(await list({...f.event,senderFrame:{url:'kitsadmin://ui/index.html'}}),{status:'unavailable'});assert.deepEqual(await f.list({actorId}),{status:'unavailable'});assert.equal(f.calls.length,0);
 assert.deepEqual(await f.list(),{status:'ready',actorId,sessionId,items:[{scopeId:connectionId,name:'광고계정 · 1234'}]});
 const [url,init]=f.calls[0];assert.equal(url,'https://api.example.invalid/api/advertiser-accounts');assert.equal(init.headers.origin,'https://admin.example.invalid');assert.equal(init.headers.authorization,'Bearer SECRET-TOKEN');assert.deepEqual(JSON.parse(init.body),{action:'list',cursor:null});assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');assert.equal(init.cache,'no-store');
 assert.equal(JSON.stringify(await f.list()).includes('SECRET'),false);f.dispose();assert.equal(f.handlers.size,0);assert.equal(f.subscriptions,0);assert.deepEqual(await list(f.event),{status:'unavailable'});
});
test('logout and identical-token session replacement invalidate an in-flight list',async()=>{
 let release,entered;const held=new Promise(r=>release=r),started=new Promise(r=>entered=r);
 const f=fixture({transport:async()=>{entered();await held;return Response.json({ok:true,items:[{connectionId,accountSuffix:null}],nextCursor:null})}});
 const pending=f.list();await started;f.notify();release();assert.deepEqual(await pending,{status:'unavailable'});f.dispose();
});
test('mutating session during streamed response cannot switch expected identity',async()=>{
 const mutable={actorId,sessionId,token:'SECRET-TOKEN'};
 const f=fixture({getSession:()=>mutable,transport:async()=>new Response(new ReadableStream({start(controller){mutable.sessionId=connectionId;controller.enqueue(new TextEncoder().encode(JSON.stringify({ok:true,items:[{connectionId,accountSuffix:null}],nextCursor:null})));controller.close()}}))});
 assert.deepEqual(await f.list(),{status:'unavailable'});f.dispose();
});
test('malformed excessive duplicate or incomplete lists fail closed',async()=>{
 const row={connectionId,accountSuffix:'1234'};
 for(const response of [Response.json({ok:true,items:[row,row],nextCursor:null}),Response.json({ok:true,items:[row],nextCursor:'next'}),Response.json({ok:true,items:[{...row,secretKey:'NO'}],nextCursor:null}),Response.json({ok:true,items:[{...row,accountSuffix:'<script>'}],nextCursor:null}),Response.json({ok:true,items:Array.from({length:101},()=>row),nextCursor:null}),new Response('x'.repeat(16385)),new Response(new Uint8Array([255])),new Response(null,{status:503})]){
  const f=fixture({transport:async()=>response});assert.deepEqual(await f.list(),{status:'unavailable'});f.dispose();
 }
});
test('cleanup always removes handler even if subscriber cleanup throws',()=>{
 const f=fixture({subscribeSession:()=>()=>{throw Error('cleanup failed')}});assert.doesNotThrow(f.dispose);assert.equal(f.handlers.size,0);assert.doesNotThrow(f.dispose);
 let cleaned=0;assert.throws(()=>fixture({ipcMain:{handle(){throw Error('registration failed')},removeHandler(){}},subscribeSession:()=>()=>{cleaned++;throw Error('cleanup failed')}}),/registration failed/);assert.equal(cleaned,1);
});
test('expired connection metadata remains selectable with a label only and cannot carry new authority',async()=>{
 const f=fixture({transport:async()=>Response.json({ok:true,items:[{connectionId,accountSuffix:'1234',delegationExpired:true}],nextCursor:null})});assert.deepEqual(await f.list(),{status:'ready',actorId,sessionId,items:[{scopeId:connectionId,name:'광고계정 · 1234 · 권한 만료'}]});f.dispose();
 for(const patch of [{delegationExpired:'true'},{delegationExpired:false},{delegationExpired:true,writeAllowed:true},{delegationExpired:true,ownerId:actorId}]){const g=fixture({transport:async()=>Response.json({ok:true,items:[{connectionId,accountSuffix:'1234',...patch}],nextCursor:null})});assert.deepEqual(await g.list(),{status:'unavailable'});g.dispose();}
});

test('exact provider identifiers let existing connections be reused without suffix guesses',async()=>{
 const f=fixture({transport:async()=>Response.json({ok:true,items:[{connectionId,accountSuffix:'1234',adAccountId:'91234',customerId:'98765'}],nextCursor:null})});
 const result=await f.list();assert.equal(result.status,'ready');assert.equal(result.items[0].adAccountId,'91234');assert.equal(result.items[0].customerId,'98765');assert.equal(result.items[0].scopeId,connectionId);f.dispose();
});
