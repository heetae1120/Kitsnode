import test from 'node:test';import assert from 'node:assert/strict';
import {createLiveDraftConsentHttp} from './autobid-live-draft-consent-http-candidate.mjs';
import {AUTOBID_LIVE_CONSENT_DRAFT as policy} from './autobid-live-consent-draft-candidate.mjs';
const origin='https://heetae1120.github.io',owner='11111111-1111-4111-8111-111111111111',scope='22222222-2222-4222-8222-222222222222',operation='33333333-3333-4333-8333-333333333333';
const body={action:'accept',operationId:operation,scopeId:scope,ruleVersion:3,policyVersion:policy.version,policyHash:policy.sha256,accepted:true};
const request=(value=body,token='valid',requestOrigin=origin)=>new Request('https://candidate.invalid/',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(value)});
function candidate(overrides={}){return createLiveDraftConsentHttp({enabled:true,origin,fixedOwner:owner,fixedScope:scope,verifySession:async t=>t==='valid'?{id:owner}:null,allowRequest:async()=>true,clientForToken:()=>({rpc:async()=>({data:{ok:true,mode:'draft_only'}})}),...overrides})}
test('default OFF and invalid identity never record a draft consent',async()=>{
 assert.equal((await createLiveDraftConsentHttp()(request())).status,404);
 let writes=0;const h=candidate({clientForToken:()=>({rpc:async()=>{writes++;return {data:{ok:true,mode:'draft_only'}}}})});
 assert.equal((await h(request(body,'invalid'))).status,401);assert.equal((await h(request(body,'valid','https://evil.invalid'))).status,403);
 assert.equal((await h(request({...body,accepted:false}))).status,400);assert.equal((await h(request({...body,scopeId:owner}))).status,400);
 assert.equal((await h(request({...body,policyVersion:'mock-only-v1'}))).status,400);assert.equal(writes,0);
});
test('only owner draft consent reaches a scoped rate-limited RPC; success explicitly disables execution',async()=>{
 let arg;const h=candidate({clientForToken:()=>({rpc:async(name,params)=>{arg={name,params};return {data:{ok:true,mode:'draft_only'}}}})});
 const res=await h(request());assert.equal(res.status,200);assert.deepEqual(await res.json(),{ok:true,mode:'draft_only',execution:'disabled'});assert.equal(arg.name,'autobid_live_draft_candidate');assert.equal(arg.params.p_scope,scope);
 assert.equal((await candidate({allowRequest:async()=>false})(request())).status,429);
 assert.equal((await candidate({clientForToken:()=>({rpc:async()=>({data:null,error:{}})})})(request())).status,409);
});
