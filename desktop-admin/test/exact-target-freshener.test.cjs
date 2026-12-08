'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {createExactTargetFreshener}=require('../product-data-bridge.cjs');
function fixture(){let clock=1000,calls=0;const session={actorId:randomUUID(),sessionId:randomUUID(),token:'SYNTHETIC',expiresAtMs:999999},scope={connectionId:randomUUID(),campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};const options={getSession:async()=>session,now:()=>clock,serverOrigin:'https://server.invalid',requestOrigin:'https://desktop.invalid',transport:async(url,init)=>{calls++;assert.equal(url,'https://server.invalid/api/autobid-target-refresh');assert.deepEqual(JSON.parse(init.body),scope);return Response.json({ok:true,...scope});}};return {session,scope,options,calls:()=>calls,advance:ms=>clock+=ms};}
test('main-only receipt is bound to authenticated actor/session/scope and expires with ample proof headroom',async()=>{const f=fixture(),fresh=createExactTargetFreshener(f.options),input={scope:f.scope,session:f.session};assert.equal((await fresh(input)).ok,true);assert.equal((await fresh(input)).ok,true);assert.equal(f.calls(),1);f.advance(60000);assert.equal((await fresh(input)).ok,true);assert.equal(f.calls(),2);f.session.token='RENEWED';assert.equal((await fresh(input)).ok,true);assert.equal(f.calls(),3);assert.equal((await fresh({...input,session:{actorId:f.session.actorId,sessionId:randomUUID()}})).ok,false);assert.equal(f.calls(),3);});
test('wrong scope receipts and identity changes during exact GET cannot become freshness proof',async()=>{const f=fixture();let calls=0;const fresh=createExactTargetFreshener({...f.options,transport:async()=>{calls++;f.session.sessionId=randomUUID();return Response.json({ok:true,...f.scope});}});assert.equal((await fresh({scope:f.scope})).ok,false);assert.equal((await fresh({scope:{...f.scope,ownerId:randomUUID()}})).ok,false);assert.equal(calls,1);});
test('five simultaneous readers share one exact target refresh and retain session fences',async()=>{
 const f=fixture();let release,calls=0;const gate=new Promise(r=>release=r);
 const fresh=createExactTargetFreshener({...f.options,transport:async()=>{calls++;await gate;return Response.json({ok:true,...f.scope});}});
 const reads=Array.from({length:5},()=>fresh({scope:{...f.scope}}));await new Promise(r=>setImmediate(r));assert.equal(calls,1);release();assert.deepEqual(await Promise.all(reads),Array(5).fill({ok:true}));
 f.advance(60000);let finish;const held=new Promise(r=>finish=r);const guarded=createExactTargetFreshener({...f.options,transport:async()=>{await held;return Response.json({ok:true,...f.scope});}});
 const stale=[guarded({scope:f.scope}),guarded({scope:f.scope})];await new Promise(r=>setImmediate(r));f.session.token='CHANGED';finish();assert.deepEqual(await Promise.all(stale),[{ok:false},{ok:false}]);
});
test('failed shared requests are retried and different targets never share evidence',async()=>{
 const f=fixture();let calls=0;const fresh=createExactTargetFreshener({...f.options,transport:async(_url,init)=>{calls++;if(calls===1)throw Error('offline');return Response.json({ok:true,...JSON.parse(init.body)});}});
 assert.deepEqual(await Promise.all([fresh({scope:f.scope}),fresh({scope:f.scope})]),[{ok:false},{ok:false}]);assert.equal(calls,1);
 assert.equal((await fresh({scope:f.scope})).ok,true);assert.equal(calls,2);
 assert.equal((await fresh({scope:{...f.scope,productId:'nad-other'}})).ok,true);assert.equal(calls,3);
});
