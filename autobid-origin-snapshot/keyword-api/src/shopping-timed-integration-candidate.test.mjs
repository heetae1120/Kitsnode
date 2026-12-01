import test from 'node:test';
import assert from 'node:assert/strict';
import {createTimedProviderRead} from './shopping-timed-provider-read-candidate.mjs';
import {createTimedMockRunner} from './shopping-timed-mock-runner-candidate.mjs';
import {createFormalMockAdminEdgeCandidate} from '../../../keyword-api/src/autobid-formal-mock-admin-edge-candidate.mjs';

const ids={ruleId:'11111111-1111-4111-8111-111111111111',connectionId:'22222222-2222-4222-8222-222222222222',claimId:'33333333-3333-4333-8333-333333333333',ownerId:'44444444-4444-4444-8444-444444444444'};
const tickMs=1800000000000, now=tickMs+1000;
const rule={id:ids.ruleId,ownerId:ids.ownerId,connectionId:ids.connectionId,customerId:'123',connectionRevision:1,version:1,mode:'shadow',targetType:'product',campaignId:'cmp-test',groupId:'grp-test',targetId:'nad-test',strategy:'rank',minBid:50,maxBid:1000,maxChange:100,pcPosition:2,mobilePosition:3};

function fixture({estimateBid=800}={}) {
 let active=true, saved=null, reads=0, claims=0;
 const provider=createTimedProviderRead({
  loadClaim:async()=>active?{...rule}:null,
  catalogForScope:()=>async({action})=>{reads++;return {ok:true,items:action==='campaigns'?[{id:rule.campaignId}]:action==='groups'?[{id:rule.groupId,status:'ELIGIBLE',bid:100,userLock:false}]:[{id:rule.targetId,status:'ELIGIBLE',bid:600,useGroupBid:false,userLock:false}]};},
  estimateForScope:()=>async({device,position})=>({ok:true,kind:'product',targetId:rule.targetId,device,deviceEchoed:true,execution:'disabled',position,bid:estimateBid,fetchedAt:now}),
 });
 const store={claim:async({claimId})=>{claims++;return {claimId,tickMs}},append:async({result})=>{if(!active)return false;saved=result;return true}};
 const run=enabled=>createTimedMockRunner({enabled,store,provider,newId:()=>ids.claimId,now:()=>now});
 return {provider,run,revoke:()=>{active=false},get saved(){return saved},get reads(){return reads},get claims(){return claims}};
}
const request={ruleId:ids.ruleId,ruleVersion:1};

test('timed mock records a capped proposal without enabling execution',async()=>{
 const f=fixture();assert.equal((await f.run(true)(request)).status,'recorded');
 assert.equal(f.saved.currentBid,600);assert.equal(f.saved.proposedBid,700);
 assert.ok(f.saved.proposedBid<=rule.maxBid);assert.equal(f.saved.execution,'disabled');assert.equal(f.saved.rankGuaranteed,false);
});
test('over-cap estimate records a blocked decision without a proposal',async()=>{
 const f=fixture({estimateBid:1010});assert.equal((await f.run(true)(request)).status,'recorded');
 assert.equal(f.saved.proposedBid,null);assert.ok(f.saved.blockers.includes('rank_target_above_cap'));
});
test('disabled runner does not claim or read and revoked scope is denied',async()=>{
 const f=fixture();assert.equal((await f.run(false)(request)).reason,'disabled');assert.equal(f.claims,0);assert.equal(f.reads,0);
 f.revoke();assert.equal((await f.run(true)(request)).reason,'simulation_unavailable');assert.equal(f.reads,0);assert.equal(f.saved,null);
});
test('scope revision change during hierarchy read fails closed',async()=>{
 let loads=0,reads=0;
 const provider=createTimedProviderRead({loadClaim:async()=>({...rule,connectionRevision:++loads>1?2:1}),catalogForScope:()=>async()=>{reads++;return {ok:true,items:[{id:rule.campaignId}]}},estimateForScope:()=>async()=>({})});
 const claim={claimId:ids.claimId,ruleId:ids.ruleId,ruleVersion:1,tickMs};
 await assert.rejects(provider.readSnapshot(rule,claim));assert.equal(reads,1);
});
test('stopped rule rejects the result at append',async()=>{
 const f=fixture();let attempts=0;
 const run=createTimedMockRunner({enabled:true,provider:f.provider,newId:()=>ids.claimId,now:()=>now,store:{claim:async({claimId})=>({claimId,tickMs}),append:async()=>{attempts++;return false}}});
 const result=await run(request);assert.equal(result.reason,'state_changed_or_history_unavailable');assert.equal(attempts,1);
});
test('recorded mock decision reaches the authorized latest-result endpoint',async()=>{
 const f=fixture();
 assert.equal((await f.run(true)(request)).status,'recorded');
 const actor=ids.ownerId, session=ids.connectionId, origin='https://heetae1120.github.io';
 const app=createFormalMockAdminEdgeCandidate({
  env:{KITS_AUTOBID_FORMAL_ADMIN_ENABLED:'true',KITS_AUTOBID_ADMIN_MOCK_ENABLED:'true',KITS_AUTOBID_ALLOWED_ORIGIN:origin,KITS_AUTOBID_FORMAL_SCOPE_ID:ids.ruleId},
  verifySession:async()=>({id:actor,sessionId:session}),readOperators:()=>actor,allowRequest:async()=>true,
  serviceClient:{rpc:async(name,args)=>{assert.equal(name,'kits_formal_mock_latest');assert.equal(args.p_scope,ids.ruleId);return {data:{ok:true,mode:'shadow',execution:'disabled',latest:{tickMs,currentBid:f.saved.currentBid,proposedBid:f.saved.proposedBid,blockers:f.saved.blockers}}}}},
 });
 const response=await app(new Request('https://fixture.invalid/',{method:'POST',headers:{origin,authorization:'Bearer valid','content-type':'application/json'},body:JSON.stringify({action:'latest'})}));
 assert.equal(response.status,200);
 const result=await response.json();assert.equal(result.execution,'disabled');assert.equal(result.latest.currentBid,600);assert.equal(result.latest.proposedBid,700);
});
