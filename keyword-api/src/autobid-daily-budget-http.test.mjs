import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidDailyBudgetHttp} from './autobid-daily-budget-http.mjs';
const NOW=Date.parse('2026-12-02T03:00:00Z'),actor={id:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222',generation:'33333333-3333-4333-8333-333333333333',expiresAtMs:NOW+3600000};
const binding={ownerId:'55555555-5555-4555-8555-555555555555',connectionId:'44444444-4444-4444-8444-444444444444',productId:'nad-budget',campaignId:'cmp-budget',groupId:'grp-budget',customerId:'910202',adAccountId:'910303',connectionRevision:1,delegationGeneration:'66666666-6666-4666-8666-666666666666',authorityGeneration:'77777777-7777-4777-8777-777777777777'};
const state={ok:true,date:'2026-12-02',budgetWon:1000,spendWon:1000,observedAtMs:NOW-1,status:'reached',configuredRules:1,runningRules:0,stoppedRules:1,source:'cached',basis:'reported_cumulative',coverage:'unverified',dataThroughMs:null,mayBeDelayed:true};
const body={action:'status',connectionId:binding.connectionId,productId:binding.productId},origin='https://desktop.invalid';
const request=(value=body)=>new Request('https://server.invalid/api/admin/daily-budget',{method:'POST',headers:{origin,authorization:'Bearer MAIN','content-type':'application/json'},body:JSON.stringify(value)});
const options={enabled:true,origin,now:()=>NOW,verifySession:async()=>({...actor}),allowRequest:async()=>true,resolveTarget:async()=>({...binding}),store:{readState:async()=>({...state,PRIVATE:'NEVER-RETURN'})}};
test('budget status defaults OFF and rejects cost or actor input without touching the store',async()=>{
 assert.equal((await createAutobidDailyBudgetHttp()(request())).status,404);let reads=0;const handle=createAutobidDailyBudgetHttp({...options,store:{readState:async()=>{reads++;return state;}}});
 for(const value of [{...body,spendWon:0},{...body,actor},{action:'observe',connectionId:body.connectionId,productId:body.productId}])assert.equal((await handle(request(value))).status,400);assert.equal(reads,0);
});
test('budget status exposes only the bound current-day snapshot and no private binding or raw fields',async()=>{const response=await createAutobidDailyBudgetHttp(options)(request());assert.equal(response.status,200);const value=await response.json();assert.equal(value.state.status,'reached');assert.equal(Object.keys(value.state).length,13);assert.doesNotMatch(JSON.stringify(value),/PRIVATE|NEVER-RETURN|910202|ownerId/);});
test('session replacement or target rebind during a read discards the entire status',async()=>{
 let changed=false;const swapped=createAutobidDailyBudgetHttp({...options,verifySession:async()=>({...actor,...(changed?{sessionId:binding.ownerId}:{})}),store:{readState:async()=>{changed=true;return state;}}});assert.equal((await swapped(request())).status,401);
 let calls=0;const rebound=createAutobidDailyBudgetHttp({...options,resolveTarget:async()=>({...binding,connectionRevision:++calls})});assert.equal((await rebound(request())).status,403);
});
test('status deadline includes Auth and missing or previous-day amounts remain unavailable',async()=>{
 const handle=createAutobidDailyBudgetHttp({...options,timeoutMs:5,verifySession:()=>new Promise(()=>{})});assert.equal((await handle(request())).status,503);
 assert.equal((await createAutobidDailyBudgetHttp({...options,store:{readState:async()=>({...state,date:'2026-12-01'})}})(request())).status,503);
});
