import test from 'node:test';
import assert from 'node:assert/strict';
import {createBoundPerformanceReaderFactory} from './autobid-performance-reader-factory.mjs';
const now=Date.parse('2026-12-02T03:00:00Z');
const binding={ownerId:'owner',connectionId:'connection',productId:'nad-one',campaignId:'cmp-one',groupId:'grp-one',customerId:'202',adAccountId:'303',connectionRevision:1,delegationGeneration:'delegation',authorityGeneration:'authority'};
const credentials={apiKey:'operator-fixture',secretKey:'DO-NOT-LOG-SECRET',principalCustomerId:'101'};
const account=(customerId=202)=>Response.json({content:[{adAccountNo:303,roleName:'READ_ONLY',adAccount:{masterCustomerId:customerId}}],last:true});
const stats=()=>Response.json({data:[{id:'nad-one',breakdowns:[{name:'00 hour ~ 01 hour',impCnt:5,clkCnt:1,salesAmt:100,purchaseCcnt:1,purchaseConvAmt:300}]}],compTm:'202612021200',cycleBaseTm:'202612021100'});
test('performance factory is disabled without any credential or transport work',async()=>assert.equal(await createBoundPerformanceReaderFactory()(),null));
test('mapping uses operator customer while GET stats uses exactly the authorized advertiser customer',async()=>{
 const seen=[];const factory=createBoundPerformanceReaderFactory({enabled:true,resolveTarget:async()=>({...binding}),getOperatorCredentials:async()=>credentials,now:()=>now,fetcher:async(url,options)=>{seen.push([url.pathname,options.method,options.headers['X-Customer']]);return url.pathname==='/ad-accounts'?account():stats();}});
 const reader=await factory(binding,{actor:{id:'actor'}}),result=await reader.readHourly({targetId:'nad-one',date:'2026-12-01'});
 assert.equal(result.status,'observed');assert.equal(result.binding.customerId,'202');assert.deepEqual(seen,[['/ad-accounts','GET','101'],['/stats','GET','202']]);assert.equal(JSON.stringify(result).includes('DO-NOT-LOG'),false);assert.equal(result.budgetEligible,false);
});
test('revocation during mapping, mismatched external account and cancellation all prevent dependent stats reads',async()=>{
 for(const mode of ['revoke','wrong_account','abort']){
  let current={...binding},statsReads=0;const controller=new AbortController();
  const factory=createBoundPerformanceReaderFactory({enabled:true,resolveTarget:async()=>current,getOperatorCredentials:async()=>credentials,now:()=>now,fetcher:async url=>{if(url.pathname==='/stats'){statsReads++;return stats();}if(mode==='revoke')current=null;if(mode==='abort')controller.abort();return account(mode==='wrong_account'?999:202);}});
  const reader=await factory(binding,{actor:{id:'actor'},signal:controller.signal});assert.equal((await reader.readHourly({targetId:'nad-one',date:'2026-12-01'})).status,'unavailable');assert.equal(statsReads,0);
 }
});
test('revocation after stats discards data and provider exceptions are never returned',async()=>{
 let current={...binding};
 const factory=createBoundPerformanceReaderFactory({enabled:true,resolveTarget:async()=>current,getOperatorCredentials:async()=>credentials,now:()=>now,fetcher:async url=>{if(url.pathname==='/ad-accounts')return account();current=null;return stats();}});
 assert.equal((await (await factory(binding,{actor:{id:'actor'}})).readHourly({targetId:'nad-one',date:'2026-12-01'})).reason,'access_denied');
 const failed=createBoundPerformanceReaderFactory({enabled:true,resolveTarget:async()=>binding,getOperatorCredentials:async()=>{throw Error('DO-NOT-LOG-SECRET')},now:()=>now,fetcher:async()=>{throw Error('must not call')}});
 assert.equal(JSON.stringify(await(await failed(binding,{actor:{id:'actor'}})).readHourly({targetId:'nad-one',date:'2026-12-01'})).includes('DO-NOT-LOG'),false);
});
