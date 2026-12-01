import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidPerformanceCollectionService} from './autobid-performance-collection.mjs';

const now=Date.parse('2026-12-02T03:00:00Z'),connectionId='11111111-1111-4111-8111-111111111111',ownerId='22222222-2222-4222-8222-222222222222',generation='33333333-3333-4333-8333-333333333333';
const actor={id:ownerId,sessionId:generation,expiresAtMs:now+120000},target={connectionId,productId:'nad-one'},input={actor,targets:[target]};
const binding=productId=>({ownerId,connectionId,productId,campaignId:'cmp-one',groupId:'grp-one',customerId:'101',adAccountId:'202',connectionRevision:1,delegationGeneration:generation,authorityGeneration:generation});
const observed=({targetId,date})=>({status:'observed',source:'naver_searchad_stats',kind:'hourly',binding:{customerId:'101',targetId,date},observedAtMs:now,currency:'KRW',vatIncluded:true,coverage:'unverified',dataThroughMs:null,budgetEligible:false,sourceTimes:{compTm:null,cycleBaseTm:null},hours:[{hour:1,impressions:5,clicks:1,spendWon:100,purchases:1,purchaseRevenue:300,conversionType:'purchase'}]});
const fixture=(extra={})=>{
 const reads=[],saves=[];
 const service=createAutobidPerformanceCollectionService({enabled:true,resolveTarget:async value=>binding(value.productId),readerForTarget:async()=>({readHourly:async value=>{reads.push(value);return observed(value)}}),history:{readDays:async()=>{throw Error('only recent provider days allowed')},saveDay:async value=>{saves.push(value);return {ok:true,stored:true}}},now:()=>now,...extra});
 return {service,reads,saves};
};

test('collection construction is inert and disabled never touches dependencies',async()=>{
 let calls=0;const disabled=createAutobidPerformanceCollectionService({resolveTarget:()=>calls++});assert.equal(calls,0);const result=await disabled.collect(input);assert.equal(result.status,'disabled');assert.equal(result.storedDays,0);assert.equal(calls,0);
 const f=fixture();assert.equal(f.reads.length,0);assert.equal(f.saves.length,0);
 for(const extra of [{maxTargets:0},{maxTargets:21},{timeoutMs:0},{timeoutMs:60001},{history:{}}])assert.throws(()=>fixture(extra),/invalid_dependencies/);
});

test('explicit collection saves only recent seven provider days and returns counts without IDs or report bodies',async()=>{
 const f=fixture(),result=await f.service.collect(input);
 assert.deepEqual(result,{ok:true,status:'completed',attemptedTargets:1,completedTargets:1,partialTargets:0,failedTargets:0,storedDays:7,skippedTargets:0});
 assert.deepEqual(f.reads.map(value=>value.date),['2026-11-26','2026-11-27','2026-11-28','2026-11-29','2026-11-30','2026-12-01','2026-12-02']);assert.equal(f.saves.length,7);
 assert.equal(f.saves.every(value=>value.actor.id===ownerId&&value.signal instanceof AbortSignal),true);
 for(const secret of [ownerId,connectionId,'nad-one','customerId','hours'])assert.equal(JSON.stringify(result).includes(secret),false);
});

test('invalid targets, authority extras, duplicate normalized IDs and size limits reject before any reads',async()=>{
 const f=fixture({maxTargets:2});
 for(const value of [{...input,actor:{...actor,token:'SECRET'}},{...input,targets:[]},{...input,targets:[target,target]},{...input,targets:[target,{...target,connectionId:connectionId.toUpperCase()}]},{...input,targets:[target,{...target,productId:'nad-two'},{...target,productId:'nad-three'}]},{...input,targets:[{...target,productId:'nkw-one'}]},{...input,targets:[{...target,path:'SECRET'}]},{...input,token:'SECRET'},{...input,signal:{aborted:false}}])assert.equal((await f.service.collect(value)).reason,'invalid_input');
 assert.equal(f.reads.length,0);assert.equal(f.saves.length,0);
});

test('targets collect sequentially and skip counters remain bounded when permission is revoked',async()=>{
 let revoked=false;const f=fixture({resolveTarget:async value=>revoked?null:binding(value.productId),history:{readDays:async()=>({ok:true,days:[]}),saveDay:async()=>{revoked=true;return {ok:true,stored:true}}}});
 const result=await f.service.collect({...input,targets:[target,{...target,productId:'nad-two'}]});
 assert.equal(result.reason,'access_denied');assert.equal(result.attemptedTargets,1);assert.equal(result.failedTargets,1);assert.equal(result.skippedTargets,1);assert.equal(f.reads.length,1);
});

test('provider throttling stops the batch without retry or replacing stored data with failed reads',async()=>{
 const f=fixture({readerForTarget:async()=>({readHourly:async()=>({status:'unavailable',reason:'rate_limited'})})});
 const result=await f.service.collect({...input,targets:[target,{...target,productId:'nad-two'}]});
 assert.equal(result.reason,'rate_limited');assert.equal(result.attemptedTargets,1);assert.equal(result.completedTargets,1);assert.equal(result.partialTargets,1);assert.equal(result.storedDays,0);assert.equal(result.skippedTargets,1);assert.equal(f.saves.length,0);
});

test('cancellation and global deadline abort in-flight work and never start a late target',async()=>{
 for(const mode of ['cancel','timeout']){
  const controller=new AbortController();let enter,release,readerSignal,created=0;const entered=new Promise(resolve=>enter=resolve),pending=new Promise(resolve=>release=resolve);
  const f=fixture({timeoutMs:mode==='timeout'?20:1000,readerForTarget:async(_binding,context)=>{created++;readerSignal=context.signal;return {readHourly:async value=>{enter();await pending;return observed(value)}}}});
  const collected=f.service.collect({...input,targets:[target,{...target,productId:'nad-two'}],signal:controller.signal});await entered;
  const busy=await f.service.collect(input);assert.equal(busy.reason,'busy');if(mode==='cancel')controller.abort();
  const result=await collected;assert.equal(result.reason,mode==='cancel'?'cancelled':'timeout');assert.equal(readerSignal.aborted,true);assert.equal(result.skippedTargets,1);assert.equal(result.storedDays,0);
  release();await new Promise(resolve=>setImmediate(resolve));assert.equal(created,1);assert.equal(f.saves.length,0);
 }
});

test('session expiry, clock reversal and storage failures stop further collection without leaking errors',async()=>{
 const expired=fixture();assert.equal((await expired.service.collect({...input,actor:{...actor,expiresAtMs:now}})).reason,'access_denied');assert.equal(expired.reads.length,0);
 let calls=0;const reversed=fixture({now:()=>++calls===1?now:now-1});assert.equal((await reversed.service.collect(input)).reason,'invalid_clock');assert.equal(reversed.reads.length,0);
 const failure=fixture({history:{readDays:async()=>({ok:true,days:[]}),saveDay:async()=>{throw Error('SECRET-DB-PASSWORD')}}});const result=await failure.service.collect({...input,targets:[target,{...target,productId:'nad-two'}]});assert.equal(result.ok,false);assert.equal(result.reason,'history_unavailable');assert.equal(result.attemptedTargets,1);assert.equal(JSON.stringify(result).includes('SECRET'),false);
 const aborted=new AbortController();aborted.abort();const f=fixture();assert.equal((await f.service.collect({...input,signal:aborted.signal})).reason,'cancelled');assert.equal(f.reads.length,0);
});

test('multiple targets remain ordered, already-stored days are not counted twice, and input mutation cannot redirect later reads',async()=>{
 const mutable={actor:{...actor},targets:[{...target},{...target,productId:'nad-two'}]},calls=[];let stored=0;
 const f=fixture({readerForTarget:async scope=>{calls.push(scope.productId);mutable.targets[1].productId='nad-injected';mutable.actor.id=generation;return {readHourly:async value=>observed(value)}},history:{readDays:async()=>({ok:true,days:[]}),saveDay:async()=>({ok:true,stored:++stored%2===0})}});
 const result=await f.service.collect(mutable);assert.equal(result.ok,true);assert.equal(result.completedTargets,2);assert.equal(result.storedDays,7);assert.deepEqual(calls,['nad-one','nad-two']);assert.equal(result.skippedTargets,0);
 let clock=now;const expired=fixture({now:()=>clock,history:{readDays:async()=>({ok:true,days:[]}),saveDay:async()=>{clock=actor.expiresAtMs;return {ok:true,stored:true}}}});const denied=await expired.service.collect({...input,targets:[target,{...target,productId:'nad-two'}]});assert.equal(denied.reason,'access_denied');assert.equal(denied.attemptedTargets,1);assert.equal(denied.skippedTargets,1);
});
