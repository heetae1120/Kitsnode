'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {installGroupAdvertisingBridge}=require('../group-advertising-bridge.cjs');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333',operationId='44444444-4444-4444-8444-444444444444';
const nowMs=1796300000000,scope={connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'},read={action:'read',...scope},update={action:'update',...scope,operationId,enabled:true};
function response(input,extra={}){const groupEnabled=input.action==='update'?input.enabled:false;return Response.json({ok:true,status:input.action==='read'?'observed':'observed_applied',...scope,groupEnabled,groupStatus:groupEnabled?'ELIGIBLE':'PAUSED',campaignEnabled:true,campaignStatus:'ELIGIBLE',adEnabled:true,adStatus:'ELIGIBLE',servingEligible:groupEnabled,automationRunning:false,inFlight:false,fetchedAtMs:nowMs,fingerprint:'a'.repeat(64),writeEnabled:true,...(input.action==='update'?{operationId:input.operationId,changed:true}:{}),...extra});}
function fixture(transport,options={}){const handlers=new Map(),mainFrame={url:'kitsadmin://ui/index.html'},webContents={mainFrame,isDestroyed:()=>false},event={sender:webContents,senderFrame:mainFrame};let current={actorId,sessionId,token:'synthetic-token',expiresAtMs:nowMs+3600000},clock=nowMs,reset;const dispose=installGroupAdvertisingBridge({enabled:true,ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents,getSession:async()=>current,subscribeSession:fn=>(reset=fn,()=>{}),transport,now:()=>clock,...options});return {call:(input=read,e=event)=>handlers.get('group-advertising:request')(e,input),setNow:value=>{clock=value;},replaceSession:value=>{current=value;},logout:()=>{current=null;reset();},dispose,handlers,event};}
test('main bridge requires one-use fresh read and withholds provider fingerprint from renderer',async()=>{
 const calls=[],f=fixture(async(url,q)=>{assert.equal(url,'https://review.invalid/api/autobid-group-advertising');const body=JSON.parse(q.body);calls.push(body);return response(body);});
 assert.equal((await f.call(update)).reason,'reload_required');const observed=await f.call();assert.equal(observed.status,'ready');assert.equal(observed.groupEnabled,false);assert.equal(observed.fingerprint,undefined);assert.equal(JSON.stringify(observed).includes('synthetic-token'),false);
 const result=await f.call(update);assert.equal(result.applied,true);assert.equal(result.groupEnabled,true);assert.equal(calls[1].expectedEnabled,false);assert.equal(calls[1].expectedFingerprint,'a'.repeat(64));assert.equal((await f.call(update)).reason,'reload_required');f.dispose();
});
test('untrusted frames and renderer-provided proof/credentials are rejected before transport',async()=>{
 let calls=0;const f=fixture(async()=>{calls++;throw Error();});for(const input of [{...read,expectedFingerprint:'a'.repeat(64)},{...read,token:'credential'},{...update,expectedEnabled:false},{...read,connectionId:'bad'},{...update,enabled:'true'}])assert.equal((await f.call(input)).status,'unavailable');assert.equal((await f.call(read,{})).status,'unavailable');assert.equal(calls,0);f.dispose();
});
test('read proof is bound to exact ad and expires after 45 seconds or backward clock',async()=>{
 for(const kind of ['other_product','expired','backward']){let writes=0;const f=fixture(async(_url,q)=>{const b=JSON.parse(q.body);if(b.action==='update')writes++;return response(b);});await f.call();if(kind==='expired')f.setNow(nowMs+45001);if(kind==='backward')f.setNow(nowMs-1);assert.equal((await f.call(kind==='other_product'?{...update,productId:'nad-two'}:update)).reason,'reload_required');assert.equal(writes,0);f.dispose();}
});
test('read-only, running and in-flight snapshots cannot be used to toggle advertising',async()=>{
 for(const [extra,reason] of [[{writeEnabled:false},'writes_disabled'],[{automationRunning:true},'automation_running'],[{inFlight:true},'in_flight']]){let writes=0;const f=fixture(async(_url,q)=>{const b=JSON.parse(q.body);if(b.action==='update')writes++;return response(b,extra);});await f.call();assert.equal((await f.call(update)).reason,reason);assert.equal(writes,0);f.dispose();}
});
test('expired or replaced sessions discard old proofs and late outputs',async()=>{
 const f=fixture(async(_url,q)=>response(JSON.parse(q.body)));f.replaceSession({actorId,sessionId,token:'synthetic-token',expiresAtMs:nowMs});assert.equal((await f.call()).status,'unavailable');f.dispose();
 let enter,release;const entered=new Promise(r=>enter=r),wait=new Promise(r=>release=r),g=fixture(async(_url,q)=>{enter();await wait;return response(JSON.parse(q.body));});const pending=g.call();await entered;g.replaceSession({actorId,sessionId,token:'replacement-token',expiresAtMs:nowMs+3600000});release();assert.equal((await pending).status,'unavailable');assert.equal((await g.call(update)).reason,'reload_required');g.dispose();
});
test('malformed readback invalidates old proof and cannot expose unexpected fields',async()=>{
 let bad=false;const f=fixture(async(_url,q)=>response(JSON.parse(q.body),bad?{secretKey:'must-not-leak'}:{}));await f.call();bad=true;assert.equal((await f.call()).status,'unavailable');assert.equal((await f.call(update)).reason,'reload_required');f.dispose();
 const g=fixture(async(_url,q)=>response(JSON.parse(q.body),{groupEnabled:false,servingEligible:true}));assert.equal((await g.call()).reason,'verification_failed');g.dispose();
});
test('paused campaign and eligible ad remain OFF AIR even if group is ON',async()=>{
 const f=fixture(async(_url,q)=>response(JSON.parse(q.body),{groupEnabled:true,groupStatus:'ELIGIBLE',campaignEnabled:true,campaignStatus:'PAUSED',adEnabled:true,adStatus:'ELIGIBLE',servingEligible:false}));const result=await f.call();assert.equal(result.status,'ready');assert.equal(result.servingEligible,false);assert.equal(result.campaignStatus,'PAUSED');f.dispose();
});
test('timed out write is unknown and never reuses proof or auto-retries',async()=>{
 let calls=0;const f=fixture(async(_url,q)=>{const b=JSON.parse(q.body);calls++;if(b.action==='read')return response(b);return new Promise(()=>{});},{timeoutMs:20});await f.call();assert.equal((await f.call(update)).reason,'write_result_unknown');assert.equal((await f.call(update)).reason,'reload_required');assert.equal(calls,2);f.dispose();
 const g=fixture(async()=>new Promise(()=>{}),{timeoutMs:20});assert.equal((await g.call()).reason,'timeout');g.dispose();
});
test('server automation-stop error is preserved without leaking raw errors',async()=>{
 const f=fixture(async(_url,q)=>{const b=JSON.parse(q.body);return b.action==='read'?response(b):Response.json({ok:false,reason:'automation_stop_required'},{status:409});});await f.call();assert.equal((await f.call(update)).reason,'automation_stop_required');f.dispose();
});
test('main-only applied callback runs only for verified changed readback and cannot fail the switch',async()=>{
 const events=[],f=fixture(async(_url,q)=>response(JSON.parse(q.body)),{onApplied:record=>{events.push(record);throw Error('bookkeeping failure');}});await f.call();assert.equal(events.length,0);const result=await f.call(update);assert.equal(result.applied,true);assert.equal(events.length,1);assert.equal(events[0].input.enabled,true);assert.equal(events[0].session.token,'synthetic-token');assert.equal(JSON.stringify(result).includes('synthetic-token'),false);f.dispose();
 const unknownEvents=[],g=fixture(async(_url,q)=>{const b=JSON.parse(q.body);if(b.action==='update')throw Error('unknown network result');return response(b);},{onApplied:r=>unknownEvents.push(r)});await g.call();assert.equal((await g.call(update)).reason,'write_result_unknown');assert.equal(unknownEvents.length,0);g.dispose();
});

test('ad switch binds expected state to the creative and rejects changes to other switches',async()=>{
 const inputs=[];
 const f=fixture(async(_url,q)=>{const b=JSON.parse(q.body);inputs.push(b);return response(b,{groupEnabled:false,groupStatus:'PAUSED',adEnabled:b.action==='update',adStatus:b.action==='update'?'ELIGIBLE':'PAUSED',servingEligible:false});});
 await f.call();const result=await f.call({...update,target:'ad'});assert.equal(result.status,'ready');assert.equal(result.adEnabled,true);assert.equal(result.groupEnabled,false);assert.equal(inputs[1].target,'ad');assert.equal(inputs[1].expectedEnabled,false);assert.equal((await f.call({...update,target:'ad'})).reason,'reload_required');f.dispose();
 const g=fixture(async(_url,q)=>{const b=JSON.parse(q.body);return response(b,{adEnabled:b.action==='update',adStatus:b.action==='update'?'ELIGIBLE':'PAUSED',servingEligible:false});});await g.call();assert.equal((await g.call({...update,target:'ad'})).reason,'verification_failed');g.dispose();
});
