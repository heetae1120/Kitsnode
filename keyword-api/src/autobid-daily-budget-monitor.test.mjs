import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidDailyBudgetMonitor} from './autobid-daily-budget-monitor.mjs';
import {createAutobidPeriodicCollection} from './autobid-periodic-collection.mjs';
const NOW=Date.parse('2026-12-02T03:00:00Z'),actor={id:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222',generation:'33333333-3333-4333-8333-333333333333',expiresAtMs:NOW+3600000};
const target={connectionId:'44444444-4444-4444-8444-444444444444',productId:'nad-monitor',campaignId:'cmp-monitor',groupId:'grp-monitor'};
const state=(extra={})=>({ok:true,date:'2026-12-02',spendWon:100,observedAtMs:NOW-600001,status:'under_budget',configuredRules:1,stoppedRules:0,...extra});
function fixture(extra={}){const calls=[];let time=NOW,cached=state();const options={enabled:true,now:()=>time,store:{enforceCached:async()=>{calls.push('cached');return cached;},recordObservation:async({result})=>{calls.push('record');cached=state({status:'reached',spendWon:result.spendWon,observedAtMs:NOW,stoppedRules:1});return cached;}},readerForTarget:async()=>({readToday:async()=>{calls.push('provider');return {status:'observed',spendWon:1000};}}),...extra};const monitor=createAutobidDailyBudgetMonitor(options);return {calls,options,setState:x=>cached=x,setTime:x=>time=x,check:value=>monitor.check({actor,target,refresh:async()=>{calls.push('refresh');return true;},...value})};}
test('daily budget monitor default OFF touches no dependency',async()=>assert.deepEqual(await createAutobidDailyBudgetMonitor().check(),{ok:false,reason:'disabled'}));
test('fresh reported cost flows through authenticated store stop and reuses recent same-day state',async()=>{const f=fixture(),first=await f.check();assert.equal(first.state.status,'reached');assert.equal(first.state.stoppedRules,1);assert.deepEqual(f.calls,['cached','refresh','provider','record']);f.calls.length=0;assert.equal((await f.check()).worked,false);assert.deepEqual(f.calls,['cached']);});
test('no rule, zero budget and recent cache avoid all provider and credential loading',async()=>{for(const value of [state({status:'not_configured',configuredRules:0}),state({status:'reached',budgetWon:0,spendWon:null,observedAtMs:null}),state({observedAtMs:NOW-1})]){const f=fixture();f.setState(value);assert.equal((await f.check()).worked,false);assert.deepEqual(f.calls,['cached']);}});
test('network or proof failure uses same-day cache and never invents zero for an absent amount',async()=>{
 for(const missing of [false,true]){const f=fixture({readerForTarget:async()=>({readToday:async()=>({status:'unavailable',reason:'network_error'})})});if(missing)f.setState(state({status:'unavailable',spendWon:null,observedAtMs:null}));const value=await f.check();assert.equal(value.fallback,true);assert.equal(value.state.spendWon,missing?null:100);assert.equal(f.calls.includes('record'),false);}
 const f=fixture();assert.equal((await f.check({refresh:async()=>false})).fallback,true);assert.deepEqual(f.calls,['cached','cached']);
});
test('revoked permissions, cancellation, midnight and provider errors cannot save an observation',async()=>{
 const denied=fixture({readerForTarget:async()=>({readToday:async()=>({status:'unavailable',reason:'access_denied'})})});assert.equal((await denied.check()).reason,'access_denied');
 const limited=fixture();assert.equal((await limited.check({refresh:async()=>({reason:'rate_limited'})})).reason,'rate_limited');
 const rejected=fixture();assert.equal((await rejected.check({refresh:async()=>({reason:'access_denied'})})).reason,'access_denied');assert.deepEqual(rejected.calls,['cached']);
 const f=fixture({readerForTarget:async()=>({readToday:async()=>{f.setTime(NOW+86400000);return {status:'observed',spendWon:1000};}})});assert.equal((await f.check()).reason,'cancelled');assert.equal(f.calls.includes('record'),false);
 const controller=new AbortController();controller.abort();assert.equal((await fixture().check({signal:controller.signal})).reason,'cancelled');
});
test('budget checks run even when hourly reports are not due and share refreshed hierarchy when both are due',async()=>{
 let hourly=false;const calls=[];
 const service=createAutobidPeriodicCollection({enabled:true,now:()=>NOW,verifySession:async()=>actor,listTargets:async()=>({ok:true,targets:[target]}),acquireLease:async()=>({release:async()=>{}}),
 isDue:async()=>({ok:true,due:hourly}),refreshTarget:async()=>{calls.push('refresh');return true;},checkBudget:async({refresh})=>{calls.push('budget');await refresh();return {ok:true,worked:true,refreshed:true};},collect:async()=>{calls.push('hourly');return {ok:true,status:'completed',completedTargets:1,storedDays:7};}});
 assert.equal((await service.tick({token:'MAIN'})).status,'completed');assert.deepEqual(calls,['budget','refresh']);calls.length=0;hourly=true;assert.equal((await service.tick({token:'MAIN'})).completedTargets,1);assert.deepEqual(calls,['budget','refresh','hourly']);await service.close();
});
test('mixed daily-only and hourly-only work shares a five-target provider limit',async()=>{
 const targets=Array.from({length:9},(_,i)=>({...target,productId:`nad-${i}`})),calls=[];
 const service=createAutobidPeriodicCollection({enabled:true,now:()=>NOW,verifySession:async()=>actor,listTargets:async()=>({ok:true,targets}),acquireLease:async()=>({release:async()=>{}}),
  checkBudget:async({target:t})=>{const worked=Number(t.productId.slice(4))<4;if(worked)calls.push(t.productId);return {ok:true,worked,refreshed:worked};},isDue:async({target:t})=>({ok:true,due:Number(t.productId.slice(4))>=4}),refreshTarget:async()=>true,
  collect:async({targets:[t]})=>{calls.push(t.productId);return {ok:true,status:'completed',completedTargets:1,storedDays:7};}});
 assert.equal((await service.tick({token:'MAIN'})).completedTargets,1);assert.equal(new Set(calls).size,5);assert.equal(calls.length,5);await service.close();
});
test('a failed fifth catalog refresh still consumes the shared provider target limit',async()=>{
 const targets=Array.from({length:9},(_,i)=>({...target,productId:`nad-${i}`})),calls=[];
 const service=createAutobidPeriodicCollection({enabled:true,now:()=>NOW,verifySession:async()=>actor,listTargets:async()=>({ok:true,targets}),acquireLease:async()=>({release:async()=>{}}),
  checkBudget:async({target:t})=>{const worked=Number(t.productId.slice(4))<4;if(worked)calls.push(t.productId);return {ok:true,worked,refreshed:worked};},isDue:async({target:t})=>({ok:true,due:Number(t.productId.slice(4))>=4}),refreshTarget:async({target:t})=>{calls.push(t.productId);return false;},collect:async()=>{throw Error('must not collect');}});
 const result=await service.tick({token:'MAIN'});assert.equal(result.failedTargets,1);assert.equal(calls.length,5);await service.close();
});
