import test from 'node:test';import assert from 'node:assert/strict';
import {createFinalBidLimitVerifier} from './shopping-final-bid-limit-candidate.mjs';
const now=100000,claim={customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',ruleVersion:3},snapshot={...claim},window={maxBid:10000};
const evidence=()=>({...claim,observedAt:now,pcPercent:100,mobilePercent:100,otherAdjustmentsAbsent:true});
const input={claim,snapshot,window,proposedBid:10000,phase:'before_send'};
function verifier(e,semantics=async()=>true,time=()=>now){return createFinalBidLimitVerifier({loadAdjustmentEvidence:async()=>e,verifyProviderSemantics:semantics,now:time})}
test('synthetic complete PC and mobile 100 percent evidence within cap can pass only an injected reviewed semantics verifier',async()=>{assert.equal(await verifier(evidence())(input),true);const noSemantics=createFinalBidLimitVerifier({loadAdjustmentEvidence:async()=>evidence(),now:()=>now});assert.equal(await noSemantics(input),false)});
test('unknown or changed weight, incomplete adjustment coverage, stale or wrong target block',async()=>{for(const changed of [{mobilePercent:undefined},{mobilePercent:101},{pcPercent:undefined},{pcPercent:110},{otherAdjustmentsAbsent:false},{otherAdjustmentsAbsent:undefined},{observedAt:now-30001},{observedAt:now+1},{productId:'nad-other'},{ruleVersion:4}])assert.equal(await verifier({...evidence(),...changed})(input),false)});
test('over-cap proposals and wrong phase fail closed',async()=>{for(const change of [{proposedBid:10010},{window:{maxBid:10010}},{phase:'unexpected'}])assert.equal(await verifier(evidence())({...input,...change}),false)});
test('evidence read and semantics failures fail closed',async()=>{const bad=createFinalBidLimitVerifier({loadAdjustmentEvidence:async()=>{throw Error()},now:()=>now});assert.equal(await bad(input),false);assert.equal(await verifier(evidence(),async()=>{throw Error()})(input),false)});
