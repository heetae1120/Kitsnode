import test from 'node:test';
import assert from 'node:assert/strict';
import {createShoppingSingleWriterExecutor} from './shopping-single-writer-executor-candidate.mjs';

const ruleId='11111111-1111-4111-8111-111111111111';
const attemptId='22222222-2222-4222-8222-222222222222';
function setup(){
 const claim={attemptId,ruleId,customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',ruleVersion:1,confirmedBid:600,minBid:50,maxBid:1000,maxChange:100,singleWriterAgreement:true};
 const snapshot={customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',groupCampaignId:'cmp-1',productGroupId:'grp-1',productType:'SHOPPING_PRODUCT_AD',campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid:600,observedAt:1000};
 const calls=[], finished=[];let current=600;
 const store={async claim(){calls.push('claim');return {...claim}},async markSending(){calls.push('mark');return true},async finish(x){calls.push('finish');finished.push(x);return true}};
 const read=async()=>{calls.push('read');return {...snapshot,bid:current}};
 const write=async ({newBid})=>{calls.push('write');current=newBid;return {status:'accepted'}};
 return {claim,snapshot,calls,finished,store,read,write,now:()=>1000};
}
const run=(f,extra={})=>createShoppingSingleWriterExecutor({enabled:true,store:f.store,read:f.read,propose:async()=>700,write:f.write,now:f.now,...extra})({ruleId});

test('default off and missing agreement never call provider',async()=>{
 const f=setup(),off=createShoppingSingleWriterExecutor({store:f.store,read:f.read,propose:async()=>700,write:f.write,now:f.now});
 assert.equal((await off({ruleId})).reason,'disabled');assert.deepEqual(f.calls,[]);
 f.claim.singleWriterAgreement=false;assert.equal((await run(f)).reason,'claim_invalid');assert.deepEqual(f.calls,['claim','finish']);
});
test('valid candidate records intent, sends once, and verifies fresh observation',async()=>{
 const f=setup(),r=await run(f);assert.deepEqual(r,{status:'applied',reason:'verified_observation',retry:'disabled',providerAtomicity:'unverified'});
 assert.deepEqual(f.calls,['claim','read','read','mark','write','read','finish']);
});
test('external changes detected before or during planning pause without a write',async()=>{
 for(const n of [1,2]){const f=setup();let count=0;const read=async()=>{count++;return {...f.snapshot,bid:count===n?610:600}};
  const r=await run(f,{read});assert.equal(r.reason,'external_change_detected');assert.equal(r.status,'paused');assert.equal(f.calls.includes('write'),false);assert.equal(f.finished[0].status,'paused');}
});
test('wrong hierarchy, unknown mode, stale data and invalid proposals never write',async()=>{
 for(const mutate of [s=>s.customerId='999',s=>s.productGroupId='grp-other',s=>s.useGroupBid=null,s=>s.naverAutoBidInactive=false,s=>s.observedAt=-30000]){
  const f=setup();mutate(f.snapshot);assert.equal((await run(f)).reason,'state_unverified');assert.equal(f.calls.includes('write'),false);
 }
 for(const proposal of [710,49,1001,Infinity]){const f=setup();assert.equal((await run(f,{propose:async()=>proposal})).reason,'proposal_invalid');assert.equal(f.calls.includes('write'),false)}
});
test('stop or revocation at the durable mark and audit failure prevent sending',async()=>{
 const f=setup();f.store.markSending=async()=>{f.calls.push('mark');return false};assert.equal((await run(f)).reason,'control_changed');assert.equal(f.calls.includes('write'),false);
 const g=setup();g.store.markSending=async()=>{throw Error('db')};assert.equal((await run(g)).reason,'intent_unavailable');assert.equal(g.calls.includes('write'),false);
});
test('unconfirmed write, mismatch or audit failure never retries or claims success',async()=>{
 const f=setup();f.write=async()=>{f.calls.push('write');throw Error('timeout')};assert.equal((await run(f)).status,'unconfirmed');assert.equal(f.calls.filter(x=>x==='write').length,1);assert.equal(f.finished[0].status,'unconfirmed');
 const g=setup();g.write=async()=>{g.calls.push('write');return {status:'accepted'}};assert.equal((await run(g)).reason,'verification_mismatch');assert.equal(g.calls.filter(x=>x==='write').length,1);
 const h=setup();h.store.finish=async()=>{throw Error('db')};assert.equal((await run(h)).reason,'audit_unavailable');assert.equal(h.calls.filter(x=>x==='write').length,1);
});
test('documents residual external GET-to-PUT race even when post-read matches',async()=>{
 const f=setup();let current=600, externalValue;
 const read=async()=>({...f.snapshot,bid:current});
 const write=async({newBid})=>{current=620;externalValue=current;current=newBid;return {status:'accepted'}};
 const r=await run(f,{read,write});
 assert.equal(externalValue,620);assert.equal(current,700);
 assert.equal(r.status,'applied');assert.equal(r.providerAtomicity,'unverified');
});
