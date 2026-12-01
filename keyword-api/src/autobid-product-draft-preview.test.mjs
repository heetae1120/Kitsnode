import test from 'node:test';import assert from 'node:assert/strict';import {previewProductDraft as preview} from './autobid-product-draft-preview.mjs';
const nowMs=Date.parse('2026-11-30T00:00:00Z'),productId='nad-example',window={day:0,startMinute:540,endMinute:600,pcRank:1,mobileRank:2,maxBid:900},settings={minBid:50,maxBid:1000,maxChange:100,windows:[window],dailyBudget:30000};
const estimate=(device,position,bid)=>({ok:true,kind:'product',targetId:productId,device,deviceEchoed:true,execution:'disabled',position,bid,fetchedAt:nowMs});const base={enabled:true,productId,settings,nowMs,currentBid:600,pcEstimate:estimate('PC',1,800),mobileEstimate:estimate('MOBILE',2,700)};
test('default off and invalid settings never calculate',()=>{assert.equal(preview({...base,enabled:false}).reason,'disabled');assert.equal(preview({...base,settings:{...settings,maxBid:10}}).reason,'invalid_draft');});
test('stored product rules drive timed target calculation but budget remains reference only',()=>{
 for(const dailyBudget of [null,0,30000]){const out=preview({...base,settings:{...settings,dailyBudget}});assert.equal(out.proposedBid,700);assert.equal(out.dailyBudgetReference,dailyBudget);assert.equal(out.budgetEnforced,false);assert.equal(out.execution,'disabled');assert.equal(out.rankGuaranteed,false);}
 assert.equal(preview({...base,nowMs:nowMs-1}).reason,'outside_schedule');assert.equal(preview({...base,nowMs:nowMs+3600000}).reason,'outside_schedule');
});
test('respects configured cap, bounded move and product estimate identity',()=>{
 assert.equal(preview({...base,pcEstimate:estimate('PC',1,910)}).reason,'rank_target_above_cap');assert.equal(preview({...base,pcEstimate:{...base.pcEstimate,targetId:'nad-other'}}).reason,'rank_estimate_unavailable');
 assert.equal(preview({...base,currentBid:900,pcEstimate:estimate('PC',1,500),mobileEstimate:estimate('MOBILE',2,400)}).proposedBid,800);
});
