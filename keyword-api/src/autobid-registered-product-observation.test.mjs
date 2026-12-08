import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAutobidRegisteredProductObservation,validRegisteredProductObservationResult} from './autobid-registered-product-observation.mjs';
const NOW=Date.now();
function fixture(patch={}){
 const actor={id:randomUUID(),sessionId:randomUUID(),expiresAtMs:NOW+60000},binding={ownerId:randomUUID(),connectionId:randomUUID(),customerId:'111',adAccountId:'222',connectionRevision:4,delegationGeneration:randomUUID(),authorityGeneration:randomUUID(),campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',readAllowed:true};
 const campaign={customerId:'111',nccCampaignId:'cmp-one',campaignTp:'SHOPPING',name:'캠페인',status:'PAUSED',userLock:true},group={customerId:'111',nccCampaignId:'cmp-one',nccAdgroupId:'grp-one',adgroupType:'SHOPPING',name:'그룹',status:'PAUSED',userLock:false,bidAmt:300},ad={customerId:'111',nccAdgroupId:'grp-one',nccAdId:'nad-one',type:'SHOPPING_PRODUCT_AD',status:'ELIGIBLE',referenceData:{productName:'상품'},adAttr:{useGroupBidAmt:false,bidAmt:600}};
 const calls=[];let current=binding,role='READ_ONLY',resolves=0;
 const options={enabled:true,resolveTarget:async input=>{assert.equal(input.actor.id,actor.id);assert.equal(input.connectionId,binding.connectionId);resolves++;return current;},getOperatorCredentials:async()=>({apiKey:'SYNTHETIC_KEY',secretKey:'SYNTHETIC_SECRET',principalCustomerId:'999'}),fetcher:async(url,init)=>{calls.push({path:url.pathname,method:init.method});assert.equal(init.method,'GET');assert.equal(url.origin,'https://api.searchad.naver.com');assert.equal(init.redirect,'error');if(url.pathname==='/ad-accounts')return Response.json({content:[{adAccountNo:222,roleName:role,adAccount:{masterCustomerId:111}}],last:true});assert.equal(init.headers['X-Customer'],'111');const value=url.pathname==='/ncc/campaigns/cmp-one'?campaign:url.pathname==='/ncc/adgroups/grp-one'?group:url.pathname==='/ncc/ads/nad-one'?ad:null;assert.ok(value,'only exact known endpoints');return Response.json(value);},now:()=>NOW,...patch};
 const reader=createAutobidRegisteredProductObservation(options),input={actor,connectionId:binding.connectionId,productId:binding.productId};
 return {actor,binding,campaign,group,ad,calls,options,reader,input,setBinding:v=>current=v,setRole:v=>role=v,resolves:()=>resolves};
}
test('exact read accepts inactive READ_ONLY hierarchy and reports live individual bid without catalog/proof writes',async()=>{
 const f=fixture(),x=await f.reader.read(f.input);assert.equal(x.ok,true);assert.equal(x.effectiveBid,600);assert.equal(x.individualBid,600);assert.equal(x.groupBid,null);assert.equal(x.campaignStatus,'PAUSED');assert.equal(f.resolves(),3);assert.deepEqual(f.calls.map(x=>x.path),['/ad-accounts','/ncc/campaigns/cmp-one','/ncc/adgroups/grp-one','/ncc/ads/nad-one']);assert.equal(validRegisteredProductObservationResult(x,f.input,NOW),true);assert.doesNotMatch(JSON.stringify(x),/SYNTHETIC|referenceData|authorityGeneration/);
});
test('inherited group bid uses only exact group amount and unavailable amounts remain null',async()=>{
 const f=fixture();f.ad.adAttr.useGroupBidAmt=true;f.ad.adAttr.bidAmt=900;let x=await f.reader.read(f.input);assert.equal(x.individualBid,null);assert.equal(x.groupBid,300);assert.equal(x.effectiveBid,300);delete f.group.bidAmt;x=await f.reader.read(f.input);assert.equal(x.ok,true);assert.equal(x.effectiveBid,null);assert.equal(x.groupBid,null);f.ad.adAttr.useGroupBidAmt=false;f.ad.adAttr.bidAmt=0;x=await f.reader.read(f.input);assert.equal(x.effectiveBid,null);assert.equal(x.individualBid,null);assert.equal(validRegisteredProductObservationResult(x,f.input,NOW),true);
});
test('wrong customer, hierarchy, ad kind, deletion and unknown group-bid mode fail closed',async()=>{
 const cases=[f=>f.campaign.customerId='333',f=>f.campaign.nccCampaignId='cmp-wrong',f=>f.group.nccCampaignId='cmp-wrong',f=>f.group.nccAdgroupId='grp-wrong',f=>f.group.adgroupType='WEB_SITE',f=>f.ad.nccAdgroupId='grp-wrong',f=>f.ad.nccAdId='nad-wrong',f=>f.ad.type='TEXT_45',f=>f.ad.delFlag=true,f=>f.ad.adAttr.useGroupBidAmt='false'];
 for(const change of cases){const f=fixture();change(f);assert.equal((await f.reader.read(f.input)).reason,'scope_changed');}
});
test('revoked current binding, changed authority and account mapping cannot return an observation',async()=>{
 for(const change of [null,{connectionRevision:5},{authorityGeneration:randomUUID()},{readAllowed:false}]){let calls=0,f;f=fixture({resolveTarget:async()=>++calls===1?f.binding:change===null?null:{...f.binding,...change}});assert.equal((await f.reader.read(f.input)).reason,'scope_changed');}
 const denied=fixture();denied.setRole('UNKNOWN');assert.equal((await denied.reader.read(denied.input)).ok,false);
 const absent=fixture({resolveTarget:async()=>null});assert.equal((await absent.reader.read(absent.input)).reason,'access_denied');assert.equal(absent.calls.length,0);
});
test('deadlines, caller cancellation and expired sessions stop late source reads without success',async()=>{
 const stalled=fixture({timeoutMs:10,resolveTarget:()=>new Promise(()=>{})});assert.equal((await stalled.reader.read(stalled.input)).reason,'timeout');assert.equal(stalled.calls.length,0);
 const f=fixture(),controller=new AbortController();controller.abort();assert.equal((await f.reader.read(f.input,{signal:controller.signal})).reason,'cancelled');assert.equal(f.calls.length,0);
 const expired=fixture();expired.input.actor.expiresAtMs=NOW;assert.equal((await expired.reader.read(expired.input)).reason,'access_denied');assert.equal(expired.calls.length,0);
 assert.equal((await createAutobidRegisteredProductObservation().read({})).reason,'disabled');
});
test('sequential hierarchy failures and cancellation stop dependent reads and keep one provider request in flight',async()=>{
 const wrong=fixture();wrong.campaign.nccCampaignId='cmp-other';assert.equal((await wrong.reader.read(wrong.input)).reason,'scope_changed');assert.deepEqual(wrong.calls.map(x=>x.path),['/ad-accounts','/ncc/campaigns/cmp-one']);
 const group=fixture();group.group.nccAdgroupId='grp-other';assert.equal((await group.reader.read(group.input)).reason,'scope_changed');assert.equal(group.calls.some(x=>x.path.includes('/ncc/ads/')),false);
 const stopped=fixture(),controller=new AbortController();const reader=createAutobidRegisteredProductObservation({...stopped.options,fetcher:async(url,init)=>{const r=await stopped.options.fetcher(url,init);if(url.pathname.includes('/ncc/campaigns/'))controller.abort();return r;}});assert.equal((await reader.read(stopped.input,{signal:controller.signal})).reason,'cancelled');assert.equal(stopped.calls.some(x=>x.path.includes('/adgroups/')),false);
 const serial=fixture();let live=0,maxLive=0;const serialized=createAutobidRegisteredProductObservation({...serial.options,fetcher:async(url,init)=>{live++;maxLive=Math.max(maxLive,live);try{await new Promise(resolve=>setTimeout(resolve,1));return await serial.options.fetcher(url,init);}finally{live--;}}});assert.equal((await serialized.read(serial.input)).ok,true);assert.equal(maxLive,1);
});
test('authority revocation during account mapping prevents exact GETs and final changes discard otherwise good data',async()=>{
 let first,checked=0;first=fixture({resolveTarget:async()=>++checked===1?first.binding:null});assert.equal((await first.reader.read(first.input)).reason,'scope_changed');assert.deepEqual(first.calls.map(x=>x.path),['/ad-accounts']);
 let final,reads=0;final=fixture({resolveTarget:async()=>++reads<3?final.binding:{...final.binding,delegationGeneration:randomUUID()}});assert.equal((await final.reader.read(final.input)).reason,'scope_changed');assert.equal(final.calls.length,4);assert.equal(reads,3);
});
