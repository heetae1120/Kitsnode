import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidCampaignBudgetHttp} from './autobid-campaign-budget-http.mjs';
const origin='https://admin.example',connectionId='00000000-0000-4000-8000-000000000001',actor={id:'00000000-0000-4000-8000-000000000002',sessionId:'00000000-0000-4000-8000-000000000003',expiresAtMs:100000};
const body={action:'read',connectionId,campaignId:'cmp-budget'};
const snapshot={ok:true,status:'observed',connectionId,campaignId:'cmp-budget',budget:{useDailyBudget:true,dailyBudget:10000},fetchedAtMs:1000,fingerprint:'a'.repeat(64),writeEnabled:false,budgetEnforced:false};
const request=(payload=body,options={})=>new Request(origin+'/api/autobid-campaign-budget',{method:'POST',headers:{origin,authorization:'Bearer test-token','content-type':'application/json',...options.headers},body:JSON.stringify(payload),...options});
function fixture(overrides={}){const calls=[];const provider={read:async q=>{calls.push(q);return {...snapshot,secretKey:'no-leak'};},change:async()=>({ok:false,status:'blocked',reason:'writes_disabled'}),...overrides.provider};const handle=createAutobidCampaignBudgetHttp({enabled:true,origin,verifySession:async()=>actor,verifyOperator:async()=>true,allowRequest:async()=>true,now:()=>1000,...overrides,provider});return {handle,calls};}
test('budget boundary default OFF, rejects foreign origins and injected binding',async()=>{
 assert.equal((await createAutobidCampaignBudgetHttp()(request())).status,404);
 const f=fixture();assert.equal((await f.handle(request(body,{headers:{origin:'https://evil.example'}}))).status,403);
 assert.equal((await f.handle(request({...body,customerId:'999'}))).status,400);assert.equal(f.calls.length,0);
});
test('budget read uses authenticated actor and whitelists response',async()=>{
 const f=fixture(),response=await f.handle(request());assert.equal(response.status,200);const result=await response.json();assert.deepEqual(result,snapshot);assert.deepEqual(f.calls[0].actor,actor);assert.equal(JSON.stringify(result).includes('no-leak'),false);
});
test('operator and rate checks run before provider',async()=>{
 const f=fixture({verifyOperator:async()=>false});assert.equal((await f.handle(request())).status,403);assert.equal(f.calls.length,0);
 const g=fixture({allowRequest:async()=>false});assert.equal((await g.handle(request())).status,429);assert.equal(g.calls.length,0);
});
test('post-observation session changes discard output',async()=>{
 let reads=0;const f=fixture({verifySession:async()=>++reads===1?actor:{...actor,sessionId:connectionId}});assert.equal((await f.handle(request())).status,401);
});
test('update requires reviewed fingerprint and returns safe disabled state',async()=>{
 const update={...body,action:'update',operationId:'00000000-0000-4000-8000-000000000004',expectedBudget:snapshot.budget,expectedFingerprint:snapshot.fingerprint,useDailyBudget:true,dailyBudget:20000};
 const f=fixture();const result=await f.handle(request(update));assert.equal(result.status,409);assert.equal((await result.json()).reason,'writes_disabled');
 assert.equal((await f.handle(request({...update,expectedFingerprint:[snapshot.fingerprint]}))).status,400);
});
