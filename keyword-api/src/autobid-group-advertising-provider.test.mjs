import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import {createNaverGroupAdvertisingProvider} from './autobid-group-advertising-provider.mjs';
function fixture({writeEnabled=true,unknownWrite=false,mutateOther=false}={}){
 const time=Date.now(),actor={id:randomUUID(),sessionId:randomUUID(),expiresAtMs:time+60000},scope={connectionId:randomUUID(),campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'},b={ownerId:actor.id,connectionId:scope.connectionId,customerId:'202',adAccountId:'303',connectionRevision:1,connectionGeneration:randomUUID(),delegationGeneration:randomUUID(),authorityGeneration:randomUUID(),readAllowed:true,writeAllowed:true,automationRunning:false,inFlight:false,cohortControlFingerprint:'c'.repeat(64)};
 let locked=true,role='MASTER',state=null,puts=0,consumed=false;const calls=[];
 const group=()=>({customerId:202,nccAdgroupId:'grp-one',nccCampaignId:'cmp-one',adgroupType:'SHOPPING',userLock:locked,status:locked?'PAUSED':'ELIGIBLE',bidAmt:mutateOther&&puts?900:300,useDailyBudget:true,dailyBudget:5000,pcNetworkBidWeight:100,mobileNetworkBidWeight:100});
 const journal={reserve:async input=>{if(state)return {ok:true,state,replayed:true};state='reserved';return {ok:true,state,replayed:false};},consume:async()=>{if(consumed)return {ok:false};consumed=true;state='sending';return {ok:true,consumed:true};},finish:async input=>{state=input.outcome;return {ok:true};}};
 const deps={enabled:true,writeEnabled,resolveBinding:async()=>({...b}),getOperatorCredentials:async()=>({apiKey:'synthetic',secretKey:'secret',principalCustomerId:'101'}),journal,now:()=>time,fetcher:async(url,input)=>{
  calls.push({path:url.pathname,method:input.method,search:url.search,body:input.body?JSON.parse(input.body):null});assert.equal(input.headers['X-Signature'],createHmac('sha256','secret').update(`${input.headers['X-Timestamp']}.${input.method}.${url.pathname}`).digest('base64'));
  if(url.pathname==='/ad-accounts')return Response.json({content:[{adAccountNo:303,roleName:role,adAccount:{masterCustomerId:202}}],last:true});
  if(url.pathname==='/ncc/campaigns/cmp-one'){assert.equal(input.method,'GET');return Response.json({customerId:202,nccCampaignId:'cmp-one',campaignTp:'SHOPPING',userLock:false,status:'CAMPAIGN_PERIOD_END'});}
  if(url.pathname==='/ncc/ads/nad-one'){assert.equal(input.method,'GET');return Response.json({customerId:202,nccAdId:'nad-one',nccAdgroupId:'grp-one',type:'SHOPPING_PRODUCT_AD',userLock:false,status:'ELIGIBLE'});}
  assert.equal(url.pathname,'/ncc/adgroups/grp-one');if(input.method==='PUT'){puts++;assert.equal(state,'sending');assert.equal(url.search,'?fields=userLock');assert.deepEqual(JSON.parse(input.body),{nccAdgroupId:'grp-one',nccCampaignId:'cmp-one',userLock:false});locked=false;if(unknownWrite)throw Error('synthetic response lost');}return Response.json(group());
 }};
 const provider=createNaverGroupAdvertisingProvider(deps);return {provider,deps,actor,scope,b,journal,calls,get puts(){return puts;},get state(){return state;},setRole:r=>role=r,change:async()=>{const before=await provider.read({actor,...scope});assert.equal(before.ok,true);return provider.change({actor,...scope,operationId:randomUUID(),expectedEnabled:before.groupEnabled,expectedFingerprint:before.fingerprint,enabled:true});}};
}
test('group switch sends only userLock, preserves other settings and does not unlock ended parent campaign',async()=>{
 const f=fixture(),result=await f.change();assert.equal(result.ok,true);assert.equal(result.groupEnabled,true);assert.equal(result.campaignStatus,'CAMPAIGN_PERIOD_END');assert.equal(result.servingEligible,false);assert.equal(f.puts,1);assert.equal(f.state,'applied');assert.equal(f.calls.filter(x=>x.method==='PUT').length,1);
});
test('write switch, read-only remote role and running/in-flight own automation block all PUTs',async()=>{
 const off=fixture({writeEnabled:false});assert.equal((await off.change()).reason,'writes_disabled');assert.equal(off.puts,0);
 const read=fixture();read.setRole('READ_ONLY');assert.equal((await read.change()).ok,false);assert.equal(read.puts,0);
 for(const field of ['automationRunning','inFlight']){const f=fixture();f.b[field]=true;assert.equal((await f.change()).reason,'automation_stop_required');assert.equal(f.puts,0);}
});
test('ambiguous write or unrelated group setting change stays unknown with no automatic replay',async()=>{
 for(const options of [{unknownWrite:true},{mutateOther:true}]){const f=fixture(options),result=await f.change();assert.equal(result.status,'unconfirmed');assert.equal(f.state,'unknown');assert.equal(f.puts,1);const before=await f.provider.read({actor:f.actor,...f.scope});const again=await f.provider.change({actor:f.actor,...f.scope,operationId:randomUUID(),expectedEnabled:before.groupEnabled,expectedFingerprint:before.fingerprint,enabled:false});assert.equal(again.status,'recorded');assert.equal(f.puts,1);}
});
test('stale review and state change before consume cannot modify advertisements',async()=>{
 const f=fixture(),before=await f.provider.read({actor:f.actor,...f.scope});assert.equal((await f.provider.change({actor:f.actor,...f.scope,operationId:randomUUID(),expectedEnabled:false,expectedFingerprint:'a'.repeat(64),enabled:true})).reason,'version_conflict');assert.equal(f.puts,0);
 const g=fixture(),initial=await g.provider.read({actor:g.actor,...g.scope}),reserve=g.journal.reserve;g.journal.reserve=async x=>{const result=await reserve(x);g.b.automationRunning=true;return result;};const result=await g.provider.change({actor:g.actor,...g.scope,operationId:randomUUID(),expectedEnabled:initial.groupEnabled,expectedFingerprint:initial.fingerprint,enabled:true});assert.equal(result.ok,false);assert.equal(g.puts,0);assert.equal(g.state,'blocked');
});
test('manual stop control changes invalidate group review even while automation stays stopped',async()=>{
 const f=fixture(),read=await f.provider.read({actor:f.actor,...f.scope});f.b.cohortControlFingerprint='d'.repeat(64);
 const result=await f.provider.change({actor:f.actor,...f.scope,operationId:randomUUID(),expectedEnabled:read.groupEnabled,expectedFingerprint:read.fingerprint,enabled:true});assert.equal(result.reason,'version_conflict');assert.equal(f.puts,0);
 const g=fixture(),before=await g.provider.read({actor:g.actor,...g.scope}),consume=g.journal.consume;
 g.journal.consume=async x=>{const value=await consume(x);g.b.cohortControlFingerprint='e'.repeat(64);return value;};
 const changed=await g.provider.change({actor:g.actor,...g.scope,operationId:randomUUID(),expectedEnabled:before.groupEnabled,expectedFingerprint:before.fingerprint,enabled:true});assert.equal(changed.reason,'write_result_unknown');assert.equal(g.state,'unknown');assert.equal(g.puts,0);
});
