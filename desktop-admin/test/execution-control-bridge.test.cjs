'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {installExecutionControlBridge,validExecutionControlState,validControlInput}=require('../execution-control-bridge.cjs');
const NOW=Date.parse('2026-12-02T03:00:00Z'),actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333',other='44444444-4444-4444-8444-444444444444';
const ruleId='55555555-5555-4555-8555-555555555555',operationId='66666666-6666-4666-8666-666666666666';
const state=(extra={})=>({ruleId,ruleVersion:3,controlVersion:7,running:false,stopReason:'admin_stopped',startAllowed:true,blockReason:'none',settingsFingerprint:'a'.repeat(64),date:'2026-12-02',spendWon:110,observedAtMs:NOW-1000,dailyBudgetWon:1000,inFlight:false,settings:{minBid:50,maxBid:1000,maxChange:100,singleWriterAgreement:true,windows:[{day:2,startMinute:0,endMinute:1440,pcRank:1,mobileRank:1,maxBid:1000}]},...extra});
const review=()=>{const x=state();return Object.fromEntries(['ruleId','ruleVersion','controlVersion','settingsFingerprint','date','spendWon','observedAtMs'].map(k=>[k,x[k]]));};
const input={connectionId,productId:'nad-budget'};
function fixture(extra={}){
 const handlers=new Map(),mainFrame={url:'kitsadmin://ui/index.html'},webContents={mainFrame,isDestroyed:()=>false},event={sender:webContents,senderFrame:mainFrame},calls=[];let notify,session={actorId,sessionId,token:'MAIN-ONLY-SECRET',expiresAtMs:NOW+3600000};
 const options={enabled:true,ipcMain:{handle:(name,fn)=>{if(handlers.has(name))throw Error('duplicate');handlers.set(name,fn);},removeHandler:name=>handlers.delete(name)},webContents,getSession:()=>session,subscribeSession:fn=>{notify=fn;return()=>{};},serverOrigin:'https://server.invalid',requestOrigin:'https://desktop.invalid',now:()=>NOW,
  transport:async(url,init)=>{calls.push([url,init]);return Response.json({ok:true,state:state()});},...extra};
 const dispose=installExecutionControlBridge(options);return {options,dispose,handlers,event,calls,notify:()=>notify(),setSession:s=>session=s,status:(value=input,e=event)=>handlers.get('execution-control:status')(e,value),call:(action,value,e=event)=>handlers.get(`execution-control:${action}`)(e,value)};
}
test('execution control bridge is disabled by default and exposes sanitized state with hidden bearer',async()=>{
 assert.equal(typeof installExecutionControlBridge(),'function');
 const f=fixture(),result=await f.status();assert.equal(result.status,'ready');assert.equal(result.actorId,actorId);assert.deepEqual(result.state,state());assert.equal(JSON.stringify(result).includes('MAIN-ONLY'),false);
 assert.equal(f.calls[0][0],'https://server.invalid/api/admin/execution-control');assert.deepEqual(JSON.parse(f.calls[0][1].body),{action:'status',...input});assert.equal(f.calls[0][1].headers.authorization,'Bearer MAIN-ONLY-SECRET');assert.equal(f.calls[0][1].redirect,'error');f.dispose();assert.equal(f.handlers.size,0);
});
test('sender, top frame and exact target payload are rejected before transport',async()=>{
 const f=fixture();for(const [value,event]of [[input,{...f.event,sender:{}}],[input,{...f.event,senderFrame:{url:'kitsadmin://ui/index.html'}}],[{...input,spendWon:0},f.event],[{...input,productId:'cmp-other'},f.event],[{...input,connectionId:'bad'},f.event]])assert.deepEqual(await f.status(value,event),{status:'unavailable'});
 assert.equal(f.calls.length,0);f.dispose();
});
test('strict state preserves missing cost and rejects privilege, cross-day and malformed settings data',async()=>{
 assert.equal(validExecutionControlState(state({spendWon:null,observedAtMs:null,startAllowed:false,blockReason:'budget_unavailable'}),NOW),true);
 const invalid=[{date:'2026-12-01'},{spendWon:-1},{dailyBudgetWon:1.5},{observedAtMs:NOW+1},{observedAtMs:NOW-86400000},{blockReason:'arbitrary'},{settingsFingerprint:'bad'},{ruleVersion:-1},{inFlight:true},{running:true},{secretKey:'PRIVATE'},{settings:{...state().settings,windows:[{day:7,startMinute:0,endMinute:1440,pcRank:1,mobileRank:1,maxBid:1000}]}},{settings:{...state().settings,windows:[state().settings.windows[0],state().settings.windows[0]]}}];
 for(const change of invalid){const f=fixture({transport:async()=>Response.json({ok:true,state:state(change)})});assert.deepEqual(await f.status(),{status:'unavailable'});f.dispose();}
 for(const data of [{ok:true,state:state(),secret:'PRIVATE'},{ok:true,state:{...state(),ownerId:actorId}},{ok:false,state:state()}]){const f=fixture({transport:async()=>Response.json(data)});assert.deepEqual(await f.status(),{status:'unavailable'});f.dispose();}
});
test('start transmits exact reviewed versions and stop does not require cost or revision',async()=>{
 const f=fixture(),start={...input,operationId,review:review()},stop={...input,operationId,ruleId};
 assert.equal((await f.call('start',start)).status,'ready');assert.deepEqual(JSON.parse(f.calls[0][1].body),{action:'start',...start});
 assert.equal((await f.call('stop',stop)).status,'ready');assert.deepEqual(JSON.parse(f.calls[1][1].body),{action:'stop',...stop});
 for(const [action,value]of [['start',{...start,review:{...review(),date:'2026-12-01'}}],['start',{...start,review:{...review(),gate:true}}],['start',{...start,operationId:'bad'}],['stop',{...stop,review:review()}],['stop',{...stop,ruleId:'bad'}]])assert.deepEqual(await f.call(action,value),{status:'unavailable'});
 assert.equal(f.calls.length,2);f.dispose();
});
test('an uncertain mutation is never automatically retried and preserves no server error',async()=>{
 let attempts=0;const f=fixture({transport:async()=>{attempts++;throw Error('secret token');}});assert.deepEqual(await f.call('start',{...input,operationId,review:review()}),{status:'unavailable'});await new Promise(resolve=>setImmediate(resolve));assert.equal(attempts,1);f.dispose();
});
test('logout, token changes and newer target requests discard earlier results',async()=>{
 let finish,signal;const f=fixture({transport:async(_url,init)=>{signal=init.signal;return new Promise(resolve=>finish=()=>resolve(Response.json({ok:true,state:state()})));}});
 const pending=f.status();await new Promise(resolve=>setImmediate(resolve));f.notify();assert.equal(signal.aborted,true);finish();assert.deepEqual(await pending,{status:'unavailable'});f.dispose();
 let replace;const changed=fixture({transport:async()=>{replace();return Response.json({ok:true,state:state()});}});replace=()=>changed.setSession({actorId,sessionId,token:'REPLACED',expiresAtMs:NOW+3600000});assert.deepEqual(await changed.status(),{status:'unavailable'});changed.dispose();
 const waiting=[];const latest=fixture({transport:async()=>new Promise(resolve=>waiting.push(resolve))});const one=latest.status();await new Promise(resolve=>setImmediate(resolve));const two=latest.status({connectionId:other,productId:'nad-new'});await new Promise(resolve=>setImmediate(resolve));waiting[1](Response.json({ok:true,state:state()}));assert.equal((await two).connectionId,other);waiting[0](Response.json({ok:true,state:state()}));assert.deepEqual(await one,{status:'unavailable'});latest.dispose();
});
test('the whole request deadline covers stalled session lookups and streaming bodies',async()=>{
 const lookup=fixture({timeoutMs:5,getSession:()=>new Promise(()=>{})});assert.deepEqual(await lookup.status(),{status:'unavailable'});assert.equal(lookup.calls.length,0);lookup.dispose();
 let cancelled=0;const streamed=fixture({timeoutMs:5,transport:async()=>new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array([123]));},cancel(){cancelled++;}}))});assert.deepEqual(await streamed.status(),{status:'unavailable'});assert.equal(cancelled,1);streamed.dispose();
});
test('oversized or malformed bodies and expired/reversed clocks fail without raw error text',async()=>{
 for(const response of [new Response('x'.repeat(16385)),new Response(new Uint8Array([255])),new Response('PRIVATE',{status:503})]){const f=fixture({transport:async()=>response});assert.deepEqual(await f.status(),{status:'unavailable'});f.dispose();}
 const f=fixture();f.setSession({actorId,sessionId,token:'MAIN',expiresAtMs:NOW});assert.deepEqual(await f.status(),{status:'unavailable'});assert.equal(f.calls.length,0);f.dispose();
 let time=NOW;const reverse=fixture({now:()=>time,transport:async()=>{time--;return Response.json({ok:true,state:state()});}});assert.deepEqual(await reverse.status(),{status:'unavailable'});reverse.dispose();
 const error=fixture({transport:async()=>{throw Error('PRIVATE password');}});assert.deepEqual(await error.status(),{status:'unavailable'});error.dispose();
});


test('actual control HTTP boundary accepts bridge payloads and a late start cannot replace a later stop or logout',async()=>{
 const {createAutobidExecutionControlHttp}=await import('../../keyword-api/src/autobid-execution-control-http.mjs');
 let running=false,controlVersion=7,live=true,delay=false,release,entered;const mutations=[];
 const actor={id:actorId,sessionId,expiresAtMs:NOW+3600000,generation:1};
 const current=()=>state({running,controlVersion,startAllowed:!running,blockReason:running?'already_running':'none',stopReason:running?null:'admin_stopped'});
 const http=createAutobidExecutionControlHttp({enabled:true,origin:'https://desktop.invalid',now:()=>NOW,verifySession:async token=>live&&token==='MAIN-ONLY-SECRET'?actor:null,allowRequest:async()=>true,store:{control:async body=>{
  assert.equal(body.actor.id,actorId);assert.equal(body.connectionId,connectionId);assert.equal(body.productId,input.productId);
  if(body.action==='start'){if(body.review.controlVersion!==controlVersion)return null;running=true;controlVersion++;mutations.push(body.action);}
  if(body.action==='stop'){running=false;controlVersion++;mutations.push(body.action);}
  return current();
 }}});
 const f=fixture({transport:async(url,init)=>{const response=await http(new Request(url,init));if(delay&&JSON.parse(init.body).action==='start'){delay=false;entered?.();await new Promise(resolve=>release=resolve);}return response;}});
 try{
  const status=await f.status();assert.deepEqual(status.state,current());assert.equal(Object.keys(status.state).length,14);
  let begun=new Promise(resolve=>entered=resolve);delay=true;const old=f.call('start',{...input,operationId,review:review()});await begun;assert.equal(running,true);
  const stopped=await f.call('stop',{...input,operationId:other,ruleId});assert.equal(stopped.status,'ready');assert.equal(stopped.state.running,false);release();assert.deepEqual(await old,{status:'unavailable'});assert.equal((await f.status()).state.running,false);
  assert.deepEqual(await f.call('start',{...input,operationId,review:review()}),{status:'unavailable'});assert.deepEqual(mutations,['start','stop']);
  const freshReview={...review(),controlVersion};begun=new Promise(resolve=>entered=resolve);delay=true;const late=f.call('start',{...input,operationId,review:freshReview});await begun;live=false;f.setSession(null);f.notify();release();assert.deepEqual(await late,{status:'unavailable'});assert.deepEqual(mutations,['start','stop','start']);
 }finally{f.dispose();release?.();}
});

test('saved-settings start crosses the real HTTP boundary with exact revision and no approval input',async()=>{
 const {createAutobidExecutionControlHttp}=await import('../../keyword-api/src/autobid-execution-control-http.mjs');
 const settings={minBid:50,maxBid:1000,maxChange:100,dailyBudget:1000,windows:state().settings.windows};let received;
 const http=createAutobidExecutionControlHttp({enabled:true,origin:'https://desktop.invalid',now:()=>NOW,verifySession:async()=>({id:actorId,sessionId,expiresAtMs:NOW+3600000,generation:'same'}),allowRequest:async()=>true,store:{control:async input=>{received=input;return state({running:true,startAllowed:false,blockReason:'already_running'});}}});
 const f=fixture({transport:async(url,init)=>http(new Request(url,init))});
 const q={...input,operationId,expectedRevision:1,settings};assert.equal((await f.call('start_saved',q)).state.running,true);assert.equal(received.action,'start_saved');assert.equal(received.expectedRevision,1);assert.deepEqual(received.settings,settings);assert.equal(received.token,'MAIN-ONLY-SECRET');
 for(const invalid of [{...q,evidenceRef:'forged'},{...q,expectedRevision:0},{...q,settings:{...settings,dailyBudget:null}},{...q,settings:{...settings,maxBid:20}}])assert.deepEqual(await f.call('start_saved',invalid),{status:'unavailable'});
 f.dispose();
});

test('a saved-start setup failure preserves only an allowlisted reason after the session fence',async()=>{
 const {createAutobidExecutionControlHttp}=await import('../../keyword-api/src/autobid-execution-control-http.mjs');
 const http=createAutobidExecutionControlHttp({enabled:true,origin:'https://desktop.invalid',now:()=>NOW,verifySession:async()=>({id:actorId,sessionId,expiresAtMs:NOW+3600000,generation:'same'}),allowRequest:async()=>true,store:{control:async()=>({error:'individual_bid_setup_unconfirmed'})}});
 const f=fixture({transport:async(url,init)=>http(new Request(url,init))}),q={...input,operationId,expectedRevision:1,settings:{minBid:50,maxBid:1000,maxChange:100,dailyBudget:1000,windows:state().settings.windows}};
 assert.deepEqual(await f.call('start_saved',q),{status:'unavailable',reason:'individual_bid_setup_unconfirmed'});f.dispose();
 const hostile=fixture({transport:async()=>Response.json({ok:false,reason:'PRIVATE-SECRET'},{status:409})});assert.deepEqual(await hostile.call('start_saved',q),{status:'unavailable'});hostile.dispose();
});
