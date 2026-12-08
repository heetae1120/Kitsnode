import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import {createAutobidObservedStateProvider} from './autobid-observed-state-provider.mjs';
function fixture(){
 let time=Date.parse('2026-12-04T01:00:01Z'),bid=200,native=false,role='MASTER',changed=false;const calls=[];
 const b={ruleId:randomUUID(),connectionId:randomUUID(),ownerId:randomUUID(),customerId:'202',adAccountId:'303',connectionRevision:1,connectionGeneration:randomUUID(),delegationGeneration:randomUUID(),adminRegistryVersion:1,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};
 const c={...b,attemptId:randomUUID(),slotId:randomUUID(),ruleVersion:0,slotMs:time-1000,confirmedBid:200,minBid:50,maxBid:1000,maxChange:50,windowMaxBid:500,windowStartsAtMs:time-3601000,windowEndsAtMs:time+3599000,singleWriterAgreement:true,windows:[{day:4,startMinute:540,endMinute:660,pcRank:2,mobileRank:3,maxBid:500}]};
 const provider=createAutobidObservedStateProvider({enabled:true,resolveBinding:async()=>({...b,connectionRevision:changed?2:1}),getOperatorCredentials:async()=>({apiKey:'synthetic',secretKey:'secret',principalCustomerId:'101'}),now:()=>time,fetcher:async(url,input)=>{
  calls.push(url.pathname);assert.equal(input.method,'GET');assert.equal(input.headers['X-Signature'],createHmac('sha256','secret').update(`${input.headers['X-Timestamp']}.GET.${url.pathname}`).digest('base64'));
  if(url.pathname==='/ad-accounts')return Response.json({content:[{adAccountNo:303,roleName:role,adAccount:{masterCustomerId:202}}],last:true});
  if(url.pathname==='/ncc/campaigns/cmp-one')return Response.json({customerId:202,nccCampaignId:'cmp-one',campaignTp:'SHOPPING',status:'ELIGIBLE',userLock:false});
  if(url.pathname==='/ncc/adgroups/grp-one')return Response.json({customerId:202,nccCampaignId:'cmp-one',nccAdgroupId:'grp-one',adgroupType:'SHOPPING',status:'ELIGIBLE',userLock:false,autobidStrategy:{isAutobidActive:native}});
  if(url.pathname==='/ncc/ads/nad-one')return Response.json({customerId:202,nccAdId:'nad-one',nccAdgroupId:'grp-one',type:'SHOPPING_PRODUCT_AD',status:'ELIGIBLE',userLock:false,adAttr:{bidAmt:bid,useGroupBidAmt:false}});throw Error('unexpected provider request');
 }});
 const proposal={bid:250,decision:{basis:'observed_keyword_ad_rank',device:'PC',surface:'SHOPPING_SEARCH',execution:'disabled',rankGuaranteed:false,status:'proposed',proposedBid:250,targetRank:2}};
 return {provider,c,proposal,calls,setBid:x=>bid=x,setNative:x=>native=x,setRole:x=>role=x,changeBinding:()=>changed=true,setTime:x=>time=x,get time(){return time;}};
}
test('observed provider validates signed hierarchy and opaque receipts without any estimate request',async()=>{
 const f=fixture(),snapshot=await f.provider.read(f.c);assert.equal(snapshot.bid,200);
 for(const phase of ['proposal','before_send','before_write'])assert.equal(await f.provider.verifyEstimateBasis({claim:f.c,snapshot:{...snapshot},proposal:f.proposal,phase}),true);
 assert.equal(await f.provider.verifyFinalBidLimit({claim:f.c,snapshot,proposal:f.proposal,phase:'before_send'}),true);assert.equal(f.calls.some(x=>x.includes('estimate')),false);
 assert.equal(await f.provider.verifyEstimateBasis({claim:f.c,snapshot:JSON.parse(JSON.stringify(snapshot)),proposal:f.proposal,phase:'proposal'}),false);
});
test('changed bid/native strategy/account role/binding and old snapshots block final observed verification',async()=>{
 for(const change of [f=>f.setBid(210),f=>f.setNative(true),f=>f.setRole('READ_ONLY'),f=>f.changeBinding(),f=>f.setTime(f.time+31000)]){const f=fixture(),snapshot=await f.provider.read(f.c);change(f);assert.equal(await f.provider.verifyEstimateBasis({claim:f.c,snapshot,proposal:f.proposal,phase:'before_write'}),false);}
 const f=fixture(),snapshot=await f.provider.read(f.c);assert.equal(await f.provider.verifyFinalBidLimit({claim:f.c,snapshot,proposal:{...f.proposal,bid:1000},phase:'before_send'}),false);
});
