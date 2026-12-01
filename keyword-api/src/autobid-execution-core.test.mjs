import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidExecutionCore} from './autobid-execution-core.mjs';
const ruleId='11111111-1111-4111-8111-111111111111',slotId='22222222-2222-4222-8222-222222222222',attemptId='33333333-3333-4333-8333-333333333333',actorId='44444444-4444-4444-8444-444444444444',operationId='55555555-5555-4555-8555-555555555555';
const context={ruleId,slotId,ruleVersion:3,expectedSlotMs:0},stopInput={ruleId,actorId,operationId};
function fixture(){
 let current=600,time=1000,allowed=true,running=true,claimed=false,sending=false,finishFailure=false,writeFailure=false,writes=0;
 const calls=[],records=[];
 const claim={ruleId,slotId,ruleVersion:3,slotMs:0,attemptId,customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',confirmedBid:600,minBid:50,windowMaxBid:700,maxChange:100,windowStartsAtMs:0,windowEndsAtMs:100000,singleWriterAgreement:true};
 const snapshot=()=>({customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',groupCampaignId:'cmp-1',productGroupId:'grp-1',productType:'SHOPPING_PRODUCT_AD',campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid:current,observedAt:time});
 const store={async claim(){calls.push('claim');if(claimed||!running||!allowed)return null;claimed=true;return {...claim}},async markSending(){calls.push('mark');if(!running||!allowed)return false;sending=true;return true},async finish(x){calls.push('finish');if(finishFailure)throw Error('db');records.push(x);return {recorded:true,controlState:running?'running':'stopped'}},async stop(){calls.push('stop');running=false;return {stopped:true,inFlight:sending}}};
 const deps={enabled:true,store,read:async()=>{calls.push('read');return snapshot()},plan:async()=>({bid:700}),write:async x=>{calls.push('write');writes++;if(writeFailure)throw Error('timeout');current=x.newBid;return {status:'accepted'}},verifyAuthority:async()=>allowed&&running,verifyEstimateBasis:async()=>true,verifyFinalBidLimit:async()=>true,now:()=>time};
 return {deps,store,claim,calls,records,snapshot,setTime:t=>time=t,setAllowed:v=>allowed=v,setCurrent:v=>current=v,setFinishFailure:v=>finishFailure=v,setWriteFailure:v=>writeFailure=v,get writes(){return writes}};
}
test('default off has no provider side effects; stopping remains independently available',async()=>{
 const f=fixture(),off=createAutobidExecutionCore({store:f.store});
 assert.equal((await off.execute(context)).reason,'disabled');assert.deepEqual(f.calls,[]);
 const stopped=await off.stop(stopInput);assert.equal(stopped.status,'stopped');assert.equal(stopped.inFlight,false);assert.deepEqual(f.calls,['stop']);
});
test('a valid claim records intent before a single write and verifies the observed result',async()=>{
 const f=fixture(),r=await createAutobidExecutionCore(f.deps).execute(context);
 assert.equal(r.status,'applied');assert.equal(r.providerAtomicity,'unverified');assert.equal(r.controlState,'running');
 assert.deepEqual(f.calls,['claim','read','read','mark','write','read','finish']);assert.equal(f.records[0].status,'applied');
});
test('concurrent schedules for one slot cannot both claim in the durable store',async()=>{
 const f=fixture(),executor=createAutobidExecutionCore(f.deps);
 const results=await Promise.all([executor.execute(context),executor.execute(context)]);
 assert.deepEqual(results.map(x=>x.status).sort(),['applied','skipped']);assert.equal(f.writes,1);
});
test('stale or wrong target, external changes and unsafe proposal never reach writer',async()=>{
 for(const change of [s=>s.productId='nad-other',s=>s.naverAutoBidInactive=false,s=>s.useGroupBid=true,s=>s.observedAt=-30000]){
  const f=fixture();f.deps.read=async()=>{const s=f.snapshot();change(s);return s};assert.equal((await createAutobidExecutionCore(f.deps).execute(context)).reason,'state_unverified');assert.equal(f.writes,0);
 }
 const changed=fixture();changed.setCurrent(610);assert.equal((await createAutobidExecutionCore(changed.deps).execute(context)).reason,'external_change_detected');assert.equal(changed.writes,0);
 for(const bid of [710,49,605]){const f=fixture();f.deps.plan=async()=>({bid});assert.equal((await createAutobidExecutionCore(f.deps).execute(context)).reason,'proposal_invalid');assert.equal(f.writes,0)}
});
test('authority, estimate evidence, effective cap and durable intent all fail closed',async()=>{
 for(const key of ['verifyAuthority','verifyEstimateBasis','verifyFinalBidLimit']){const f=fixture();f.deps[key]=async()=>false;const r=await createAutobidExecutionCore(f.deps).execute(context);assert.equal(r.status,'blocked');assert.equal(f.writes,0);assert.ok(!f.calls.includes('mark'))}
 const f=fixture();f.store.markSending=async()=>false;assert.equal((await createAutobidExecutionCore(f.deps).execute(context)).reason,'control_changed');assert.equal(f.writes,0);
 const g=fixture();g.store.markSending=async()=>{throw Error('db')};assert.equal((await createAutobidExecutionCore(g.deps).execute(context)).status,'unconfirmed');assert.equal(g.writes,0);
});
test('stop while a provider read is in progress blocks send',async()=>{
 const f=fixture();let enter,release;const entered=new Promise(r=>enter=r),gate=new Promise(r=>release=r);
 f.deps.read=async()=>{enter();await gate;return f.snapshot()};const executor=createAutobidExecutionCore(f.deps),pending=executor.execute(context);await entered;
 assert.equal((await executor.stop(stopInput)).status,'stopped');release();const r=await pending;assert.equal(r.status,'blocked');assert.equal(f.writes,0);
});
test('stop after intent reports in-flight; lost response remains unconfirmed and no retry is allowed',async()=>{
 const f=fixture();let enter,release;const entered=new Promise(r=>enter=r),gate=new Promise(r=>release=r);
 f.deps.write=async()=>{enter();await gate;throw Error('timeout')};const executor=createAutobidExecutionCore(f.deps),pending=executor.execute(context);await entered;
 const stopped=await executor.stop(stopInput);assert.equal(stopped.inFlight,true);assert.equal(stopped.reason,'in_flight_may_complete');release();
 const r=await pending;assert.equal(r.status,'unconfirmed');assert.equal(r.reason,'write_unconfirmed');assert.equal(r.controlState,'stopped');assert.equal((await executor.execute(context)).status,'skipped');
});
test('lost acknowledgement, audit failure and mismatched observation are never automatically retried',async()=>{
 const f=fixture();f.setWriteFailure(true);const e=createAutobidExecutionCore(f.deps);assert.equal((await e.execute(context)).reason,'write_unconfirmed');assert.equal((await e.execute(context)).status,'skipped');assert.equal(f.writes,1);
 const g=fixture();g.setFinishFailure(true);assert.equal((await createAutobidExecutionCore(g.deps).execute(context)).reason,'audit_unavailable');assert.equal(g.writes,1);
 const h=fixture();h.deps.write=async()=>({status:'accepted'});assert.equal((await createAutobidExecutionCore(h.deps).execute(context)).reason,'verification_mismatch');
});
test('window boundary and backward clock prevent sending',async()=>{
 const f=fixture();f.setTime(100000);assert.equal((await createAutobidExecutionCore(f.deps).execute(context)).status,'blocked');assert.equal(f.writes,0);
 const g=fixture();g.deps.plan=async()=>{g.setTime(999);return {bid:700}};assert.equal((await createAutobidExecutionCore(g.deps).execute(context)).status,'blocked');assert.equal(g.writes,0);
});
test('post-read cannot detect an external change overwritten between last read and PUT',async()=>{
 const f=fixture();let current=600,externalValue=null;
 f.deps.read=async()=>({...f.snapshot(),bid:current});
 f.deps.write=async({newBid})=>{current=620;externalValue=current;current=newBid;return {status:'accepted'}};
 const r=await createAutobidExecutionCore(f.deps).execute(context);
 assert.equal(externalValue,620);assert.equal(current,700);assert.equal(r.status,'applied');assert.equal(r.providerAtomicity,'unverified');
});
test('claim mismatch cannot be completed against another attempt',async()=>{
 const f=fixture();f.store.claim=async()=>({...f.claim,ruleId:actorId});const r=await createAutobidExecutionCore(f.deps).execute(context);
 assert.equal(r.reason,'claim_mismatch');assert.equal(f.records.length,0);assert.equal(f.writes,0);
});
test('estimate basis lost after durable intent never invokes writer',async()=>{
 const f=fixture();const phases=[];f.deps.verifyEstimateBasis=async({phase})=>{phases.push(phase);return phase!=='before_write'};
 const r=await createAutobidExecutionCore(f.deps).execute(context);assert.equal(r.status,'unconfirmed');assert.equal(r.reason,'authority_changed_after_intent');assert.equal(f.writes,0);assert.deepEqual(phases,['proposal','before_send','before_write']);
});
test('durable ledger may downgrade stale-target success but never upgrade a result',async()=>{
 const f=fixture();f.store.finish=async()=>({recorded:true,controlState:'stopped',status:'unconfirmed',reason:'target_or_rule_changed_after_send'});
 const downgraded=await createAutobidExecutionCore(f.deps).execute(context);assert.equal(downgraded.status,'unconfirmed');assert.equal(downgraded.reason,'target_or_rule_changed_after_send');assert.equal(f.writes,1);
 const g=fixture();g.deps.verifyAuthority=async()=>false;g.store.finish=async()=>({recorded:true,controlState:'running',status:'applied',reason:'verified_observation'});
 const invalid=await createAutobidExecutionCore(g.deps).execute(context);assert.equal(invalid.status,'unconfirmed');assert.equal(invalid.reason,'audit_unavailable');assert.equal(g.writes,0);
 const h=fixture();h.store.finish=async()=>({recorded:true,controlState:'running',status:'unconfirmed',reason:'target_or_rule_changed_after_send'});
 assert.equal((await createAutobidExecutionCore(h.deps).execute(context)).reason,'audit_unavailable');
});

test('requires aligned requested slot and rejects mismatched claim without writing',async()=>{const f=fixture(),e=createAutobidExecutionCore(f.deps);assert.equal((await e.execute({...context,expectedSlotMs:1})).reason,'invalid_context');f.store.claim=async()=>({...f.claim,slotMs:600000});assert.equal((await e.execute(context)).reason,'claim_mismatch');assert.equal(f.writes,0)});
