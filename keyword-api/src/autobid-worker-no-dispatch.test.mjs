import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidExecutionWorkerRuntime} from './autobid-execution-worker-runtime.mjs';

const id=n=>`${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const slot=Date.parse('2026-11-30T00:00:00Z'); // Monday, 09:00 KST.
const flush=()=>new Promise(resolve=>setImmediate(resolve));

// Fully accepted claims exercise the dispatch fences, rather than stopping at
// discovery. All provider and SQL responses are synthetic; no service is used.
async function run({changeAt,changedMode='observed',changeVersion=false,consumeDelay=0,putFailure=false,putHttpFailure=false,attest=true,readFailure=false,diagnosticFailure=false}={}){
 const binding={ruleId:id(1),connectionId:id(2),ownerId:null,customerId:'123',adAccountId:'456',connectionRevision:1,connectionGeneration:id(3),delegationGeneration:id(4),adminRegistryVersion:1,campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1'};
 const windows=[{day:0,startMinute:540,endMinute:600,pcRank:1,mobileRank:2,maxBid:900}];
 let time=slot-1,timer,changed=false,claim;const calls=[],events=[],finishes=[];
 const change=phase=>{if(changeAt===phase)changed=true;};
 const pool={async query(q){const action=q.values[1],body=JSON.parse(q.values[2]);calls.push(action);let value;
  if(action==='observe'){events.push(body.event);if(diagnosticFailure&&body.event.reason==='bid_write_unconfirmed')throw Error('PRIVATE_TELEMETRY_FAILURE');value={ok:true};}
  else if(action==='targets')value={slotMs:slot,items:[binding],nextCursor:null};
  else if(action==='record_target')value={ok:true};
  else if(action==='list_due')value={slotMs:slot,items:[{ruleId:binding.ruleId,ruleVersion:0}],nextCursor:null};
  else if(action==='claim'){claim={...binding,attemptId:id(5),slotId:body.slotId,slotMs:slot,ruleVersion:0,confirmedBid:600,minBid:50,maxBid:1000,maxChange:100,windowMaxBid:900,windows,windowStartsAtMs:slot,windowEndsAtMs:slot+3600000,singleWriterAgreement:true};change('claim');value=claim;}
  else if(action==='verify')value=true;
  else if(action==='mark'){change('mark');value=true;}
  else if(action==='resolve_intent')value={...binding,dispatchDeadlineMs:slot+60000};
  else if(action==='consume'){time+=consumeDelay;value=true;}
  else if(action==='attest_no_dispatch')value=attest;
  else if(action==='finish'){finishes.push(body);value={recorded:true,controlState:'running',status:body.status,reason:body.reason};}
  else throw Error('unexpected_rpc');
  return {rows:[{value}]};
 }};
 const provider={async refreshTarget(){return {binding,observedAtMs:time};},async read(){calls.push('legacy_read');change('read');return {customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',groupCampaignId:'cmp-1',productGroupId:'grp-1',productType:'SHOPPING_PRODUCT_AD',campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid:600,observedAt:time};},async estimate(){calls.push('legacy_estimate');change('estimate');const e=(device,position,bid)=>({ok:true,kind:'product',targetId:'nad-1',device,deviceEchoed:true,execution:'disabled',position,bid,fetchedAt:time});return {pc:e('PC',1,800),mobile:e('MOBILE',2,700)};},verifyEstimateBasis:async()=>true,verifyFinalBidLimit:async()=>true};
 const observedProvider={...provider,read:async()=>{calls.push('observed_read');throw Error('must_not_switch_provider');}};
 const source={async classify(){const mode=changed?changedMode:'legacy';if(mode===null)return null;return {mode,binding,ruleVersion:0,controlVersion:changed&&changeVersion?2:1,profileId:mode==='observed'?id(6):null,profileRevision:mode==='observed'?1:null};},resolveProfileForClaim:async()=>null,readRankObservations:async()=>null,verifyRankObservations:async()=>false};
 const runtime=createAutobidExecutionWorkerRuntime({enabled:true,pool,trustedAdminActorId:id(7),providerFactories:{legacy:()=>provider,observed_keyword_rank_pc_v1:()=>observedProvider},executionMode:'observed_keyword_rank_pc_v1',rankSourceFactory:()=>source,getOperatorCredentials:async()=>({apiKey:'fixture',secretKey:'fixture',principalCustomerId:'123'}),fetcher:async(url,options)=>{
 if(url.pathname==='/ad-accounts')return Response.json({content:[{adAccountNo:'456',roleName:'OWNER',adAccount:{masterCustomerId:'123'}}],last:true});
 if(options.method==='PUT'){calls.push('put');if(putFailure)throw Error('PRIVATE_API_SECRET_AND_RESPONSE');if(putHttpFailure)return new Response('PRIVATE_RESPONSE_BODY',{status:429,headers:{'PRIVATE_HEADER':'PRIVATE_KEY'}});return Response.json({customerId:'123',nccAdId:'nad-1',nccAdgroupId:'grp-1',type:'SHOPPING_PRODUCT_AD',adAttr:{bidAmt:700,useGroupBidAmt:false}});}
 if(readFailure)return new Response(null,{status:503});
 return Response.json({customerId:'123',nccAdId:'nad-1',nccAdgroupId:'grp-1',type:'SHOPPING_PRODUCT_AD',adAttr:{bidAmt:calls.includes('put')?700:600,useGroupBidAmt:false}});
},now:()=>time,setTimer:fn=>{timer=fn;return 1;},clearTimer:()=>{timer=null;}});
 runtime.start();time=slot+1;timer();try{for(let i=0;i<200&&!events.some(e=>e.event==='host_tick');i++)await flush();assert.ok(events.some(e=>e.event==='host_tick'));}finally{await runtime.stop();}
 return {calls,finishes,events};
}


test('delayed consume ack records no-dispatch rather than poisoning rule as uncertain',async()=>{
 const f=await run({consumeDelay:1501});assert.equal(f.calls.includes('put'),false);assert.ok(f.calls.includes('attest_no_dispatch'));assert.equal(f.finishes[0].status,'blocked');assert.equal(f.finishes[0].reason,'write_not_dispatched');
});
test('failed durable no-dispatch receipt retains uncertainty',async()=>{
 const f=await run({consumeDelay:1501,attest:false});assert.equal(f.calls.includes('put'),false);assert.equal(f.finishes[0].status,'unconfirmed');
});
test('PUT transport invocation remains uncertain on throw, with no negative receipt',async()=>{
 const f=await run({putFailure:true});assert.equal(f.calls.filter(x=>x==='put').length,1);assert.equal(f.calls.includes('attest_no_dispatch'),false);assert.equal(f.finishes[0].status,'unconfirmed');
});
test('pre-dispatch GET failure is durably distinguished from any transmitted PUT',async()=>{
 const f=await run({readFailure:true});assert.equal(f.calls.includes('put'),false);assert.ok(f.calls.includes('attest_no_dispatch'));assert.equal(f.finishes[0].status,'blocked');assert.equal(f.finishes[0].reason,'write_not_dispatched');
});

test('actual PUT failures retain only bounded HTTP/transport diagnostics; local expiry stays separate',async()=>{
 for(const options of [{putFailure:true},{putHttpFailure:true}]){
  const f=await run(options),diagnostics=f.events.filter(x=>x.reason==='bid_write_unconfirmed');assert.equal(diagnostics.length,1);
  assert.deepEqual(diagnostics[0],{event:'host_attention',reason:'bid_write_unconfirmed',attemptId:id(5),phase:'put',resultReason:'write_result_unknown',httpStatus:options.putHttpFailure?429:null,transportClass:options.putHttpFailure?'http_response':'transport_error'});
  assert.equal(JSON.stringify(diagnostics).includes('PRIVATE'),false);assert.equal(f.finishes[0].status,'unconfirmed');
 }
 const local=await run({consumeDelay:1501});assert.equal(local.events.some(x=>x.reason==='bid_write_unconfirmed'),false);assert.equal(local.finishes[0].reason,'write_not_dispatched');
});
test('telemetry failure neither retries nor alters actual PUT uncertainty',async()=>{
 const f=await run({putHttpFailure:true,diagnosticFailure:true});assert.equal(f.calls.filter(x=>x==='put').length,1);assert.equal(f.finishes[0].status,'unconfirmed');
});

test('a verified adapter PUT emits no failure diagnostic',async()=>{
 const f=await run();assert.equal(f.calls.filter(x=>x==='put').length,1);assert.equal(f.events.some(x=>x.reason==='bid_write_unconfirmed'),false);
});
