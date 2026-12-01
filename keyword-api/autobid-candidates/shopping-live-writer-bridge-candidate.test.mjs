import test from 'node:test';
import assert from 'node:assert/strict';
import {createShoppingLiveWriterBridge} from './shopping-live-writer-bridge-candidate.mjs';

const x={attemptId:'11111111-1111-4111-8111-111111111111',ruleId:'22222222-2222-4222-8222-222222222222',slotId:'33333333-3333-4333-8333-333333333333',ruleVersion:1,customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',expectedBid:600,newBid:700,window:{maxBid:1000,startsAtMs:1000,endsAtMs:2000}};
function fixture(){let lookups=0,sends=0,consumed=false;const intent={...x,state:'sending',executionAuthorized:true,windowMaxBid:1000,windowStartsAtMs:1000,windowEndsAtMs:2000};delete intent.window;
 const deps={loadSendingIntent:async()=>{lookups++;return {...intent}},consumeSendingIntent:async()=>{if(consumed)return false;consumed=true;return true},verifyEffectiveCap:async()=>true,providerForCustomer:async customer=>{assert.equal(customer,'123');return {changeAndVerify:async req=>{sends++;assert.deepEqual(req,{kind:'product',targetId:'nad-1',groupId:'grp-1',expectedBid:600,desiredBid:700,expectedUseGroupBid:false,allowGroupConversion:false});return {status:'observed_applied',observedBid:700,observedUseGroupBid:false}}}},now:()=>1500};return {deps,intent,counts:()=>({lookups,sends})};}
test('disabled by default and never contacts the ledger or provider',async()=>{const f=fixture();await assert.rejects(()=>createShoppingLiveWriterBridge(f.deps)(x),/live_writer_disabled/);assert.deepEqual(f.counts(),{lookups:0,sends:0})});
test('unknown effective cap and changed cap evidence cannot reach the provider',async()=>{
 const missing=fixture();delete missing.deps.verifyEffectiveCap;
 await assert.rejects(()=>createShoppingLiveWriterBridge({...missing.deps,enabled:true})(x),/effective_cap_unverified/);
 assert.equal(missing.counts().sends,0);
 const stale=fixture();let checks=0;stale.deps.verifyEffectiveCap=async()=>++checks===1;
 await assert.rejects(()=>createShoppingLiveWriterBridge({...stale.deps,enabled:true})(x),/effective_cap_unverified_after_consume/);
 assert.equal(stale.counts().sends,0);
});
test('synthetic provider receives only a durable-bound individual product update',async()=>{const f=fixture();assert.deepEqual(await createShoppingLiveWriterBridge({...f.deps,enabled:true})(x),{status:'accepted'});assert.deepEqual(f.counts(),{lookups:2,sends:1})});
test('cap, window, target, attempted conversion, or disabled authority cannot reach provider',async()=>{
 for(const mutate of [f=>f.intent.productId='nad-other',f=>f.intent.executionAuthorized=false,f=>f.intent.state='unconfirmed',f=>f.intent.windowMaxBid=690]){const f=fixture();mutate(f);await assert.rejects(()=>createShoppingLiveWriterBridge({...f.deps,enabled:true})(x));assert.equal(f.counts().sends,0)}
 const f=fixture();await assert.rejects(()=>createShoppingLiveWriterBridge({...f.deps,enabled:true})({...x,newBid:1010}),/invalid_write_context/);assert.equal(f.counts().sends,0);
 const expired=fixture();await assert.rejects(()=>createShoppingLiveWriterBridge({...expired.deps,enabled:true,now:()=>2000})(x),/window_closed/);assert.equal(expired.counts().sends,0);
});
test('stop between provider selection and send is rechecked',async()=>{const f=fixture();f.deps.providerForCustomer=async()=>{f.intent.executionAuthorized=false;return {changeAndVerify:async()=>{throw Error('unexpected')}}};await assert.rejects(()=>createShoppingLiveWriterBridge({...f.deps,enabled:true})(x),/intent_not_authorized/);assert.equal(f.counts().sends,0)});
test('ambiguous response is never accepted or retried',async()=>{let sends=0;const f=fixture();f.deps.providerForCustomer=async()=>({changeAndVerify:async()=>{sends++;return {status:'unconfirmed'}}});await assert.rejects(()=>createShoppingLiveWriterBridge({...f.deps,enabled:true})(x),/write_unconfirmed/);assert.equal(sends,1)});
test('concurrent duplicate and later retry cannot consume the same attempt twice',async()=>{const f=fixture(),write=createShoppingLiveWriterBridge({...f.deps,enabled:true});const outcomes=await Promise.allSettled([write(x),write(x)]);assert.equal(outcomes.filter(o=>o.status==='fulfilled').length,1);assert.equal(outcomes.filter(o=>o.status==='rejected').length,1);assert.equal(f.counts().sends,1);await assert.rejects(()=>write(x),/intent_not_consumed/);assert.equal(f.counts().sends,1)});
test('a consumed attempt remains held after provider failure',async()=>{const f=fixture(),write=createShoppingLiveWriterBridge({...f.deps,enabled:true,providerForCustomer:async()=>({changeAndVerify:async()=>{throw Error('synthetic timeout')}})});await assert.rejects(()=>write(x),/synthetic timeout/);await assert.rejects(()=>write(x),/intent_not_consumed/)});
