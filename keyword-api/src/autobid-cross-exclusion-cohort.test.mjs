import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidCrossExclusionCohortResolver} from './autobid-cross-exclusion-cohort.mjs';
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const binding={ownerId:null,connectionId:uuid(1),customerId:'111',adAccountId:'1111',connectionRevision:1,connectionGeneration:uuid(2),delegationGeneration:uuid(3),authorityGeneration:uuid(4),readAllowed:true,writeAllowed:true,automationRunning:false};
const input={actor:{id:uuid(5),sessionId:uuid(6),expiresAtMs:1000000},connectionId:uuid(1),campaignId:'cmp-one',groups:[{groupId:'grp-one',productId:'nad-one'},{groupId:'grp-two',productId:'nad-two'}],binding};
function fixture(options={}){
 let reads=0;const calls=[];
 const fetcher=async(url,request)=>{
  const path=new URL(url).pathname;calls.push({path,method:request.method});assert.equal(request.method,'GET');
  if(path==='/ad-accounts')return Response.json({content:[{adAccountNo:'1111',roleName:'MASTER',adAccount:{masterCustomerId:'111'}}],last:true});
  if(path==='/ncc/campaigns/cmp-one')return Response.json({nccCampaignId:'cmp-one',customerId:'111',campaignTp:'SHOPPING'});
  if(path.startsWith('/ncc/adgroups/'))return Response.json({nccAdgroupId:path.split('/').at(-1),nccCampaignId:options.wrongCampaign?'cmp-other':'cmp-one',customerId:'111',adgroupType:'SHOPPING'});
  const adId=path.split('/').at(-1),groupId=adId==='nad-one'?'grp-one':'grp-two',product=options.differentProduct&&adId==='nad-two'?'123456789':'91403238429',mall=options.differentMall&&adId==='nad-two'?'9999999':'13858727051';
  return Response.json({nccAdId:adId,nccAdgroupId:groupId,customerId:options.wrongCustomer?'222':'111',type:'SHOPPING_PRODUCT_AD',referenceKey:options.mismatchedReference?'999':product,referenceData:options.missingReference?{}:{id:product,mallProductId:mall,adCustomerId:'111'},productTitle:'same title is never authority'});
 };
 const resolve=createAutobidCrossExclusionCohortResolver({enabled:true,getOperatorCredentials:async()=>({apiKey:'fixture-key',secretKey:'fixture-secret',principalCustomerId:'999'}),fetcher,resolveBinding:async()=>({...binding,connectionRevision:options.revoke&&++reads>3?2:1}),now:()=>100000});
 return {resolve,calls};
}
test('cohort resolver is default OFF and all actual calls are GET-only',async()=>{
 assert.equal((await createAutobidCrossExclusionCohortResolver()(input)).ok,false);
 const f=fixture(),r=await f.resolve(input);assert.equal(r.ok,true);assert.equal(r.shoppingProductId,'91403238429');assert.equal(r.mallProductId,'13858727051');assert.equal(r.ads.length,2);assert.equal(r.ads.every(a=>a.deviceScopeVerified===false),true);assert.equal(r.sourceContract,'naver_shopping_reference_key_id_v1');assert.equal(r.verifiedUntilMs,400000);assert.equal(JSON.stringify(r).includes('fixture-secret'),false);assert.equal(f.calls.every(c=>c.method==='GET'),true);
});
test('same title does not permit different shopping products or mall products',async()=>{
 assert.equal((await fixture({differentProduct:true}).resolve(input)).reason,'cohort_unverified');assert.equal((await fixture({differentMall:true}).resolve(input)).reason,'cohort_unverified');
});
test('reference keys must be present and exactly agree with real response IDs',async()=>{
 assert.equal((await fixture({missingReference:true}).resolve(input)).ok,false);assert.equal((await fixture({mismatchedReference:true}).resolve(input)).ok,false);
});
test('exact provider hierarchy, customer and lifecycle binding are revalidated',async()=>{
 for(const options of [{wrongCampaign:true},{wrongCustomer:true},{revoke:true}])assert.equal((await fixture(options).resolve(input)).ok,false);
});
test('invalid or duplicate group inputs cannot invoke provider',async()=>{
 const f=fixture();assert.equal((await f.resolve({...input,groups:[input.groups[0],input.groups[0]]})).ok,false);assert.equal((await f.resolve({...input,binding:{...binding,automationRunning:true}})).ok,false);assert.equal(f.calls.length,0);
});
