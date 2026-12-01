import test from 'node:test';
import assert from 'node:assert/strict';
import {assessShoppingBidObservation as assess} from './shopping-bid-reconciliation-candidate.mjs';

const target={customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1'};
const fixture=()=>({target,baseline:{...target,bid:600,useGroupBid:false,outcome:'confirmed',confirmedAtMs:1000},observation:{...target,bid:600,useGroupBid:false,fetchedAtMs:2000},unresolved:false,nowMs:3000});

test('a fresh matching observation reports only a match and never enables execution',()=>{
 assert.deepEqual(assess(fixture()),{status:'matched',reason:'observed_match',requiresReview:false,automaticRetry:false,execution:'disabled'});
});
test('external price or bid mode change requires manual review without retry',()=>{
 for(const [change,reason] of [[x=>x.observation.bid=610,'bid_changed'],[x=>x.observation.useGroupBid=true,'bid_mode_changed']]){
  const x=fixture();change(x);const result=assess(x);assert.equal(result.reason,reason);assert.equal(result.status,'hold');assert.equal(result.requiresReview,true);assert.equal(result.automaticRetry,false);
 }
 const inherited=fixture();inherited.observation.useGroupBid=true;inherited.observation.bid=null;assert.equal(assess(inherited).reason,'bid_mode_changed');
});
test('an unresolved request is never reconciled merely by observing either price',()=>{
 for(const value of [600,610]){const x=fixture();x.unresolved=true;x.observation.bid=value;assert.equal(assess(x).reason,'unresolved_attempt')}
 const x=fixture();delete x.unresolved;assert.equal(assess(x).reason,'attempt_status_unverified');
});
test('wrong account or hierarchy, missing baseline, stale and malformed data fail closed',()=>{
 for(const change of [x=>x.observation.customerId='999',x=>x.observation.productId='nad-other',x=>x.observation.campaignId='cmp-other',x=>x.baseline.groupId='grp-other',x=>x.baseline.outcome='unconfirmed',x=>x.baseline.useGroupBid=true,x=>x.observation.useGroupBid=null,x=>x.observation.bid=605,x=>x.observation.fetchedAtMs=999,x=>x.observation.fetchedAtMs=3001,x=>x.nowMs=40000]){const x=fixture();change(x);assert.equal(assess(x).status,'hold');assert.equal(assess(x).execution,'disabled')}
});
test('invalid clocks or inputs are never treated as an observed match',()=>{
 for(const change of [x=>x.nowMs=NaN,x=>x.maxAgeMs=0,x=>x.maxAgeMs=300001,x=>x.target={...target,customerId:'0'},x=>x.baseline.confirmedAtMs=0]){const x=fixture();change(x);assert.equal(assess(x).status,'hold')}
});
