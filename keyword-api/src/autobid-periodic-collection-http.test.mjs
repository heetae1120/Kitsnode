import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidPeriodicCollectionHttp} from './autobid-periodic-collection-http.mjs';
const actor={id:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222',generation:'33333333-3333-4333-8333-333333333333',expiresAtMs:2000000000000};
const result={ok:true,status:'idle',attemptedTargets:0,completedTargets:0,failedTargets:0,storedDays:0};
const request=(body={action:'tick'},extra={})=>new Request('https://server.invalid/api/admin/performance-collection',{method:'POST',headers:{origin:'https://desktop.invalid',authorization:'Bearer SECRET','content-type':'application/json'},body:JSON.stringify(body),...extra});
function fixture(extra={}){let calls=0;const handle=createAutobidPeriodicCollectionHttp({enabled:true,origin:'https://desktop.invalid',verifySession:async()=>actor,allowRequest:async()=>true,collector:{tick:async()=>{calls++;return result;}},...extra});return {handle,get calls(){return calls;}};}
test('heartbeat default OFF and strict source/body reject before any work',async()=>{
 assert.equal((await createAutobidPeriodicCollectionHttp()(request())).status,404);const f=fixture();
 assert.equal((await f.handle(request({action:'tick',connectionId:actor.id}))).status,400);assert.equal((await f.handle(request({action:'tick'},{headers:{origin:'https://wrong.invalid'}}))).status,403);assert.equal(f.calls,0);
});
test('heartbeat returns only known counters and rechecks session after work',async()=>{
 const f=fixture({collector:{tick:async()=>({...result,token:'PRIVATE'})}});assert.deepEqual(await (await f.handle(request())).json(),result);
 let verified=0;const replaced=fixture({verifySession:async()=>++verified===1?actor:{...actor,generation:'44444444-4444-4444-8444-444444444444'}});assert.equal((await replaced.handle(request())).status,401);
});
test('heartbeat applies its deadline to body, Auth and quota before scheduler starts',async()=>{
 for(const extra of [{verifySession:()=>new Promise(()=>{})},{allowRequest:()=>new Promise(()=>{})}]){const f=fixture({timeoutMs:10,...extra});assert.equal((await f.handle(request())).status,503);assert.equal(f.calls,0);}
});
test('malformed scheduler counters and raw exceptions never reach the caller',async()=>{
 for(const tick of [async()=>({...result,storedDays:999}),async()=>{throw Error('PRIVATE');}]){const f=fixture({collector:{tick}}),response=await f.handle(request());assert.equal(response.status,503);assert.deepEqual(await response.json(),{ok:false});}
});
