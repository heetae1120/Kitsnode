import test from 'node:test';
import assert from 'node:assert/strict';
import {createLiveReconciliationObserver} from './shopping-live-reconciliation-service-candidate.mjs';

const attemptId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',observationId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const attempt={attemptId,status:'unconfirmed',customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',beforeBid:600,proposedBid:610,sentAtMs:10000};
const observed={customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',bid:610,useGroupBid:false,observedAtMs:20000};
const setup=({enabled=true,load=async()=>attempt,read=async()=>observed,append=async()=>true,now=()=>20000}={})=>createLiveReconciliationObserver({enabled,store:{loadUnresolved:load,appendObservation:append},read,now});
test('disabled observer cannot read, change, or resolve an attempt',async()=>{
 let calls=0;const observe=setup({enabled:false,load:async()=>{calls++},read:async()=>{calls++},append:async()=>{calls++}});
 assert.equal((await observe({attemptId,observationId})).reason,'disabled');assert.equal(calls,0);
});
test('matching observation is recorded as evidence while the attempt remains on hold',async()=>{
 const writes=[];const observe=setup({append:async x=>(writes.push(x),true)});
 assert.deepEqual(await observe({attemptId,observationId}),{status:'hold',reason:'review_required',comparison:'matches_proposed',automaticRetry:false,execution:'disabled'});
 assert.deepEqual(writes,[{attemptId,observationId,observedBid:610,observedAtMs:20000,comparison:'matches_proposed'}]);
});
test('only same-target, fresh, direct bid observations are recorded',async()=>{
 for(const read of [async()=>({...observed,productId:'nad-other'}),async()=>({...observed,useGroupBid:true}),async()=>({...observed,observedAtMs:9999}),async()=>({...observed,observedAtMs:20001}),async()=>({...observed,bid:605})]){
  let calls=0;const observe=setup({read,append:async()=>{calls++;return true}});
  assert.equal((await observe({attemptId,observationId})).reason,'observation_unverified');assert.equal(calls,0);
 }
});
test('resolved or malformed attempts cannot trigger provider read',async()=>{
 let reads=0;for(const a of [{...attempt,status:'applied'},{...attempt,customerId:'other'},null]){
  const observe=setup({load:async()=>a,read:async()=>{reads++;return observed}});
  assert.equal((await observe({attemptId,observationId})).reason,'attempt_unavailable');
 }assert.equal(reads,0);
});
test('ledger failures or ambiguous state do not release hold or retry',async()=>{
 for(const append of [async()=>false,async()=>{throw Error('secret')}]){
  const output=await setup({append})({attemptId,observationId});
  assert.equal(output.reason,'ledger_unavailable');assert.equal(output.automaticRetry,false);assert.equal(output.status,'hold');
 }
 const unchanged=await setup({read:async()=>({...observed,bid:600})})({attemptId,observationId});
 assert.equal(unchanged.comparison,'matches_before');assert.equal(unchanged.status,'hold');
});
