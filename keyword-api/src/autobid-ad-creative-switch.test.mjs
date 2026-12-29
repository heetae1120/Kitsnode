import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createNaverGroupAdvertisingProvider} from './autobid-group-advertising-provider.mjs';
function fixture({lost=false,mutateBid=false,running=false,inFlight=false,writeEnabled=true,role='MASTER'}={}){
 const now=Date.now(),actor={id:randomUUID(),sessionId:randomUUID(),expiresAtMs:now+60000},scope={connectionId:randomUUID(),campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};
 const binding={ownerId:actor.id,connectionId:scope.connectionId,customerId:'202',adAccountId:'303',connectionRevision:1,connectionGeneration:randomUUID(),delegationGeneration:randomUUID(),authorityGeneration:randomUUID(),readAllowed:true,writeAllowed:true,automationRunning:running,inFlight,cohortControlFingerprint:'c'.repeat(64)};
 const campaign={customerId:202,nccCampaignId:'cmp-one',campaignTp:'SHOPPING',userLock:true,status:'PAUSED'};
 const group={customerId:202,nccAdgroupId:'grp-one',nccCampaignId:'cmp-one',adgroupType:'SHOPPING',userLock:true,status:'PAUSED',bidAmt:300};
 const ad={customerId:202,nccAdId:'nad-one',nccAdgroupId:'grp-one',type:'SHOPPING_PRODUCT_AD',userLock:true,status:'PAUSED',adAttr:{bidAmt:500,useGroupBidAmt:false}};
 const before=structuredClone({campaign,group,ad}),calls=[],entries=new Map();
 const journal={reserve:async x=>{if(entries.has(x.operationId))return {ok:true,state:entries.get(x.operationId),replayed:true};if([...entries.values()].includes('unknown'))return {ok:false,reason:'group_unresolved'};entries.set(x.operationId,'reserved');return {ok:true,state:'reserved',replayed:false};},consume:async x=>{entries.set(x.operationId,'sending');return {ok:true,consumed:true};},finish:async x=>{entries.set(x.operationId,x.outcome);return {ok:true};}};
 const provider=createNaverGroupAdvertisingProvider({enabled:true,writeEnabled,now:()=>now,resolveBinding:async()=>binding,getOperatorCredentials:async()=>({apiKey:'synthetic',secretKey:'synthetic',principalCustomerId:'101'}),journal,fetcher:async(url,input)=>{
  calls.push({path:url.pathname,method:input.method,body:input.body&&JSON.parse(input.body)});
  if(url.pathname==='/ad-accounts')return Response.json({content:[{adAccountNo:303,roleName:role,adAccount:{masterCustomerId:202}}],last:true});
  if(url.pathname==='/ncc/campaigns/cmp-one'){assert.equal(input.method,'GET');return Response.json(campaign);}
  if(url.pathname==='/ncc/adgroups/grp-one'){assert.equal(input.method,'GET');return Response.json(group);}
  assert.equal(url.pathname,'/ncc/ads/nad-one');if(input.method==='PUT'){assert.equal(url.search,'?fields=userLock');const body=JSON.parse(input.body);assert.deepEqual(Object.keys(body).sort(),['nccAdId','nccAdgroupId','type','userLock'].sort());ad.userLock=body.userLock;ad.status=ad.userLock?'PAUSED':'ELIGIBLE';if(mutateBid)ad.adAttr.bidAmt=900;if(lost)throw Error('synthetic lost response');}return Response.json(ad);
 }});
 const change=async enabled=>{const read=await provider.read({actor,...scope});assert.equal(read.ok,true);return provider.change({actor,...scope,target:'ad',operationId:randomUUID(),enabled,expectedEnabled:read.adEnabled,expectedFingerprint:read.fingerprint});};
 return {change,calls,entries,binding,before,campaign,group,ad};
}
test('creative ON and OFF change only the selected ad userLock and preserve campaign, group and bidding',async()=>{
 const f=fixture();for(const enabled of [true,false]){const result=await f.change(enabled);assert.equal(result.ok,true);assert.equal(result.adEnabled,enabled);assert.equal(result.groupEnabled,false);assert.equal(result.campaignEnabled,false);assert.equal(result.servingEligible,false);assert.deepEqual(f.campaign,f.before.campaign);assert.deepEqual(f.group,f.before.group);assert.deepEqual(f.ad.adAttr,f.before.ad.adAttr);}assert.equal(f.calls.filter(c=>c.method==='PUT').length,2);
});
test('creative switches keep running, in-flight, read-only and writes-disabled guards',async()=>{
 for(const options of [{running:true},{inFlight:true},{writeEnabled:false},{role:'READ_ONLY'}]){const f=fixture(options);assert.equal((await f.change(true)).ok,false);assert.equal(f.calls.some(c=>c.method==='PUT'),false);}
});
test('lost creative acknowledgement and unrelated bid change remain unresolved without retry',async()=>{
 for(const options of [{lost:true},{mutateBid:true}]){const f=fixture(options);assert.equal((await f.change(true)).status,'unconfirmed');assert.equal([...f.entries.values()][0],'unknown');assert.equal((await f.change(false)).ok,false);assert.equal(f.calls.filter(c=>c.method==='PUT').length,1);}
});
