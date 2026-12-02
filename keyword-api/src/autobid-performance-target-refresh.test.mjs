import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidPerformanceTargetPreparer} from './autobid-performance-target-refresh.mjs';
const id='11111111-1111-4111-8111-111111111111',sid='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333',generation='44444444-4444-4444-8444-444444444444';
const actor={id,sessionId:sid,expiresAtMs:100000},target={ownerId:id,connectionId,productId:'nad-one',campaignId:'cmp-one',groupId:'grp-one',customerId:'202',adAccountId:'303',connectionRevision:1,delegationGeneration:generation,authorityGeneration:generation};
const binding={ownerId:id,connectionId,customerId:'202',connectionRevision:1,delegationGeneration:generation,authorityGeneration:generation,readAllowed:true};
function fixture(){
 const state={fresh:false,revoked:false,changed:false,requests:[],writes:0};
 const deps={now:()=>1000,resolveTarget:async()=>state.fresh&&!state.revoked?{...target}:null,resolveStaleTarget:async()=>state.revoked?null:{...target},
  authorize:async()=>state.revoked?null:{...binding,...(state.changed?{connectionRevision:2}:{})},resolveConnection:async()=>state.revoked?null:{...binding,adAccountId:'303'},
  recordCatalogTargets:async value=>{assert.equal(value.actor.id,id);assert.deepEqual(value.productIds,['nad-one']);state.writes++;state.fresh=true;return true;},
  verifySession:async()=>state.revoked?null:{...actor},getOperatorCredentials:async()=>({apiKey:'test-key',secretKey:'test-secret',principalCustomerId:'101'}),
  fetcher:async(url,options)=>{assert.equal(options.method,'GET');state.requests.push(url.pathname);
   if(url.pathname==='/ad-accounts')return Response.json({content:[{adAccountNo:303,roleName:'READ_ONLY',adAccount:{masterCustomerId:202}}],last:true});
   if(url.pathname==='/ncc/campaigns')return Response.json([{nccCampaignId:'cmp-one',customerId:202,campaignTp:'SHOPPING'}]);
   if(url.pathname==='/ncc/adgroups')return Response.json([{nccAdgroupId:'grp-one',nccCampaignId:'cmp-one',customerId:202,adgroupType:'SHOPPING',bidAmt:100}]);
   if(url.pathname==='/ncc/ads')return Response.json([{nccAdId:'nad-one',nccAdgroupId:'grp-one',customerId:202,type:'SHOPPING_PRODUCT_AD',adAttr:{bidAmt:100,useGroupBidAmt:false}}]);
   throw Error('unexpected request');}};
 return {state,deps,input:{actor,token:'synthetic',connectionId,productId:'nad-one'}};
}
test('fresh proof performs no provider read while expiry refreshes through the current read-only catalog',async()=>{
 const {state,deps,input}=fixture(),prepare=createAutobidPerformanceTargetPreparer(deps);state.fresh=true;assert.equal(await prepare(input),true);assert.equal(state.requests.length,0);
 state.fresh=false;assert.equal(await prepare(input),true);assert.equal(state.writes,1);assert.deepEqual(state.requests.filter(path=>path.startsWith('/ncc')),['/ncc/campaigns','/ncc/adgroups','/ncc/ads']);
 const calls=state.requests.length;assert.equal(await prepare(input),true);assert.equal(state.requests.length,calls);
});
test('revoked connections, rebound authority and cancelled requests cannot use stale hierarchy as permission',async()=>{
 for(const mode of ['revoked','changed','cancelled']){const {state,deps,input}=fixture();state.revoked=mode==='revoked';state.changed=mode==='changed';const controller=new AbortController();if(mode==='cancelled')controller.abort();assert.equal(await createAutobidPerformanceTargetPreparer(deps)({...input,signal:controller.signal}),false);assert.equal(state.requests.length,0);assert.equal(state.writes,0);}
});
test('provider revocation and missing product never authorize a report after refresh',async()=>{
 for(const mode of ['revoked','absent']){const {state,deps,input}=fixture(),fetcher=deps.fetcher;deps.fetcher=async(url,options)=>{const response=await fetcher(url,options);if(url.pathname==='/ncc/ads'){if(mode==='revoked')state.revoked=true;else return Response.json([]);}return response;};assert.equal(await createAutobidPerformanceTargetPreparer(deps)(input),false);}
});
