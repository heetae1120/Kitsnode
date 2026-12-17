import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAutobidProfilePreflight} from './autobid-profile-preflight.mjs';
function fixture(){
 const now=Date.parse('2026-12-15T05:00:00Z'),actor={id:randomUUID(),sessionId:randomUUID(),expiresAtMs:now+600000},scope={connectionId:randomUUID(),campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};
 const settings={minBid:50,maxBid:500,maxChange:50,dailyBudget:10000,windows:[{day:1,startMinute:840,endMinute:960,pcRank:2,mobileRank:3,maxBid:500}]};
 const p={id:randomUUID(),revision:1,selected:true,name:'synthetic',settings,representativeKeyword:'synthetic',searchSurface:'shopping',device:'pc',schedule:{mode:'dated',startDate:'2026-12-15',endDate:'2026-12-15',endAction:'stop_ad'}};
 const draft={ok:true,revision:2,generation:randomUUID(),settings},binding={...scope,customerId:'123',authorityGeneration:randomUUID()},authority={reference:'synthetic',termsVersion:'v1',expiresAtMs:now+300000};
 const state={ruleId:randomUUID(),ruleVersion:1,controlVersion:1,running:false,stopReason:null,startAllowed:true,blockReason:'none',settingsFingerprint:'a'.repeat(64),date:'2026-12-15',spendWon:100,observedAtMs:now,dailyBudgetWon:10000,inFlight:false,settings:{minBid:50,maxBid:500,maxChange:50,windows:settings.windows,singleWriterAgreement:true}};
 const observation={binding,bid:100,observedAtMs:now,useGroupBid:false,source:'naver_searchad'},budget={ok:true,date:'2026-12-15',spendWon:100,observedAtMs:now,status:'under_budget'};let reads=0;const actions=[];
 const deps={enabled:true,now:()=>now,rankSourceReady:async()=>true,authorize:async()=>structuredClone(authority),resolveTarget:async()=>structuredClone(binding),profiles:{call:async x=>{actions.push(x.input.action);assert.equal(x.input.action,'read');reads++;return {ok:true,item:structuredClone(p)};}},drafts:{read:async()=>structuredClone(draft)},readContext:async()=>({draftRevision:draft.revision,draftGeneration:draft.generation,binding:structuredClone(binding)}),readObservation:async()=>structuredClone(observation),readBudget:async()=>structuredClone(budget),readControl:async()=>structuredClone(state)};
 return {deps,actor,input:{...scope,profileId:p.id,expectedProfileRevision:1},p,draft,binding,authority,state,observation,budget,actions,run:()=>createAutobidProfilePreflight(deps)({actor,input:{...scope,profileId:p.id,expectedProfileRevision:1}})};
}
test('read-only preflight checks exact snapshots without any writer dependency or private proof output',async()=>{const f=fixture(),result=await f.run();assert.equal(result.ok,true);assert.equal(result.mode,'read_only');assert.deepEqual(f.actions,['read','read']);assert.deepEqual(Object.keys(result).sort(),['ok','mode','profileId','profileRevision','checkedAtMs','individualBidSetupRequired'].sort());});
test('rank, authority, target, changed profile and unapplied settings block before advertising',async()=>{for(const [change,reason] of [[f=>f.deps.rankSourceReady=async()=>false,'rank_source_not_ready'],[f=>f.authority.expiresAtMs=0,'permission_required'],[f=>f.binding.groupId='grp-other','target_unavailable'],[f=>f.p.revision++,'profile_changed'],[f=>f.draft.settings={...f.draft.settings,maxBid:600},'profile_not_applied']]){const f=fixture();change(f);assert.equal((await f.run()).reason,reason);assert.ok(f.actions.every(x=>x==='read'));}});
test('running, in-flight and unresolved or stale spending cannot pass',async()=>{for(const [change,reason] of [[f=>{f.state.running=true;f.state.startAllowed=false;f.state.blockReason='already_running';},'group_busy'],[f=>f.state.inFlight=true,'group_busy'],[f=>{f.state.blockReason='unresolved_attempt';f.state.startAllowed=false;},'unresolved_attempt'],[f=>f.budget.observedAtMs-=60001,'budget_unavailable'],[f=>f.budget.spendWon=10000,'budget_reached'],[f=>f.observation.observedAtMs-=60001,'target_unavailable']]){const f=fixture();change(f);assert.equal((await f.run()).reason,reason);}});
test('legitimate first setup need not already have an approved rule and group-bid conversion is only reported',async()=>{const f=fixture();Object.assign(f.state,{ruleId:null,ruleVersion:null,controlVersion:null,settingsFingerprint:null,settings:null,dailyBudgetWon:null,running:false,inFlight:false,startAllowed:false,blockReason:'not_configured'});f.observation.useGroupBid=true;assert.equal((await f.run()).individualBidSetupRequired,true);});
test('late profile, authority and control changes invalidate a passing preliminary observation',async()=>{for(const [field,reason] of [['profile','profile_changed'],['authority','authority_changed'],['control','control_changed']]){const f=fixture();const read=f.deps.readBudget;f.deps.readBudget=async()=>{const result=await read();if(field==='profile')f.p.revision++;if(field==='authority')f.authority.reference='changed';if(field==='control')f.state.controlVersion++;return result;};assert.equal((await f.run()).reason,reason);}});
test('cancellation, expiration, backwards clock and malformed inputs fail closed without leaking errors',async()=>{const f=fixture(),check=createAutobidProfilePreflight(f.deps),controller=new AbortController();controller.abort();assert.equal((await check({actor:f.actor,input:f.input,signal:controller.signal})).reason,'cancelled');assert.equal((await check({actor:{...f.actor,expiresAtMs:0},input:f.input})).reason,'authority_changed');assert.equal((await check({actor:f.actor,input:{...f.input,target:'ad'}})).reason,'invalid_input');let time=Date.now();f.deps.now=()=>time--;assert.equal((await createAutobidProfilePreflight(f.deps)({actor:{...f.actor,expiresAtMs:Date.now()+60000},input:f.input})).reason,'clock_unavailable');f.deps.now=()=>Date.parse('2026-12-15T05:00:00Z');f.deps.rankSourceReady=async()=>{throw Error('secret');};assert.deepEqual(await createAutobidProfilePreflight(f.deps)({actor:f.actor,input:f.input}),{ok:false,reason:'preflight_unavailable'});});

test('slow final reads cannot outlive authority or observation and spending freshness',async()=>{
 for(const [mode,reason] of [['authority','authority_changed'],['observation','target_unavailable'],['budget','budget_unavailable']]){const f=fixture();let time=f.deps.now();const initial=time;f.deps.now=()=>time;if(mode==='authority')f.authority.expiresAtMs=initial+1;if(mode==='budget')f.budget.observedAtMs=initial-59999;const read=f.deps.profiles.call;let calls=0;f.deps.profiles.call=async x=>{if(++calls===2)time+=mode==='observation'?60001:2;return read(x);};assert.equal((await f.run()).reason,reason,mode);}
});

test('independent snapshot and provider reads overlap while final validation remains mandatory',async()=>{
 const f=fixture(),entered=[];let release;const wait=new Promise(r=>release=r);
 for(const [owner,key] of [[f.deps.profiles,'call'],[f.deps.drafts,'read'],[f.deps,'readControl'],[f.deps,'readContext']]){const original=owner[key];owner[key]=async(...args)=>{entered.push(key);await wait;return original(...args);};}
 let providerRelease;const providerWait=new Promise(r=>providerRelease=r),providers=[];
 for(const key of ['readObservation','readBudget']){const original=f.deps[key];f.deps[key]=async(...args)=>{providers.push(key);await providerWait;return original(...args);};}
 const work=f.run();await new Promise(r=>setImmediate(r));assert.equal(entered.length,4);assert.equal(providers.length,0);release();
 await new Promise(r=>setImmediate(r));assert.deepEqual(providers,['readObservation','readBudget']);
 f.authority.reference='changed';providerRelease();assert.equal((await work).reason,'authority_changed');assert.deepEqual(f.actions,['read','read']);
});

test('invalid authority or scope cannot launch parallel snapshot or provider reads',async()=>{
 for(const mode of ['authority','target']){const f=fixture();if(mode==='authority')f.authority.expiresAtMs=0;else f.binding.groupId='grp-other';
  for(const key of ['readContext','readControl','readObservation','readBudget'])f.deps[key]=async()=>{throw Error('must not read');};
  assert.equal((await f.run()).reason,mode==='authority'?'permission_required':'target_unavailable');assert.deepEqual(f.actions,[]);
 }
});

test('future registration skips unknown, stale or reached daily spend; due start still reads and enforces it',async()=>{
 for(const reason of ['budget_unavailable','budget_reached']){
  const f=fixture();f.p.settings.windows[0].startMinute=900;
  Object.assign(f.state,{startAllowed:false,blockReason:reason,spendWon:null,observedAtMs:null});
  let reads=0;f.deps.readBudget=async()=>{reads++;return null;};
  assert.equal((await f.run()).ok,true);assert.equal(reads,0);
  f.p.settings.windows[0].startMinute=840;
  assert.equal((await f.run()).reason,'budget_unavailable');assert.equal(reads,1);
 }
});

test('registration crossing into its start window must recheck rather than bypass spend',async()=>{
 const f=fixture();f.p.settings.windows[0].startMinute=841;
 let time=f.deps.now();f.deps.now=()=>time;
 const read=f.deps.profiles.call;let calls=0;
 f.deps.profiles.call=async x=>{const value=await read(x);if(++calls===2)time+=60000;return value;};
 f.deps.readBudget=async()=>{throw Error('registration must not request spend');};
 assert.equal((await f.run()).reason,'budget_unavailable');
});
