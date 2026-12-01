import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateTimedBidProposal as calc} from './autobid-core-decision.mjs';
const nowMs=Date.parse('2026-11-30T00:00:00Z'); // Monday 09:00 KST
const rule={productId:'nad-example',timezone:'Asia/Seoul',minBid:50,maxBid:1000,maxChange:100,windows:[{day:0,startMinute:540,endMinute:600,pcRank:1,mobileRank:2,maxBid:900}]};
const estimate=(device,position,bid)=>({ok:true,kind:'product',targetId:rule.productId,device,deviceEchoed:true,execution:'disabled',position,bid,fetchedAt:nowMs});
const base={enabled:true,running:true,rule,nowMs,currentBid:600,pcEstimate:estimate('PC',1,800),mobileEstimate:estimate('MOBILE',2,700)};
test('defaults off; a stopped job cannot produce a proposal',()=>{
 assert.equal(calc({...base,enabled:false}).reason,'disabled');assert.equal(calc({...base,running:false}).reason,'stopped');assert.equal(calc({...base,running:undefined}).proposedBid,null);
});
test('KST schedule begins inclusive, ends exclusive, gaps are inactive',()=>{
 assert.equal(calc({...base,nowMs:nowMs-1}).reason,'outside_schedule');
 assert.equal(calc(base).proposedBid,700);
 assert.equal(calc({...base,nowMs:nowMs+3600000}).reason,'outside_schedule');
});
test('uses higher device estimate and caps each move while never claiming an achieved rank',()=>{
 const r=calc(base);assert.equal(r.status,'proposed');assert.equal(r.referenceBid,800);assert.equal(r.proposedBid,700);assert.equal(r.windowMaxBid,900);assert.equal(r.execution,'disabled');assert.equal(r.rankGuaranteed,false);assert.equal(r.estimateSourceAge,'unverified');
 const down=calc({...base,currentBid:900,pcEstimate:estimate('PC',1,500),mobileEstimate:estimate('MOBILE',2,400)});assert.equal(down.proposedBid,800);
 const same=calc({...base,currentBid:800});assert.equal(same.status,'unchanged');assert.equal(same.proposedBid,800);
 assert.equal(calc({...base,rule:{...rule,maxChange:10}}).proposedBid,610);
});
test('rejects mismatched, future, stale and unavailable estimates or above-window cap',()=>{
 assert.equal(calc({...base,pcEstimate:{...base.pcEstimate,position:2}}).reason,'rank_estimate_unavailable');
 assert.equal(calc({...base,mobileEstimate:{...base.mobileEstimate,targetId:'nad-other'}}).reason,'rank_estimate_unavailable');
 assert.equal(calc({...base,pcEstimate:{...base.pcEstimate,fetchedAt:nowMs+1}}).reason,'rank_estimate_unavailable');
 assert.equal(calc({...base,pcEstimate:{...base.pcEstimate,fetchedAt:nowMs-300001}}).reason,'rank_estimate_unavailable');
 assert.equal(calc({...base,pcEstimate:estimate('PC',1,910)}).reason,'rank_target_above_cap');
});
test('fails closed for overlapping windows, bad amounts and outside current price',()=>{
 assert.equal(calc({...base,rule:{...rule,windows:[rule.windows[0],{...rule.windows[0],startMinute:599}]}}).reason,'invalid_rule');
 assert.equal(calc({...base,rule:{...rule,maxChange:55}}).reason,'invalid_rule');
 assert.equal(calc({...base,currentBid:910}).reason,'current_outside_bounds');
 assert.equal(calc({...base,nowMs:NaN}).reason,'clock_unavailable');
});
