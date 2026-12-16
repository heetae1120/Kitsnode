import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidRulePreparationReader} from './autobid-rule-preparation-reader.mjs';
const context={ownerId:'11111111-1111-4111-8111-111111111111',customerId:'1234',adAccountId:'2345',connectionId:'22222222-2222-4222-8222-222222222222',connectionRevision:1,connectionGeneration:'33333333-3333-4333-8333-333333333333',delegationGeneration:'44444444-4444-4444-8444-444444444444',registryVersion:1,campaignId:'cmp-test',groupId:'grp-test',productId:'nad-test',draftGeneration:'44444444-4444-4444-8444-444444444444',draftRevision:1};
const credentials=async()=>({apiKey:'SYNTHETIC-KEY',secretKey:'SYNTHETIC-SECRET',principalCustomerId:'3456'});
function fixture({mutate=(path,body)=>body,getOperatorCredentials=credentials,...rest}={}){const calls=[];const read=createAutobidRulePreparationReader({enabled:true,getOperatorCredentials,now:()=>1000,fetcher:async(url,options)=>{calls.push({url:String(url),options});assert.equal(options.method,'GET');const path=new URL(url).pathname;return Response.json(mutate(path,path==='/ad-accounts'?{content:[{adAccountNo:'2345',roleName:'MASTER',adAccount:{masterCustomerId:'1234'}}],last:true}:path.startsWith('/ncc/adgroups')?{customerId:'1234',nccAdgroupId:'grp-test',nccCampaignId:'cmp-test'}:{customerId:'1234',nccAdId:'nad-test',nccAdgroupId:'grp-test',type:'SHOPPING_PRODUCT_AD',adAttr:{useGroupBidAmt:false,bidAmt:300}}));},...rest});return {read,calls};}
test('read-only preparation observes a signed exact shopping individual bid and no write method',async()=>{
 const f=fixture(),result=await f.read({context});assert.equal(result.bid,300);assert.deepEqual(result.binding,context);assert.equal(result.source,'naver_searchad');assert.equal(result.useGroupBid,false);assert.equal(f.calls.length,3);assert.equal(f.calls[0].options.headers['X-Customer'],'3456');assert.equal(f.calls[2].options.headers['X-Customer'],'1234');assert.ok(f.calls.every(c=>c.options.redirect==='error'&&c.options.cache==='no-store'&&c.options.headers['X-Signature']));
});
test('explicit read-only role, unsafe account, foreign hierarchy and group bid cannot prepare a rule',async()=>{
 for(const mode of ['readonly','unsafe','group','product','kind','customer','campaign']){const f=fixture({mutate:(path,x)=>{if(path==='/ad-accounts'){if(mode==='readonly')x.content[0].roleName='READ_ONLY';if(mode==='unsafe')x.content[0].adAccountNo=9007199254740992;}else if(path.startsWith('/ncc/adgroups')){if(mode==='campaign')x.nccCampaignId='cmp-other';}else {if(mode==='group')x.adAttr.useGroupBidAmt=true;if(mode==='product')x.nccAdId='nad-other';if(mode==='kind')x.type='TEXT_45';if(mode==='customer')x.customerId='9999';}return x;}});assert.equal(await f.read({context}),null,mode);}
});
test('one deadline covers unresolved credential lookup and returns no private exception',async()=>{
 const f=fixture({timeoutMs:5,getOperatorCredentials:()=>new Promise(()=>{})});assert.equal(await f.read({context}),null);assert.equal(f.calls.length,0);
 const aborted=new AbortController();aborted.abort();assert.equal(await fixture().read({context,signal:aborted.signal}),null);
 assert.equal(await fixture({getOperatorCredentials:async()=>{throw Error('PRIVATE-SECRET');}}).read({context}),null);
});
test('default OFF never touches credentials or provider',async()=>{
 assert.equal(await createAutobidRulePreparationReader({getOperatorCredentials:()=>{throw Error('must not call')}})({context}),null);
});

test('setup-only group observation uses the verified group price, never the unused individual price',async()=>{
 const f=fixture({allowGroupBid:true,mutate:(path,x)=>{if(path.startsWith('/ncc/adgroups'))Object.assign(x,{bidAmt:50,adgroupType:'SHOPPING',status:'ELIGIBLE',userLock:false,autobidStrategy:{isAutobidActive:false}});if(path.startsWith('/ncc/ads')){x.adAttr.useGroupBidAmt=true;x.adAttr.bidAmt=9000;x.status='ELIGIBLE';x.userLock=false;}return x;}});
 const result=await f.read({context});assert.equal(result.bid,50);assert.equal(result.useGroupBid,true);assert.equal(f.calls.some(c=>c.options.method!=='GET'),false);
 const invalid=fixture({allowGroupBid:true,mutate:(path,x)=>{if(path.startsWith('/ncc/ads'))x.adAttr.useGroupBidAmt=true;return x;}});assert.equal(await invalid.read({context}),null);
});

test('inspection-only mode observes OFF group bids without relaxing executable observations',async()=>{
 const mutate=(path,x)=>{if(path.startsWith('/ncc/adgroups'))Object.assign(x,{bidAmt:200,adgroupType:'SHOPPING',status:'PAUSED',userLock:true,autobidStrategy:{isAutobidActive:false}});if(path.startsWith('/ncc/ads')){x.adAttr.useGroupBidAmt=true;x.status='PAUSED';x.userLock=true;}return x;};
 const inspected=fixture({allowGroupBid:true,readOnlyInspection:true,mutate}),value=await inspected.read({context});assert.equal(value.bid,200);assert.equal(value.inspectionOnly,true);assert.equal(value.source,'naver_searchad_inspection');assert.equal(inspected.calls.every(c=>c.options.method==='GET'),true);assert.equal(await fixture({allowGroupBid:true,mutate}).read({context}),null);assert.equal(await fixture({readOnlyInspection:true,mutate}).read({context}),null);
});
