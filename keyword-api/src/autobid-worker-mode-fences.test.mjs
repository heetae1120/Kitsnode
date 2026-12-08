import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidExecutionWorkerRuntime} from './autobid-execution-worker-runtime.mjs';

const id=n=>`${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const slot=Date.parse('2026-11-30T00:00:00Z'); // Monday, 09:00 KST.
const flush=()=>new Promise(resolve=>setImmediate(resolve));

// Fully accepted claims exercise the dispatch fences, rather than stopping at
// discovery. All provider and SQL responses are synthetic; no service is used.
async function run({changeAt,changedMode='observed',changeVersion=false}={}){
 const binding={ruleId:id(1),connectionId:id(2),ownerId:null,customerId:'123',adAccountId:'456',connectionRevision:1,connectionGeneration:id(3),delegationGeneration:id(4),adminRegistryVersion:1,campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1'};
 const windows=[{day:0,startMinute:540,endMinute:600,pcRank:1,mobileRank:2,maxBid:900}];
 let time=slot-1,timer,changed=false,claim;const calls=[],events=[],finishes=[];
 const change=phase=>{if(changeAt===phase)changed=true;};
 const pool={async query(q){const action=q.values[1],body=JSON.parse(q.values[2]);calls.push(action);let value;
  if(action==='observe'){events.push(body.event);value={ok:true};}
  else if(action==='targets')value={slotMs:slot,items:[binding],nextCursor:null};
  else if(action==='record_target')value={ok:true};
  else if(action==='list_due')value={slotMs:slot,items:[{ruleId:binding.ruleId,ruleVersion:0}],nextCursor:null};
  else if(action==='claim'){claim={...binding,attemptId:id(5),slotId:body.slotId,slotMs:slot,ruleVersion:0,confirmedBid:600,minBid:50,maxBid:1000,maxChange:100,windowMaxBid:900,windows,windowStartsAtMs:slot,windowEndsAtMs:slot+3600000,singleWriterAgreement:true};change('claim');value=claim;}
  else if(action==='verify')value=true;
  else if(action==='mark'){change('mark');value=true;}
  else if(action==='resolve_intent')value=null; // No real credential/transport path.
  else if(action==='finish'){finishes.push(body);value={recorded:true,controlState:'running',status:body.status,reason:body.reason};}
  else throw Error('unexpected_rpc');
  return {rows:[{value}]};
 }};
 const provider={async refreshTarget(){return {binding,observedAtMs:time};},async read(){calls.push('legacy_read');change('read');return {customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',groupCampaignId:'cmp-1',productGroupId:'grp-1',productType:'SHOPPING_PRODUCT_AD',campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid:600,observedAt:time};},async estimate(){calls.push('legacy_estimate');change('estimate');const e=(device,position,bid)=>({ok:true,kind:'product',targetId:'nad-1',device,deviceEchoed:true,execution:'disabled',position,bid,fetchedAt:time});return {pc:e('PC',1,800),mobile:e('MOBILE',2,700)};},verifyEstimateBasis:async()=>true,verifyFinalBidLimit:async()=>true};
 const observedProvider={...provider,read:async()=>{calls.push('observed_read');throw Error('must_not_switch_provider');}};
 const source={async classify(){const mode=changed?changedMode:'legacy';if(mode===null)return null;return {mode,binding,ruleVersion:0,controlVersion:changed&&changeVersion?2:1,profileId:mode==='observed'?id(6):null,profileRevision:mode==='observed'?1:null};},resolveProfileForClaim:async()=>null,readRankObservations:async()=>null,verifyRankObservations:async()=>false};
 const runtime=createAutobidExecutionWorkerRuntime({enabled:true,pool,trustedAdminActorId:id(7),providerFactories:{legacy:()=>provider,observed_keyword_rank_pc_v1:()=>observedProvider},executionMode:'observed_keyword_rank_pc_v1',rankSourceFactory:()=>source,getOperatorCredentials:async()=>{throw Error('unexpected_credentials');},fetcher:async()=>{throw Error('unexpected_transport');},now:()=>time,setTimer:fn=>{timer=fn;return 1;},clearTimer:()=>{timer=null;}});
 runtime.start();time=slot+1;timer();try{for(let i=0;i<200&&!events.some(e=>e.event==='host_tick');i++)await flush();assert.ok(events.some(e=>e.event==='host_tick'));}finally{await runtime.stop();}
 return {calls,finishes};
}

test('accepted legacy claim in mixed mode reaches durable intent without observed fallback',async()=>{
 const f=await run();assert.ok(f.calls.includes('mark'));assert.ok(f.calls.includes('resolve_intent'));assert.equal(f.calls.includes('observed_read'),false);
});

for(const phase of ['claim','read','estimate','mark']){
 test(`classification change during ${phase} cannot switch source or reach adapter`,async()=>{
  const f=await run({changeAt:phase});assert.equal(f.calls.includes('observed_read'),false);assert.equal(f.calls.includes('resolve_intent'),false);assert.equal(f.finishes.length,1);
  if(phase==='mark')assert.equal(f.finishes[0].status,'unconfirmed');else assert.equal(f.calls.includes('mark'),false);
 });
}

for(const mode of [null,'hold'])test(`source ${mode} after accepted claim is held without fallback`,async()=>{
 const f=await run({changeAt:'claim',changedMode:mode});assert.equal(f.calls.includes('legacy_read'),false);assert.equal(f.calls.includes('mark'),false);assert.equal(f.calls.includes('resolve_intent'),false);
});

test('same-mode control revision mutation during estimate is held',async()=>{
 const f=await run({changeAt:'estimate',changedMode:'legacy',changeVersion:true});assert.ok(f.calls.includes('legacy_estimate'));assert.equal(f.calls.includes('mark'),false);assert.equal(f.calls.includes('resolve_intent'),false);
});
