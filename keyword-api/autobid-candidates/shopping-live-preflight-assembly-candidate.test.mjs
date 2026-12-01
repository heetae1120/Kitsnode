import test from 'node:test';import assert from 'node:assert/strict';
import {createLivePreflightAssemblyCandidate} from './shopping-live-preflight-assembly-candidate.mjs';
const ruleId='11111111-1111-4111-8111-111111111111',connectionId='22222222-2222-4222-8222-222222222222',readId='33333333-3333-4333-8333-333333333333';
function fixture(){
 const rule={ruleId,ruleRevision:1,controlGeneration:2,ruleGeneration:3,connectionId,connectionRevision:4,customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',liveAuthorized:true};
 const campaign={customerId:123,nccCampaignId:'cmp-1',campaignTp:'SHOPPING',status:'ELIGIBLE',userLock:false};
 const group={customerId:123,nccCampaignId:'cmp-1',nccAdgroupId:'grp-1',adgroupType:'SHOPPING',status:'ELIGIBLE',userLock:false,autobidStrategy:{isAutobidActive:false}};
 const ad={customerId:123,nccAdId:'nad-1',nccAdgroupId:'grp-1',type:'SHOPPING_PRODUCT_AD',status:'ELIGIBLE',userLock:false,adAttr:{useGroupBidAmt:false,bidAmt:600}};
 const ok=x=>({ok:true,data:[x]}),writes=[];let reads=0;
 const reader={campaigns:async()=>{reads++;return ok(campaign)},adgroups:async()=>{reads++;return ok(group)},shoppingAds:async()=>{reads++;return ok(ad)}};
 const deps={enabled:true,loadAuthorizedRule:async()=>({...rule}),readerForCustomer:()=>reader,storeObservation:async row=>(writes.push(row),true),newId:()=>readId,now:()=>1000};
 return {rule,campaign,group,ad,reader,deps,writes,reads:()=>reads,run:()=>createLivePreflightAssemblyCandidate(deps)({ruleId,ruleRevision:1})};
}
test('default off performs no authorization, provider reads or writes',async()=>{const f=fixture();f.deps.enabled=false;assert.deepEqual(await f.run(),{ok:false,reason:'disabled'});assert.equal(f.reads(),0);assert.equal(f.writes.length,0)});
test('server-authorized preflight reads and records bound generations without executing a write',async()=>{const f=fixture();assert.deepEqual(await f.run(),{ok:true});assert.equal(f.reads(),3);assert.equal(f.writes[0].bid,600);assert.equal(f.writes[0].controlGeneration,2);assert.equal(f.writes[0].ruleGeneration,3);assert.equal('attemptId' in f.writes[0],false)});
test('stop and resume during hierarchy read prevents recording',async()=>{const f=fixture();f.reader.adgroups=async()=>{f.rule.controlGeneration++;return {ok:true,data:[f.group]}};assert.notEqual((await f.run()).ok,true);assert.equal(f.writes.length,0)});
test('either stop generation changing at each provider-read boundary prevents recording',async()=>{
 for(const stage of ['campaigns','adgroups','shoppingAds'])for(const generation of ['controlGeneration','ruleGeneration']){
  const f=fixture(),read=f.reader[stage];
  f.reader[stage]=async(...args)=>{const result=await read(...args);f.rule[generation]+=2;return result};
  assert.notEqual((await f.run()).ok,true,`${stage}:${generation}`);
  assert.equal(f.writes.length,0,`${stage}:${generation}`);
 }
});
test('authorization revocation after the last read prevents recording',async()=>{
 const f=fixture(),read=f.reader.shoppingAds;
 f.reader.shoppingAds=async(...args)=>{const result=await read(...args);f.rule.liveAuthorized=false;return result};
 assert.notEqual((await f.run()).ok,true);assert.equal(f.writes.length,0);
});
test('native autobidding, wrong group and inherited bidding fail closed',async()=>{for(const mutate of [f=>f.group.autobidStrategy.isAutobidActive=true,f=>f.ad.nccAdgroupId='grp-other',f=>f.ad.adAttr.useGroupBidAmt=true]){const f=fixture();mutate(f);assert.notEqual((await f.run()).ok,true);assert.equal(f.writes.length,0)}});
test('invalid read id or late store rejection never fabricates an observation',async()=>{const f=fixture();f.deps.newId=()=>'';assert.notEqual((await f.run()).ok,true);assert.equal(f.reads(),0);const g=fixture();g.deps.storeObservation=async()=>false;assert.deepEqual(await g.run(),{ok:false,reason:'not_stored'});});
