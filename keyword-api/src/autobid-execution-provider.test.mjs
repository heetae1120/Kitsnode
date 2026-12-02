import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createAutobidExecutionProvider} from './autobid-execution-provider.mjs';
import {calculateTimedBidProposal} from './autobid-core-decision.mjs';
import {compareDeviceRankEstimates} from './dual-device-estimate.mjs';
import {createAutobidCoreAssembly} from './autobid-execution-core-integration.mjs';
import {createNaverProductBidAdapter} from './autobid-naver-product-adapter.mjs';

const uuid=n=>`${String(n).padStart(8,'0')}-1111-4111-8111-111111111111`;
const start=Date.parse('2026-11-30T00:00:00Z'),day='2026-11-30';
function fixture(options={}){
 let time=start+1000,bid=600,contextChanged=false,role='MASTER',native=false;
 const binding={ruleId:uuid(1),connectionId:uuid(2),ownerId:uuid(3),customerId:'202',adAccountId:'303',connectionRevision:2,connectionGeneration:uuid(4),delegationGeneration:uuid(5),adminRegistryVersion:1,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};
 const claim={attemptId:uuid(6),ruleId:binding.ruleId,slotId:uuid(7),ruleVersion:0,slotMs:start,connectionId:binding.connectionId,connectionGeneration:binding.connectionGeneration,delegationGeneration:binding.delegationGeneration,customerId:binding.customerId,campaignId:binding.campaignId,groupId:binding.groupId,productId:binding.productId,confirmedBid:600,minBid:50,maxBid:1000,maxChange:100,windowMaxBid:900,windowStartsAtMs:start,windowEndsAtMs:start+3600000,singleWriterAgreement:true,windows:[{day:0,startMinute:540,endMinute:600,pcRank:1,mobileRank:2,maxBid:900}]};
 const calls=[];
 const fetcher=async(url,input)=>{
  calls.push({url,input});assert.equal(url.origin,'https://api.searchad.naver.com');assert.equal(input.redirect,'error');if(input.credentials!==undefined)assert.equal(input.credentials,'omit');if(input.cache!==undefined)assert.equal(input.cache,'no-store');
  assert.equal(input.headers['X-Signature'],createHmac('sha256','secret').update(`${input.headers['X-Timestamp']}.${input.method}.${url.pathname}`).digest('base64'));
  let value;
  if(url.pathname==='/ad-accounts'){assert.equal(input.method,'GET');assert.equal(input.headers['X-Customer'],'101');value={content:[{adAccountNo:303,roleName:role,adAccount:{masterCustomerId:202}}],last:true};}
  else{
   assert.equal(input.headers['X-Customer'],'202');
   if(url.pathname==='/ncc/campaigns/cmp-one')value={customerId:202,nccCampaignId:'cmp-one',campaignTp:'SHOPPING',status:'ELIGIBLE',userLock:false};
   else if(url.pathname==='/ncc/adgroups/grp-one')value={customerId:202,nccCampaignId:'cmp-one',nccAdgroupId:'grp-one',adgroupType:'SHOPPING',status:'ELIGIBLE',userLock:false,autobidStrategy:{isAutobidActive:native}};
   else if(url.pathname==='/ncc/ads/nad-one'){if(input.method==='PUT'){assert.equal(options.allowWrite,true);bid=JSON.parse(input.body).adAttr.bidAmt;}value={customerId:202,nccAdgroupId:'grp-one',nccAdId:'nad-one',type:'SHOPPING_PRODUCT_AD',status:'ELIGIBLE',userLock:false,adAttr:{bidAmt:bid,useGroupBidAmt:false}};}
   else if(url.pathname==='/stats'){assert.equal(input.method,'GET');assert.deepEqual(JSON.parse(url.searchParams.get('timeRange')),{since:day,until:day});value={data:[{id:'nad-one',salesAmt:120}]};}
   else if(url.pathname==='/npla-estimate/average-position-bid/id'){
    assert.equal(input.method,'POST');const body=JSON.parse(input.body);assert.deepEqual(body.items,[{key:'nad-one',position:body.device==='PC'?1:2}]);
    const row={nccAdId:'nad-one',position:body.items[0].position,bid:body.device==='PC'?800:700};value=options.omitDevice?row:{device:body.device,estimate:[row]};
   }else throw Error('Unexpected provider path');
  }
  const altered=options.alter?.(url,input,value);return altered instanceof Response?altered:Response.json(altered??value);
 };
 const provider=createAutobidExecutionProvider({enabled:true,estimatePolicy:options.policy??'naver_average_position_bid_v1',estimateDeviceBindingPolicy:options.devicePolicy??'provider_echo',resolveBinding:async()=>contextChanged?{...binding,connectionRevision:3}:binding,getOperatorCredentials:options.credentials??(async()=>({apiKey:'key',secretKey:'secret',principalCustomerId:'101'})),fetcher,now:()=>time,timeoutMs:options.timeoutMs??8000});
 const proposal=(snapshot,quote,devicePolicy=options.devicePolicy??'provider_echo')=>{const decision=calculateTimedBidProposal({enabled:true,running:true,rule:{productId:claim.productId,timezone:'Asia/Seoul',minBid:claim.minBid,maxBid:claim.maxBid,maxChange:claim.maxChange,windows:claim.windows},nowMs:time,currentBid:snapshot.bid,pcEstimate:quote?.pc,mobileEstimate:quote?.mobile,estimateDeviceBindingPolicy:devicePolicy});return {bid:decision.proposedBid,decision};};
 return {provider,binding,claim,calls,proposal,fetcher,now:()=>time,setTime:t=>time=t,setBid:x=>bid=x,setRole:x=>role=x,setNative:x=>native=x,changeContext:()=>contextChanged=true};
}

test('default disabled and strict model policy cannot manufacture provider evidence',async()=>{
 const off=createAutobidExecutionProvider();assert.equal(await off.read({}),null);assert.equal(await off.verifyEstimateBasis({}),false);
 const f=fixture({policy:'strict'}),snapshot=await f.provider.read(f.claim);assert.equal(snapshot.bid,600);assert.equal(await f.provider.estimate({claim:f.claim,snapshot}),null);assert.equal(f.calls.filter(x=>x.input.method==='POST').length,0);
});

test('signed source receipts bind target, observed hierarchy, both devices and exact bounded proposal',async()=>{
 const f=fixture(),first=await f.provider.read(f.claim),quote=await f.provider.estimate({claim:f.claim,snapshot:first}),proposal=f.proposal(first,quote);
 assert.equal(proposal.bid,700);assert.equal(proposal.decision.rankGuaranteed,false);assert.equal(proposal.decision.estimateSourceAge,'unverified');
 const second=await f.provider.read(f.claim);
 for(const phase of ['proposal','before_send','before_write']){
  const input={claim:f.claim,snapshot:second,proposal,phase};assert.equal(await f.provider.verifyEstimateBasis(input),true);assert.equal(await f.provider.verifyFinalBidLimit(input),true);
 }
 assert.equal(f.calls.filter(x=>x.input.method==='POST').length,2);assert.equal(f.calls.some(x=>['PUT','PATCH','DELETE'].includes(x.input.method)),false);
 f.setBid(700);assert.equal((await f.provider.read(f.claim)).bid,700); // Post-PUT observation does not require the old baseline.
});

test('device omission remains honest and requires the reviewed request contract end to end',async()=>{
 const strict=fixture({omitDevice:true}),snapshot=await strict.provider.read(strict.claim);assert.equal(await strict.provider.estimate({claim:strict.claim,snapshot}),null);
 const f=fixture({omitDevice:true,devicePolicy:'reviewed_request_contract'}),first=await f.provider.read(f.claim),quote=await f.provider.estimate({claim:f.claim,snapshot:first});
 assert.equal(quote.pc.deviceEchoed,false);assert.equal(quote.mobile.deviceEchoed,false);assert.equal(quote.pc.requestDeviceBound,true);
 assert.equal(compareDeviceRankEstimates({kind:'product',targetId:'nad-one',pc:quote.pc,mobile:quote.mobile,maxBid:900,nowMs:f.now()}).status,'unavailable');
 const proposal=f.proposal(first,quote);assert.equal(proposal.decision.estimateDeviceBinding,'request_contract_reviewed');assert.equal(await f.provider.verifyEstimateBasis({claim:f.claim,snapshot:first,proposal,phase:'proposal'}),true);
 assert.equal(compareDeviceRankEstimates({kind:'keyword',targetId:'nkw-one',pc:{...quote.pc,kind:'keyword',targetId:'nkw-one'},mobile:{...quote.mobile,kind:'keyword',targetId:'nkw-one'},maxBid:900,nowMs:f.now(),deviceBindingPolicy:'reviewed_request_contract'}).status,'unavailable');
});

test('forged snapshot, quote numbers, proposal, claim and changed local binding cannot authorize',async()=>{
 const f=fixture(),snapshot=await f.provider.read(f.claim),quote=await f.provider.estimate({claim:f.claim,snapshot}),proposal=f.proposal(snapshot,quote),input={claim:f.claim,snapshot,proposal,phase:'before_send'};
 for(const tampered of [{...input,snapshot:{...snapshot,bid:610}},{...input,snapshot:JSON.parse(JSON.stringify(snapshot))},{...input,claim:{...f.claim,attemptId:uuid(8)}},{...input,claim:{...f.claim,maxChange:200}},{...input,proposal:{...proposal,bid:800}},{...input,proposal:{...proposal,decision:{...proposal.decision,rankGuaranteed:true}}}])assert.equal(await f.provider.verifyEstimateBasis(tampered),false);
 const g=fixture(),fake={...snapshot};assert.equal(await g.provider.verifyEstimateBasis({claim:g.claim,snapshot:fake,proposal,phase:'proposal'}),false);
 f.changeContext();assert.equal(await f.provider.verifyEstimateBasis(input),false);
});

test('each final applicability check re-reads remote strategy and bid, while stale and reversed clocks block',async()=>{
 for(const change of [f=>f.setNative(true),f=>f.setBid(610),f=>f.setRole('READ_ONLY')]){
  const f=fixture(),snapshot=await f.provider.read(f.claim),quote=await f.provider.estimate({claim:f.claim,snapshot}),proposal=f.proposal(snapshot,quote);change(f);
  assert.equal(await f.provider.verifyEstimateBasis({claim:f.claim,snapshot,proposal,phase:'before_write'}),false);
 }
 const f=fixture(),snapshot=await f.provider.read(f.claim),quote=await f.provider.estimate({claim:f.claim,snapshot}),proposal=f.proposal(snapshot,quote);
 f.setTime(f.now()+30001);assert.equal(await f.provider.verifyFinalBidLimit({claim:f.claim,snapshot,proposal,phase:'before_send'}),false);
 const g=fixture(),s=await g.provider.read(g.claim);g.setTime(g.now()-1);assert.equal(await g.provider.estimate({claim:g.claim,snapshot:s}),null);g.setTime(start+2000);assert.equal(await g.provider.read(g.claim),null);
});

test('inactive, foreign, group-bid and ambiguous mapping states never yield a usable snapshot',async()=>{
 for(const alter of [(url,_input,v)=>url.pathname.includes('/campaigns/')?{...v,userLock:true}:v,(url,_input,v)=>url.pathname.includes('/adgroups/')?{...v,nccCampaignId:'cmp-foreign'}:v,(url,_input,v)=>url.pathname.includes('/ads/')?{...v,adAttr:{...v.adAttr,useGroupBidAmt:true}}:v,(url,_input,v)=>url.pathname==='/ad-accounts'?{...v,content:[...v.content,...v.content]}:v]){const f=fixture({alter});assert.equal(await f.provider.read(f.claim),null);}
 const f=fixture();f.setRole('READ_ONLY');assert.equal(await f.provider.read(f.claim),null);
});

test('conflicting estimate layouts, echoed customer and target aliases never become source evidence',async()=>{
 for(const change of [v=>({...v,items:[]}),v=>({...v,customerId:999}),v=>({...v,estimate:[{...v.estimate[0],customerId:999}]}),v=>({...v,estimate:[{...v.estimate[0],key:'nad-foreign'}]})]){
  const f=fixture({alter:(url,_input,value)=>url.pathname.includes('/npla-estimate/')?change(value):value}),snapshot=await f.provider.read(f.claim);
  assert.equal(await f.provider.estimate({claim:f.claim,snapshot}),null);
 }
 const f=fixture({alter:(url,_input,value)=>url.pathname.includes('/adgroups/')?{...value,autobidStrategy:{isAutobidActive:false,autobidTargetId:'grp-foreign'}}:value});assert.equal(await f.provider.read(f.claim),null);
});

test('refresh reports exact current proof and optional reported cost without inventing zero on missing data',async()=>{
 const f=fixture(),proof=await f.provider.refreshTarget({binding:f.binding});assert.deepEqual(proof,{binding:f.binding,observedAtMs:f.now(),spendWon:120,spendObservedAtMs:f.now()});
 const g=fixture({alter:(url,_input,v)=>url.pathname==='/stats'?{data:[]}:v}),missing=await g.provider.refreshTarget({binding:g.binding});assert.equal(missing.spendWon,undefined);assert.equal(missing.observedAtMs,g.now());
 const h=fixture({alter:(url,_input,v)=>url.pathname==='/stats'?new Response(null,{status:403}):v});assert.equal(await h.provider.refreshTarget({binding:h.binding}),null);
});

test('deadlines cover credentials and streaming bodies, with no retries or raw provider errors',async()=>{
 const f=fixture({timeoutMs:5,credentials:async()=>new Promise(()=>{})});assert.equal(await f.provider.read(f.claim),null);assert.equal(f.calls.length,0);
 const g=fixture({timeoutMs:5,alter:()=>new Response(new ReadableStream({start(){}}))});assert.equal(await g.provider.read(g.claim),null);assert.equal(g.calls.length,1);
 const h=fixture({alter:()=>new Response('x'.repeat(131073))});assert.equal(await h.provider.read(h.claim),null);assert.equal(h.calls.length,1);
 const denied=fixture({alter:()=>new Response('PRIVATE',{status:429})});assert.equal(await denied.provider.read(denied.claim),null);assert.equal(denied.calls.length,1);
});

test('actual core object spreads retain private proof and the reviewed request contract reaches one synthetic adapter write',async()=>{
 const f=fixture({omitDevice:true,devicePolicy:'reviewed_request_contract',allowWrite:true});let intent=null,consumed=false,finished;
 const store={claim:async()=>({...f.claim}),markSending:async x=>{intent=x;return true;},finish:async value=>{finished=value;return {recorded:true,status:value.status,reason:value.reason,controlState:'running'};},stop:async()=>({stopped:true,inFlight:false})};
 const core=createAutobidCoreAssembly({enabled:true,store,...f.provider,estimateDeviceBindingPolicy:'reviewed_request_contract',verifyAuthority:async()=>true,now:f.now,adapterFor:async()=>createNaverProductBidAdapter({enabled:true,apiKey:'key',secretKey:'secret',customerId:'202',fetcher:f.fetcher,now:f.now,verifyIntent:async v=>{if(consumed||intent?.attemptId!==v.intentId||intent.proposedBid!==v.desiredBid)return false;consumed=true;return true;}})});
 const result=await core.execute({ruleId:f.claim.ruleId,slotId:f.claim.slotId,ruleVersion:0,expectedSlotMs:start});
 assert.equal(result.status,'applied');assert.equal(finished.reason,'verified_observation');assert.equal(consumed,true);assert.equal(f.calls.filter(x=>x.input.method==='PUT').length,1);assert.equal((await f.provider.read(f.claim)).bid,700);
});
