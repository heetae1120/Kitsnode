import test from 'node:test';
import assert from 'node:assert/strict';
import {createWindowBoundExecutor,resolveShoppingWindow} from './shopping-window-bound-executor-candidate.mjs';

const ruleId='11111111-1111-4111-8111-111111111111',slotId='22222222-2222-4222-8222-222222222222',attemptId='33333333-3333-4333-8333-333333333333';
const monday=Date.parse('2026-11-30T00:00:00Z'); // Monday 09:00 KST
const window=(extra={})=>({day:0,startMinute:540,endMinute:600,pcRank:2,mobileRank:3,maxBid:700,...extra});
function fixture(){
 let time=monday,current=600;const calls=[],finished=[];
 const claim={ruleId,slotId,attemptId,ruleVersion:4,customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',confirmedBid:600,minBid:50,maxBid:1000,maxChange:100,singleWriterAgreement:true,windows:[window()]};
 const store={async claim(){calls.push('claim');return {...claim}},async markSending(x){calls.push('mark');assert.equal(x.window.maxBid,700);return true},async finish(x){calls.push('finish');finished.push(x);return true}};
 const read=async()=>{calls.push('read');return {customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',groupCampaignId:'cmp-1',productGroupId:'grp-1',productType:'SHOPPING_PRODUCT_AD',campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid:current,observedAt:time}};
 const write=async({newBid})=>{calls.push('write');current=newBid;return {status:'accepted'}};
 const quote=(device,position,bid=700)=>({ok:true,kind:'product',targetId:'nad-1',device,deviceEchoed:true,execution:'disabled',position,bid,fetchedAt:time});
 const f={claim,store,read,write,calls,finished,now:()=>time,setTime:t=>{time=t},quote,estimate:async({window:w})=>{assert.equal(w.pcRank,2);assert.equal(w.mobileRank,3);return {pc:quote('PC',2),mobile:quote('MOBILE',3)}}};
 f.run=(opts={})=>createWindowBoundExecutor({enabled:true,store:f.store,read:f.read,estimate:f.estimate,write:f.write,verifyLiveAuthority:async()=>true,verifyEstimateBasis:async()=>true,verifyFinalBidLimit:async()=>true,now:f.now,...opts})({ruleId,slotId,ruleVersion:4});return f;
}
test('final effective bid including adjustments must be proven before intent and again before writer',async()=>{
 const missing=fixture();assert.equal((await missing.run({verifyFinalBidLimit:undefined})).reason,'control_changed');assert.ok(!missing.calls.includes('mark'));assert.ok(!missing.calls.includes('write'));
 const changed=fixture(),phases=[];const result=await changed.run({verifyFinalBidLimit:async x=>{phases.push(x.phase);assert.equal(x.proposedBid,700);assert.equal(x.window.maxBid,700);return x.phase==='before_send'}});
 assert.equal(result.status,'unconfirmed');assert.deepEqual(phases,['before_send','before_write']);assert.ok(changed.calls.includes('mark'));assert.ok(!changed.calls.includes('write'));
});
test('window boundaries use KST and reject overlap, malformed and invalid caps',()=>{
 assert.equal(resolveShoppingWindow([window()],monday,50,1000).maxBid,700);
 assert.equal(resolveShoppingWindow([window()],monday-1,50,1000),null);
 assert.equal(resolveShoppingWindow([window()],monday+3600000,50,1000),null);
 assert.ok(resolveShoppingWindow([window({pcRank:3,mobileRank:4})],monday,50,1000));
 assert.equal(resolveShoppingWindow([window({pcRank:4})],monday,50,1000),null);
 assert.equal(resolveShoppingWindow([window({mobileRank:5})],monday,50,1000),null);
 for(const w of [[window(),window({startMinute:590,endMinute:610})],[window({maxBid:1010})],[window({day:7})],[window({extra:'untrusted'})]])assert.equal(resolveShoppingWindow(w,monday,50,1000),null);
 assert.equal(resolveShoppingWindow([window(),window({startMinute:600,endMinute:660,maxBid:800})],monday+3600000,50,1000).maxBid,800);
});
test('overnight window splits at midnight and closes exactly at 10:00 KST',()=>{
 const windows=[window({day:0,startMinute:1080,endMinute:1440,pcRank:1,mobileRank:1,maxBid:10000}),window({day:1,startMinute:0,endMinute:600,pcRank:1,mobileRank:1,maxBid:10000})];
 for(const [timestamp,active] of [['2026-11-30T17:59:59+09:00',false],['2026-11-30T18:00:00+09:00',true],['2026-12-01T00:00:00+09:00',true],['2026-12-01T09:59:59+09:00',true],['2026-12-01T10:00:00+09:00',false]])assert.equal(Boolean(resolveShoppingWindow(windows,Date.parse(timestamp),50,10000)),active);
});
test('opt-in fallback accepts valid first-above-cap then second under cap, with 50 won maximum step',async()=>{
 const f=fixture();f.claim.windows=[window({pcRank:1,mobileRank:1})];f.claim.maxChange=50;
 f.estimate=async()=>({pc:f.quote('PC',1,710),pcFallback:f.quote('PC',2,700),mobile:f.quote('MOBILE',1,690)});
 let checked;const result=await f.run({rankFallback:true,verifyEstimateBasis:async({quote,evidence})=>{checked={quote,evidence};return true}});
 assert.equal(result.status,'applied');assert.equal(checked.quote.pc.position,2);assert.equal(checked.quote.mobile.position,1);assert.equal(checked.evidence.primaryPc.bid,710);assert.equal((await f.read()).bid,650);
});
test('fallback is opt-in and blocks unavailable, malformed, or above-cap evidence',async()=>{
 for(const [primary,fallback,enabled] of [[710,700,false],[710,710,true],[710,undefined,true],[0,700,true]]){
  const f=fixture();f.claim.windows=[window({pcRank:1,mobileRank:1})];
  f.estimate=async()=>({pc:f.quote('PC',1,primary),pcFallback:fallback===undefined?undefined:f.quote('PC',2,fallback),mobile:f.quote('MOBILE',1,690)});
  assert.equal((await f.run({rankFallback:enabled})).status,'blocked');assert.ok(!f.calls.includes('write'));
 }
});
test('only active window rank and max are bound through durable intent',async()=>{
 const f=fixture();assert.equal((await f.run()).status,'applied');assert.deepEqual(f.calls,['claim','read','read','mark','write','read','finish']);
 const g=fixture();g.estimate=async()=>({pc:g.quote('PC',2,710),mobile:g.quote('MOBILE',3)});assert.equal((await g.run()).status,'blocked');assert.ok(!g.calls.includes('write'));
 for(const invalid of [f=>({pc:f.quote('PC',1),mobile:f.quote('MOBILE',3)}),f=>({pc:{...f.quote('PC',2),targetId:'nad-other'},mobile:f.quote('MOBILE',3)}),f=>({pc:{...f.quote('PC',2),fetchedAt:monday-300001},mobile:f.quote('MOBILE',3)})]){const h=fixture();h.estimate=async()=>invalid(h);assert.equal((await h.run()).status,'blocked');assert.ok(!h.calls.includes('write'))}
});
test('expiry during estimate or before transactional intent prevents write',async()=>{
 const f=fixture();f.estimate=async()=>{f.setTime(monday+3600000);return {pc:f.quote('PC',2),mobile:f.quote('MOBILE',3)}};assert.equal((await f.run()).status,'blocked');assert.ok(!f.calls.includes('mark'));assert.ok(!f.calls.includes('write'));
 const g=fixture();g.store.markSending=async()=>false;assert.equal((await g.run()).reason,'control_changed');assert.ok(!g.calls.includes('write'));
});
test('expiry after intent is conservatively unconfirmed and is never sent',async()=>{
 const f=fixture();f.store.markSending=async()=>{f.calls.push('mark');f.setTime(monday+3600000);return true};
 assert.equal((await f.run()).status,'unconfirmed');assert.ok(!f.calls.includes('write'));assert.equal(f.finished[0].status,'unconfirmed');
});
test('authorization lost after durable intent never calls writer and remains unconfirmed',async()=>{
 const f=fixture(),phases=[];
 const result=await f.run({verifyLiveAuthority:async({phase})=>{phases.push(phase);return phase!=='before_write'}});
 assert.equal(result.status,'unconfirmed');assert.deepEqual(phases,['claim','before_send','before_write']);assert.ok(f.calls.includes('mark'));assert.ok(!f.calls.includes('write'));assert.equal(f.finished[0].status,'unconfirmed');
});
test('writer receives fixed attempt, rule, slot, and active window binding',async()=>{
 const f=fixture();let sent;f.write=async x=>{sent=x;return {status:'accepted'}};
 await f.run();assert.equal(sent.attemptId,attemptId);assert.equal(sent.ruleId,ruleId);assert.equal(sent.slotId,slotId);assert.equal(sent.ruleVersion,4);assert.equal(sent.window.maxBid,700);assert.equal(sent.newBid,700);
});
test('changed rule/slot, pre-existing bid beyond cap, and disabled feature cannot write',async()=>{
 const f=fixture();f.claim.ruleVersion=5;assert.equal((await f.run()).status,'unconfirmed');assert.ok(!f.calls.includes('write'));
 const g=fixture();g.claim.confirmedBid=800;assert.equal((await g.run()).reason,'current_bid_above_cap');assert.deepEqual(g.calls,['claim','finish']);
 // Both a single-step decrease and a multi-step decrease remain blocked:
 // bypassing a configured step or sending above the active cap is unsafe.
 const near=fixture();near.claim.confirmedBid=710;assert.equal((await near.run()).reason,'current_bid_above_cap');assert.deepEqual(near.calls,['claim','finish']);
 const far=fixture();far.claim.confirmedBid=1000;far.claim.maxChange=10;assert.equal((await far.run()).reason,'current_bid_above_cap');assert.deepEqual(far.calls,['claim','finish']);
 const h=fixture();assert.equal((await h.run({enabled:false})).reason,'disabled');assert.deepEqual(h.calls,[]);
 const invalidPc=fixture();invalidPc.claim.windows=[window({pcRank:4})];assert.equal((await invalidPc.run()).status,'blocked');assert.ok(!invalidPc.calls.includes('write'));
});
test('clock reversal inside the same active window blocks the attempt permanently',async()=>{
 const f=fixture();f.setTime(monday+1000);
 f.estimate=async()=>{f.setTime(monday+500);return {pc:f.quote('PC',2),mobile:f.quote('MOBILE',3)}};
 assert.equal((await f.run()).status,'blocked');assert.ok(!f.calls.includes('mark'));assert.ok(!f.calls.includes('write'));
 const g=fixture();g.setTime(monday+1000);g.store.markSending=async()=>{g.calls.push('mark');g.setTime(monday+500);return true};
 assert.equal((await g.run()).status,'unconfirmed');assert.ok(!g.calls.includes('write'));
});
test('live bid is blocked unless the estimate basis is explicitly verified twice',async()=>{
 const f=fixture();assert.equal((await f.run({verifyEstimateBasis:undefined})).status,'blocked');assert.ok(!f.calls.includes('mark'));assert.ok(!f.calls.includes('write'));
 const minimum=fixture();minimum.estimate=async()=>({pc:minimum.quote('PC',2,50),mobile:minimum.quote('MOBILE',3,50)});
 assert.equal((await minimum.run({verifyEstimateBasis:undefined})).status,'blocked');assert.ok(!minimum.calls.includes('mark'));assert.ok(!minimum.calls.includes('write'));
 const g=fixture(),phases=[];const outcome=await g.run({verifyEstimateBasis:async({claim,window,quote,evidence,phase})=>{phases.push(phase);assert.equal(claim.productId,'nad-1');assert.equal(window.maxBid,700);assert.equal(quote.pc.position,2);assert.equal(evidence.pc.device,'PC');return phase==='proposal';}});
 assert.equal(outcome.reason,'control_changed');assert.deepEqual(phases,['proposal','before_send']);assert.ok(!g.calls.includes('write'));
 const h=fixture();h.estimate=async()=>({pc:h.quote('PC',2,50),mobile:h.quote('MOBILE',3,50)});const seen=[];
 const result=await h.run({verifyEstimateBasis:async({quote,phase})=>{seen.push([phase,quote.pc.bid]);return true}});assert.equal(result.status,'applied');assert.deepEqual(seen,[['proposal',50],['before_send',50]]);
});
test('independent live consent and authority must be verified at claim and immediately before send',async()=>{
 const f=fixture();assert.equal((await f.run({verifyLiveAuthority:undefined})).status,'blocked');assert.ok(!f.calls.includes('read'));assert.ok(!f.calls.includes('write'));
 const attack=fixture();const run=createWindowBoundExecutor({enabled:true,store:attack.store,read:attack.read,estimate:attack.estimate,write:attack.write,verifyEstimateBasis:async()=>true,now:attack.now});
 assert.equal((await run({ruleId,slotId,ruleVersion:4,verifyLiveAuthority:true,liveConsent:true})).status,'blocked');assert.ok(!attack.calls.includes('write'));
 const g=fixture(),phases=[];const result=await g.run({verifyLiveAuthority:async({claim,window,phase})=>{phases.push(phase);assert.equal(claim.productId,'nad-1');assert.equal(window.maxBid,700);return phase==='claim';}});
 assert.equal(result.reason,'control_changed');assert.deepEqual(phases,['claim','before_send']);assert.ok(!g.calls.includes('mark'));assert.ok(!g.calls.includes('write'));
});
