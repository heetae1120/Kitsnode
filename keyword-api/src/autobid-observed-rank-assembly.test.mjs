import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAutobidObservedRankAssembly} from './autobid-observed-rank-assembly.mjs';
import {createNaverProductBidAdapter} from './autobid-naver-product-adapter.mjs';

function fixture(){
 let time=Date.parse('2026-12-04T01:10:00Z'),bid=200,available=true,intent=null,consumed=false,puts=0,done=null;const slot=time,events=[];
 const claim={attemptId:randomUUID(),ruleId:randomUUID(),slotId:randomUUID(),ruleVersion:1,slotMs:slot,connectionId:randomUUID(),connectionGeneration:randomUUID(),delegationGeneration:randomUUID(),customerId:'123',campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',confirmedBid:200,minBid:50,maxBid:1000,maxChange:50,windowMaxBid:500,windows:[{day:4,startMinute:540,endMinute:1080,pcRank:2,mobileRank:3,maxBid:500}],windowStartsAtMs:Date.parse('2026-12-04T00:00:00Z'),windowEndsAtMs:Date.parse('2026-12-04T09:00:00Z'),singleWriterAgreement:true};
 const profile={id:randomUUID(),revision:1,selected:true,campaignId:claim.campaignId,groupId:claim.groupId,productId:claim.productId,name:'평일 기본',representativeKeyword:'리큐엠',searchSurface:'shopping',device:'pc',settings:{minBid:claim.minBid,maxBid:claim.maxBid,maxChange:claim.maxChange,windows:claim.windows,dailyBudget:10000},schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'bid_only'}};
 const binding={...Object.fromEntries(['ruleId','ruleVersion','connectionId','connectionGeneration','delegationGeneration','campaignId','groupId','productId'].map(k=>[k,claim[k]])),profileId:profile.id,profileRevision:profile.revision};
 const observation=(rank,observedAtMs)=>({connectionId:claim.connectionId,campaignId:claim.campaignId,groupId:claim.groupId,productId:claim.productId,keyword:profile.representativeKeyword,device:'PC',surface:'SHOPPING_SEARCH',placement:'AD',groupAttribution:'exact_ad_id',collectorId:'trusted-synthetic-collector',observedAtMs,status:'observed',rank,searchedThroughRank:10});
 let samples=[observation(5,slot-90000),observation(6,slot-30000)],lastChangedAtMs=slot-180000,sourceReceipt=Object.freeze({}),trustedReceipt=sourceReceipt;
 const store={claim:async()=>{if(!available)return null;available=false;return claim;},markSending:async x=>{events.push('intent');intent=x;return true;},finish:async x=>{done=x;events.push('finish');return {recorded:true,controlState:'running'};},stop:async()=>({stopped:true,inFlight:!!intent})};
 const body=()=>({customerId:'123',nccAdId:'nad-one',nccAdgroupId:'grp-one',type:'SHOPPING_PRODUCT_AD',adAttr:{bidAmt:bid,useGroupBidAmt:false}});
 const deps={enabled:true,store,now:()=>time,
  read:async()=>({customerId:'123',campaignId:claim.campaignId,groupId:claim.groupId,productId:claim.productId,groupCampaignId:claim.campaignId,productGroupId:claim.groupId,productType:'SHOPPING_PRODUCT_AD',campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid,observedAt:time}),
  resolveProfileForClaim:async()=>({enabled:true,profile,binding}),
  readRankObservations:async()=>({profileId:profile.id,profileRevision:profile.revision,bid,lastChangedAtMs,observations:samples,receipt:sourceReceipt}),
  verifyRankObservations:async input=>input.receipt===trustedReceipt,
  verifyAuthority:async()=>true,verifyEstimateBasis:async()=>true,verifyFinalBidLimit:async()=>true,
  adapterFor:async x=>createNaverProductBidAdapter({enabled:true,apiKey:'synthetic',secretKey:'synthetic',customerId:'123',now:()=>time,fetcher:async(_url,options)=>{if(options.method==='PUT'){puts++;events.push('put');bid=JSON.parse(options.body).adAttr.bidAmt;}return new Response(JSON.stringify(body()),{status:200});},verifyIntent:async input=>{if(consumed||intent?.attemptId!==x.attemptId||input.intentId!==x.attemptId||input.desiredBid!==intent.proposedBid||input.expectedBid!==x.expectedBid)return false;consumed=true;return true;}})
 };
 return {deps,claim,profile,binding,events,run:()=>createAutobidObservedRankAssembly(deps).execute({ruleId:claim.ruleId,slotId:claim.slotId,ruleVersion:claim.ruleVersion,expectedSlotMs:slot}),get puts(){return puts;},get bid(){return bid;},get done(){return done;},setSamples:x=>{samples=x;},samples:()=>samples,setTime:x=>{time=x;},get time(){return time;},setLastChanged:x=>{lastChangedAtMs=x;},fakeReceipt:()=>{sourceReceipt={trusted:true};},setBid:x=>{bid=x;claim.confirmedBid=x;}};
}
test('two trusted exact-group observations drive one bounded synthetic bid through durable intent and adapter',async()=>{
 const f=fixture(),r=await f.run();assert.equal(r.status,'applied');assert.equal(f.puts,1);assert.equal(f.bid,250);assert.deepEqual(f.events,['intent','put','finish']);assert.equal(r.providerAtomicity,'unverified');
});

test('trusted missing-ad samples from a verified target prefix drive bounded bootstrap through final source checks',async()=>{
 const f=fixture();f.setSamples(f.samples().map(({rank,...o})=>({...o,status:'not_found',coverage:'rendered_dom_only',complete:false,searchedThroughRank:3})));
 assert.equal((await f.run()).status,'applied');assert.equal(f.bid,250);assert.equal(f.puts,1);
 for(const mutate of [o=>({...o,searchedThroughRank:0}),o=>({...o,coverage:'unknown'}),o=>({...o,complete:true})]){
  const g=fixture();g.setSamples(g.samples().map(({rank,...o})=>mutate({...o,status:'not_found',coverage:'rendered_dom_only',complete:false,searchedThroughRank:3})));assert.equal((await g.run()).status,'blocked');assert.equal(g.puts,0);
 }
 const g=fixture();g.setSamples(g.samples().map(({rank,...o})=>({...o,status:'not_found',coverage:'rendered_dom_only',complete:false,searchedThroughRank:3})));g.fakeReceipt();assert.equal((await g.run()).status,'blocked');assert.equal(g.puts,0);
});
test('unsupported device/surface and invalid or expired profile bindings never send',async()=>{
 const changes=[f=>{f.profile.device='both';},f=>{f.profile.device='mobile';},f=>{f.profile.searchSurface='integrated';},f=>{f.binding.profileRevision=2;},f=>{f.binding.ruleVersion=2;},f=>{f.binding.groupId='grp-other';},f=>{f.profile.selected=false;},f=>{f.profile.schedule={mode:'dated',startDate:'2026-12-01',endDate:'2026-12-03',endAction:'bid_only'};},f=>{f.profile.settings={...f.profile.settings,maxChange:100};}];
 for(const change of changes){const f=fixture();change(f);const result=await f.run();assert.equal(result.status,'blocked');assert.equal(f.puts,0);}
});
test('missing, stale, ambiguous, duplicate-time and unsettled observations are held without provider calls',async()=>{
 const changes=[f=>f.setSamples([]),f=>f.setSamples(f.samples().map(x=>({...x,observedAtMs:f.time-200000}))),f=>f.setSamples(f.samples().map(x=>({...x,groupAttribution:'product_only'}))),f=>f.setSamples(f.samples().map(x=>({...x,groupId:'grp-other'}))),f=>f.setSamples(f.samples().map(x=>({...x,observedAtMs:f.time-30000}))),f=>f.setSamples(f.samples().map(x=>({...x,status:'not_found'}))),f=>f.setLastChanged(f.time-50000)];
 for(const change of changes){const f=fixture();change(f);assert.equal((await f.run()).status,'blocked');assert.equal(f.puts,0);}
});
test('client-shaped evidence without source receipt and independent vetoes cannot authorize writes',async()=>{
 for(const change of [f=>f.fakeReceipt(),f=>{f.deps.verifyEstimateBasis=async()=>false;},f=>{f.deps.verifyFinalBidLimit=async()=>false;},f=>{f.deps.verifyAuthority=async()=>false;}]){const f=fixture();change(f);assert.equal((await f.run()).status,'blocked');assert.equal(f.puts,0);}
});
test('a profile or collector revocation before transmission stops the proposal',async()=>{
 const f=fixture();let checks=0;f.deps.verifyRankObservations=async()=>{checks++;if(checks===2)f.profile.revision++;return true;};assert.equal((await f.run()).status,'blocked');assert.equal(f.puts,0);
 const g=fixture();g.deps.verifyAuthority=async({phase})=>{if(phase==='before_write')g.setTime(g.time+180000);return true;};assert.equal((await g.run()).status,'unconfirmed');assert.equal(g.puts,0);
});
test('unstable or capped observed rank never forces a change',async()=>{
 const f=fixture();f.setSamples(f.samples().map((x,i)=>({...x,rank:i===0?1:5})));assert.equal((await f.run()).status,'unchanged');assert.equal(f.puts,0);
 const g=fixture();g.setBid(500);assert.equal((await g.run()).status,'unchanged');assert.equal(g.puts,0);
});
test('disabled assembly never constructs a source or adapter and retains authorized stop',async()=>{
 const f=fixture(),core=createAutobidObservedRankAssembly({store:f.deps.store,readRankObservations:()=>{throw Error('unexpected');},adapterFor:()=>{throw Error('unexpected');}});
 assert.equal((await core.execute({})).reason,'disabled');assert.equal((await core.stop({ruleId:f.claim.ruleId,actorId:randomUUID(),operationId:randomUUID()})).status,'stopped');
});
