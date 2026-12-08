import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import {createNaverCampaignAdvertisingProvider} from './autobid-campaign-advertising-provider.mjs';
import {createAutobidCampaignAdvertisingHttp} from './autobid-campaign-advertising-http.mjs';
export function campaignFixture({unknownWrite=false,mutateBudget=false,mutateGroup=false}={}){
 const time=Date.now(),actor={id:randomUUID(),sessionId:randomUUID(),expiresAtMs:time+60000},scope={connectionId:randomUUID(),campaignId:'cmp-one'},binding={ownerId:actor.id,connectionId:scope.connectionId,customerId:'202',adAccountId:'303',connectionRevision:1,connectionGeneration:randomUUID(),delegationGeneration:randomUUID(),authorityGeneration:randomUUID(),readAllowed:true,writeAllowed:true,automationRunning:false,inFlight:false};
 let locked=true,puts=0,state=null,role='MASTER';const calls=[];
 const campaign=()=>({customerId:202,nccCampaignId:'cmp-one',campaignTp:'SHOPPING',name:'Campaign',userLock:locked,status:locked?'PAUSED':'ELIGIBLE',useDailyBudget:true,dailyBudget:mutateBudget&&puts?20000:10000,usePeriod:true,periodStartDt:'2026-12-04',periodEndDt:'2026-12-31'});
 const groups=()=>Array.from({length:7},(_,i)=>({customerId:202,nccCampaignId:'cmp-one',nccAdgroupId:'grp-'+i,adgroupType:'SHOPPING',name:'Group '+i,userLock:mutateGroup&&puts?false:i!==0,status:locked?'CAMPAIGN_PAUSED':'ELIGIBLE',bidAmt:300,dailyBudget:0}));
 const journal={reserve:async()=>{if(state)return {ok:true,state,replayed:true};state='reserved';return {ok:true,state,replayed:false};},consume:async()=>{if(state!=='reserved')return {ok:false};state='sending';return {ok:true,consumed:true};},finish:async x=>{state=x.outcome;return {ok:true};}};
 const deps={enabled:true,writeEnabled:true,journal,resolveBinding:async()=>({...binding}),getOperatorCredentials:async()=>({apiKey:'synthetic',secretKey:'secret',principalCustomerId:'101'}),now:()=>time,fetcher:async(url,input)=>{
  calls.push({path:url.pathname,search:url.search,method:input.method});assert.equal(input.headers['X-Signature'],createHmac('sha256','secret').update(`${input.headers['X-Timestamp']}.${input.method}.${url.pathname}`).digest('base64'));
  if(url.pathname==='/ad-accounts')return Response.json({content:[{adAccountNo:303,roleName:role,adAccount:{masterCustomerId:202}}],last:true});
  if(url.pathname==='/ncc/adgroups'){assert.equal(input.method,'GET');assert.equal(url.searchParams.get('nccCampaignId'),'cmp-one');return Response.json(groups());}
  assert.equal(url.pathname,'/ncc/campaigns/cmp-one');if(input.method==='PUT'){assert.equal(state,'sending');assert.equal(url.search,'?fields=userLock');assert.deepEqual(JSON.parse(input.body),{nccCampaignId:'cmp-one',userLock:false});puts++;locked=false;if(unknownWrite)throw Error('response_lost');}return Response.json(campaign());
 }};
 const provider=createNaverCampaignAdvertisingProvider(deps),read=()=>provider.read({actor,...scope});
 return {provider,deps,actor,scope,binding,calls,journal,read,setRole:x=>role=x,get puts(){return puts;},get state(){return state;},change:async()=>{const before=await read();assert.equal(before.ok,true);return provider.change({actor,...scope,operationId:randomUUID(),expectedEnabled:before.campaignEnabled,expectedFingerprint:before.fingerprint,enabled:true});}};
}
test('campaign-only userLock mask preserves budget, period and all seven group switches despite derived status changes',async()=>{
 const f=campaignFixture(),before=await f.read(),after=await f.change();assert.equal(after.ok,true);assert.equal(after.campaignEnabled,true);assert.equal(after.groupCount,7);assert.equal(after.enabledGroupCount,1);assert.deepEqual(after.enabledGroups,[{groupId:'grp-0',name:'Group 0'}]);assert.equal(after.groupsFingerprint,before.groupsFingerprint);assert.equal(f.puts,1);assert.equal(f.state,'applied');
});
test('campaign write rejects running/inflight automation, read-only roles and stale reviews without PUT',async()=>{
 for(const field of ['automationRunning','inFlight']){const f=campaignFixture();f.binding[field]=true;assert.equal((await f.change()).reason,'automation_stop_required');assert.equal(f.puts,0);}
 const f=campaignFixture();f.setRole('READ_ONLY');assert.equal((await f.read()).writeEnabled,false);assert.equal((await f.change()).ok,false);assert.equal(f.puts,0);
 const g=campaignFixture();assert.equal((await g.provider.change({actor:g.actor,...g.scope,operationId:randomUUID(),expectedEnabled:false,expectedFingerprint:'a'.repeat(64),enabled:true})).reason,'version_conflict');assert.equal(g.puts,0);
});
test('ambiguous send or changed unrelated campaign/group setting remains unknown and never retries',async()=>{
 for(const options of [{unknownWrite:true},{mutateBudget:true},{mutateGroup:true}]){const f=campaignFixture(options);assert.equal((await f.change()).status,'unconfirmed');assert.equal(f.state,'unknown');assert.equal(f.puts,1);const before=await f.read();const replay=await f.provider.change({actor:f.actor,...f.scope,operationId:randomUUID(),expectedEnabled:before.campaignEnabled,expectedFingerprint:before.fingerprint,enabled:false});assert.equal(replay.status,'recorded');assert.equal(f.puts,1);}
});
test('revocation during account map stops before campaign/group reads; foreign hierarchy and abort fail closed',async()=>{
 const f=campaignFixture(),fetcher=f.deps.fetcher;f.deps.fetcher=async(...args)=>{const r=await fetcher(...args);if(args[0].pathname==='/ad-accounts')f.binding.connectionRevision++;return r;};const p=createNaverCampaignAdvertisingProvider(f.deps);assert.equal((await p.read({actor:f.actor,...f.scope})).reason,'authorization_changed');assert.equal(f.calls.length,1);
 const g=campaignFixture(),fetch=g.deps.fetcher;g.deps.fetcher=(url,opts)=>url.pathname==='/ncc/adgroups'?Promise.resolve(Response.json([{customerId:999,nccAdgroupId:'grp-foreign'}])):fetch(url,opts);assert.equal((await createNaverCampaignAdvertisingProvider(g.deps).read({actor:g.actor,...g.scope})).ok,false);assert.equal(g.puts,0);
 const c=new AbortController();c.abort();assert.equal((await f.provider.read({actor:f.actor,...f.scope},{signal:c.signal})).ok,false);
});
test('HTTP exact route and authenticated scope sanitizes provider read and update contracts',async()=>{
 const f=campaignFixture(),origin='https://admin.example.invalid';const handler=createAutobidCampaignAdvertisingHttp({enabled:true,origin,verifySession:async()=>f.actor,verifyOperator:async()=>true,allowRequest:async()=>true,provider:f.provider,now:f.deps.now});
 const send=(body,{path='/api/autobid-campaign-advertising',auth=true}={})=>handler(new Request(origin+path,{method:'POST',headers:{origin,'content-type':'application/json',...(auth?{authorization:'Bearer synthetic'}:{})},body:JSON.stringify(body)}));
 assert.equal((await send({action:'read',...f.scope},{auth:false})).status,401);assert.equal((await send({action:'read',...f.scope},{path:'/api/autobid-campaign-advertising?x=1'})).status,404);assert.equal((await send({action:'read',...f.scope,actor:f.actor})).status,400);
 const read=await send({action:'read',...f.scope});assert.equal(read.status,200);const before=await read.json();assert.equal(Object.keys(before).length,15);const changed=await send({action:'update',...f.scope,operationId:randomUUID(),expectedEnabled:before.campaignEnabled,expectedFingerprint:before.fingerprint,enabled:true});assert.equal(changed.status,200);assert.equal((await changed.json()).groupsFingerprint,before.groupsFingerprint);assert.equal(f.puts,1);
});
