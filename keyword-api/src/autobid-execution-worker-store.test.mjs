import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidExecutionWorkerStore} from './autobid-execution-worker-store.mjs';
import {createAutobidExecutionWorkerRuntime} from './autobid-execution-worker-runtime.mjs';
const id='11111111-1111-4111-8111-111111111111';
test('disabled worker stores and runtimes never construct I/O or an authenticated start path',async()=>{
 const store=createAutobidExecutionWorkerStore({pool:{query(){throw Error('must not connect');}}});assert.equal(await store.claim({}),null);assert.equal(await store.recordTarget({}),false);assert.equal(await store.stop({}),null);
 const runtime=createAutobidExecutionWorkerRuntime({providerFactory(){throw Error('must not construct');}});assert.equal(runtime.start(),false);assert.equal(runtime.status(),'disabled');await runtime.stop();
});
test('worker calls one fixed RPC, drops unexpected transition properties and binds final lateness checks',async()=>{
 const calls=[],store=createAutobidExecutionWorkerStore({enabled:true,trustedAdminActorId:id,maxLatenessMs:12345,pool:{query:async input=>{calls.push(input);return {rows:[{value:true}]};}}});
 assert.equal(await store.markSendingWithBudget({ruleId:id,attemptId:id,slotId:id,ruleVersion:0,beforeBid:100,proposedBid:110,windowStartsAtMs:0,windowEndsAtMs:600000,windowMaxBid:200,maxLatenessMs:599999,administrator:true}),true);
 assert.match(calls[0].text,/^SELECT kitsnode_autobid_admin\.worker_action\(/);assert.equal(calls[0].values[0],id);assert.equal(calls[0].values[1],'mark');
 const body=JSON.parse(calls[0].values[2]);assert.equal(body.maxLatenessMs,12345);assert.equal(Object.hasOwn(body,'administrator'),false);assert.equal(calls[0].query_timeout,12000);
 await store.consumeIntent({intentId:id,customerId:'1',targetId:'nad-1',groupId:'grp-1',expectedBid:100,desiredBid:110});assert.equal(JSON.parse(calls[1].values[2]).maxLatenessMs,12345);
});
test('worker errors are generic and missing target budget is never converted to zero',async()=>{
 let payload;const store=createAutobidExecutionWorkerStore({enabled:true,trustedAdminActorId:id,pool:{query:async input=>{payload=JSON.parse(input.values[2]);return {rows:[{value:{ok:true}}]};}}});
 assert.equal(await store.recordTarget({binding:{ruleId:id},observedAtMs:123}),true);assert.equal(Object.hasOwn(payload,'spendWon'),false);
 const broken=createAutobidExecutionWorkerStore({enabled:true,trustedAdminActorId:id,pool:{query:async()=>{throw Error('PRIVATE credentials');}}});await assert.rejects(broken.observe({event:'tick_started'}),error=>error.message==='worker_store_unavailable');
});
test('stopping during an unresolved refresh aborts its scope without executing or rearming a timer',async()=>{
 let timer,clock=0,entered=false,providerReads=0;const actions=[];
 const pool={query:async input=>{const action=input.values[1];actions.push(action);if(action==='observe')return {rows:[{value:{ok:true}}]};if(action==='targets'){entered=true;return new Promise(()=>{});}throw Error('unexpected action');}};
 const runtime=createAutobidExecutionWorkerRuntime({enabled:true,pool,trustedAdminActorId:id,getOperatorCredentials:async()=>({}),fetcher:async()=>{throw Error('no provider');},now:()=>clock,setTimer:fn=>{timer=fn;return 1;},clearTimer:()=>{timer=null;},providerFactory:()=>({read:async()=>{providerReads++;},estimate:async()=>null,verifyEstimateBasis:async()=>false,verifyFinalBidLimit:async()=>false,refreshTarget:async()=>null})});
 assert.equal(runtime.start(),true);clock=600001;timer();for(let i=0;i<20&&!entered;i++)await new Promise(resolve=>setImmediate(resolve));assert.equal(entered,true);await runtime.stop();assert.equal(runtime.status(),'stopped');assert.equal(providerReads,0);assert.equal(actions.includes('claim'),false);
});
test('bounded refresh rotates across ticks and durably reports capacity without starving later targets',async()=>{
 const second='22222222-2222-4222-8222-222222222222',seen=[],events=[];let clock=0,timer;
 const pool={query:async input=>{const action=input.values[1],body=JSON.parse(input.values[2]);let value=null;
  if(action==='observe'){events.push(body.event);value={ok:true};}
  else if(action==='targets'){value={slotMs:body.scheduledAtMs,items:[{ruleId:body.cursor===null?id:second}],nextCursor:body.cursor===null?id:null};}
  else if(action==='record_target')value={ok:true};
  else if(action==='list_due')value={slotMs:body.scheduledAtMs,items:[],nextCursor:null};
  return {rows:[{value}]};}};
 const runtime=createAutobidExecutionWorkerRuntime({enabled:true,pool,trustedAdminActorId:id,maxRefreshTargets:1,getOperatorCredentials:async()=>({}),fetcher:async()=>{throw Error('unused');},now:()=>clock,setTimer:fn=>{timer=fn;return 1;},clearTimer:()=>{timer=null;},providerFactory:()=>({read:async()=>null,estimate:async()=>null,verifyEstimateBasis:async()=>false,verifyFinalBidLimit:async()=>false,refreshTarget:async({binding})=>{seen.push(binding.ruleId);return {binding,observedAtMs:clock};}})});
 assert.equal(runtime.start(),true);clock=600001;timer();for(let i=0;i<40&&events.filter(x=>x.event==='host_tick').length<1;i++)await new Promise(resolve=>setImmediate(resolve));
 clock=1200001;timer();for(let i=0;i<40&&events.filter(x=>x.event==='host_tick').length<2;i++)await new Promise(resolve=>setImmediate(resolve));await runtime.stop();
 assert.deepEqual(seen,[id,second]);assert.equal(events.some(x=>x.reason==='refresh_capacity_limited'),true);
});
