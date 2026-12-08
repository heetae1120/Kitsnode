import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAutobidRegisteredProductObservationHttp} from './autobid-registered-product-observation-http.mjs';
const NOW=Date.now(),origin='https://admin.example.invalid',scope={connectionId:randomUUID(),productId:'nad-one'},actor={id:randomUUID(),sessionId:randomUUID(),expiresAtMs:NOW+60000,generation:randomUUID()};
const value=()=>({ok:true,...scope,campaignId:'cmp-one',groupId:'grp-one',observedAtMs:NOW,campaignName:null,campaignStatus:'PAUSED',campaignStatusReason:null,groupName:null,groupStatus:'PAUSED',groupStatusReason:null,productName:null,productStatus:'ELIGIBLE',productStatusReason:null,useGroupBid:false,individualBid:600,groupBid:null,effectiveBid:600});
const send=(handle,input=scope,headers={})=>handle(new Request(origin+'/api/autobid-product-observation',{method:'POST',headers:{origin,authorization:'Bearer SYNTHETIC','content-type':'application/json',...headers},body:JSON.stringify(input)}));
test('HTTP verifies real-session dependency before/after and emits only exact sanitized observation',async()=>{
 let verified=0,observed=0;const handle=createAutobidRegisteredProductObservationHttp({enabled:true,origin,verifySession:async()=>{verified++;return actor;},verifyOperator:async id=>id===actor.id,allowRequest:async()=>true,observer:{read:async input=>{observed++;assert.deepEqual(input.actor,actor);return value();}},now:()=>NOW});const r=await send(handle);assert.equal(r.status,200);assert.deepEqual(await r.json(),value());assert.equal(verified,2);assert.equal(observed,1);
 assert.equal((await send(handle,{...scope,actor})).status,400);assert.equal((await send(handle,{...scope,campaignId:'cmp-injected'})).status,400);assert.equal((await send(handle,scope,{origin:'https://other.invalid'})).status,403);assert.equal((await send(handle,scope,{authorization:''})).status,401);assert.equal(observed,1);
 for(const suffix of ['?probe=1','#probe','/child'])assert.equal((await handle(new Request(origin+'/api/autobid-product-observation'+suffix,{method:'POST',headers:{origin,authorization:'Bearer SYNTHETIC','content-type':'application/json'},body:JSON.stringify(scope)}))).status,404);assert.equal(observed,1);
});
test('revoked/changed authentication and malformed provider data cannot leak a successful bid',async()=>{
 for(const patch of [{...value(),rawSecret:'do-not-emit'},{...value(),effectiveBid:0},{...value(),connectionId:randomUUID()}]){const h=createAutobidRegisteredProductObservationHttp({enabled:true,origin,verifySession:async()=>actor,allowRequest:async()=>true,observer:{read:async()=>patch},now:()=>NOW});const r=await send(h);assert.equal(r.status,503);assert.doesNotMatch(await r.text(),/do-not-emit/);}
 let calls=0;const h=createAutobidRegisteredProductObservationHttp({enabled:true,origin,verifySession:async()=>++calls===1?actor:{...actor,generation:randomUUID()},allowRequest:async()=>true,observer:{read:async()=>value()},now:()=>NOW});assert.equal((await send(h)).status,401);
});
test('HTTP timeout and provider denial have bounded fixed reasons without mutation endpoints',async()=>{
 const h=createAutobidRegisteredProductObservationHttp({enabled:true,origin,verifySession:async()=>actor,allowRequest:async()=>true,observer:{read:()=>new Promise(()=>{})},now:()=>NOW,timeoutMs:10});assert.equal((await send(h)).status,504);
 const denied=createAutobidRegisteredProductObservationHttp({enabled:true,origin,verifySession:async()=>actor,allowRequest:async()=>true,observer:{read:async()=>({ok:false,reason:'access_denied'})},now:()=>NOW});assert.equal((await send(denied)).status,403);assert.equal((await createAutobidRegisteredProductObservationHttp()(new Request(origin))).status,404);
});
