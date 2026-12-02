'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),path=require('node:path');
const {installExecutionHostBridge,validExecutionHostState}=require('../execution-host-bridge.cjs');
const now=Date.parse('2026-12-02T03:00:00Z'),actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222';
function fixture(extra={}){
 const handlers=new Map(),mainFrame={url:'kitsadmin://ui/index.html'},webContents={mainFrame,isDestroyed:()=>false},event={sender:webContents,senderFrame:mainFrame},calls=[];let notify,session={actorId,sessionId,token:'MAIN_ONLY_SECRET',expiresAtMs:now+10000};
 const dispose=installExecutionHostBridge({enabled:true,ipcMain:{handle:(name,fn)=>handlers.set(name,fn),removeHandler:name=>handlers.delete(name)},webContents,getSession:()=>session,subscribeSession:fn=>{notify=fn;return()=>{};},serverOrigin:'https://server.invalid',requestOrigin:'https://desktop.invalid',now:()=>now,transport:async(url,input)=>{calls.push({url,input});return Response.json({ok:true,state:{enabled:false,state:'disabled'}});},...extra});
 return {dispose,handlers,event,calls,notify:()=>notify(),setSession:value=>session=value,call:(...args)=>handlers.get('execution-host:status')(event,...args)};
}
test('host bridge is disabled by default and hides bearer while exposing only the status contract',async()=>{
 assert.equal(typeof installExecutionHostBridge(),'function');const f=fixture();assert.deepEqual(await f.call(),{status:'ready',actorId,sessionId,state:{enabled:false,state:'disabled'}});assert.equal(f.calls[0].url,'https://server.invalid/api/admin/execution-host');assert.equal(f.calls[0].input.body,'{}');assert.equal(f.calls[0].input.headers.authorization,'Bearer MAIN_ONLY_SECRET');assert.equal(f.calls[0].input.method,'POST');f.dispose();assert.equal(f.handlers.size,0);
});
test('sender, child frames and all renderer arguments fail before a request',async()=>{
 const f=fixture(),handler=f.handlers.get('execution-host:status');assert.deepEqual(await f.call({action:'start'}),{status:'unavailable'});assert.deepEqual(await handler({...f.event,sender:{}}),{status:'unavailable'});assert.deepEqual(await handler({...f.event,senderFrame:{url:'kitsadmin://ui/index.html'}}),{status:'unavailable'});assert.equal(f.calls.length,0);f.dispose();
});
test('unknown state, privilege fields, and inconsistent enablement are never forwarded',async()=>{
 for(const state of [{enabled:true,state:'disabled'},{enabled:false,state:'running'},{enabled:true,state:'running',password:'PRIVATE'},{enabled:true,state:'arbitrary'}]){assert.equal(validExecutionHostState(state),false);const f=fixture({transport:async()=>Response.json({ok:true,state})});assert.deepEqual(await f.call(),{status:'unavailable'});f.dispose();}
});
test('session changes and logout discard a late response instead of reporting an old healthy worker',async()=>{
 let release;const f=fixture({transport:async()=>new Promise(resolve=>release=resolve)}),pending=f.call();await new Promise(resolve=>setImmediate(resolve));f.notify();release(Response.json({ok:true,state:{enabled:true,state:'running'}}));assert.deepEqual(await pending,{status:'unavailable'});f.dispose();
 const g=fixture({getSession:()=>({actorId,sessionId,token:'MAIN_ONLY_SECRET',expiresAtMs:now})});assert.deepEqual(await g.call(),{status:'unavailable'});g.dispose();
});
test('deadline, streaming limit and backward clocks stay unavailable without retry',async()=>{
 const f=fixture({timeoutMs:5,getSession:()=>new Promise(()=>{})});assert.deepEqual(await f.call(),{status:'unavailable'});f.dispose();const g=fixture({transport:async()=>new Response('x'.repeat(4097))});assert.deepEqual(await g.call(),{status:'unavailable'});g.dispose();let t=now;const h=fixture({now:()=>t,transport:async()=>{t--;return Response.json({ok:true,state:{enabled:true,state:'running'}});}});assert.deepEqual(await h.call(),{status:'unavailable'});h.dispose();
});
test('actual authenticated HTTP response passes the main bridge without a control command',async()=>{
 const {createAutobidExecutionHostHttp}=await import(pathToFileURL(path.resolve(__dirname,'../../keyword-api/src/autobid-execution-host-http.mjs')).href);let reads=0;
 const http=createAutobidExecutionHostHttp({enabled:true,origin:'https://desktop.invalid',verifySession:async token=>token==='MAIN_ONLY_SECRET'?{id:actorId,sessionId,generation:actorId,expiresAtMs:now+10000}:null,allowRequest:async()=>true,getStatus:()=>{reads++;return {enabled:true,state:'attention'};},now:()=>now});
 const f=fixture({transport:(url,input)=>http(new Request(url,input))});assert.deepEqual((await f.call()).state,{enabled:true,state:'attention'});assert.equal(reads,1);f.dispose();
});
