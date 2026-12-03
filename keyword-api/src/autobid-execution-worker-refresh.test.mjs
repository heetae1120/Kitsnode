import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidExecutionWorkerRuntime} from './autobid-execution-worker-runtime.mjs';
const ids=[1,2,3].map(n=>`${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`);
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture({ruleIds=ids.slice(0,2),capacity=2,pageSize=100,targetsReply,onRefresh}={}){
 let clock=0,timer=null,serial=0;const events=[],queries=[],reads=[],records=[],claims=[];
 const page=(body)=>{const rows=ruleIds.filter(id=>body.cursor===null||id>body.cursor).slice(0,body.limit);return {slotMs:body.scheduledAtMs,items:rows.map(ruleId=>({ruleId})),nextCursor:rows.length===body.limit?rows.at(-1):null};};
 const pool={async query(input){const action=input.values[1],body=JSON.parse(input.values[2]);queries.push({action,body});let value;
  if(action==='observe'){events.push(body.event);value={ok:true};}
  else if(action==='targets')value=targetsReply?await targetsReply(body,page):page(body);
  else if(action==='record_target'){records.push({ruleId:body.binding.ruleId,slotMs:Math.floor(clock/600000)*600000});value={ok:true};}
  else if(action==='list_due'){const found=page(body);value={...found,items:found.items.map(x=>({...x,ruleVersion:0}))};}
  else if(action==='claim'){claims.push({ruleId:body.ruleId,slotMs:body.expectedSlotMs});value=null;}
  else throw Error('unexpected_rpc');return {rows:[{value}]};
 }};
 const runtime=createAutobidExecutionWorkerRuntime({enabled:true,pool,trustedAdminActorId:ids[0],maxRefreshTargets:capacity,pageSize,getOperatorCredentials:async()=>({}),fetcher:async()=>{throw Error('no_external_transport');},now:()=>clock,setTimer:fn=>{timer={fn,id:++serial};return serial;},clearTimer:id=>{if(timer?.id===id)timer=null;},providerFactory:()=>({read:async()=>{throw Error('no_claim_no_read');},estimate:async()=>null,verifyEstimateBasis:async()=>false,verifyFinalBidLimit:async()=>false,async refreshTarget({binding}){reads.push({ruleId:binding.ruleId,slotMs:Math.floor(clock/600000)*600000});await onRefresh?.({binding,setClock:value=>{clock=value;},clock});return {binding,observedAtMs:clock};}})});
 return {runtime,events,queries,reads,records,claims,async fire(slot){const target=events.filter(x=>x.event==='host_tick').length+1;clock=slot+1;assert.ok(timer,'next slot must remain scheduled');const fire=timer.fn;timer=null;fire();for(let i=0;i<200&&events.filter(x=>x.event==='host_tick').length<target;i++)await flush();assert.equal(events.filter(x=>x.event==='host_tick').length,target);await flush();}};
}
test('exactly two targets at capacity two refresh and claim once each in consecutive slots, including an empty continuation tail',async()=>{
 const f=fixture();assert.equal(f.runtime.start(),true);try{await f.fire(600000);await f.fire(1200000);
  assert.deepEqual(f.reads.map(x=>x.ruleId),[ids[0],ids[1],ids[0],ids[1]]);
  assert.deepEqual(f.claims.map(x=>x.ruleId),[ids[0],ids[1],ids[0],ids[1]]);
  assert.equal(new Set(f.reads.map(x=>`${x.slotMs}:${x.ruleId}`)).size,4);assert.equal(new Set(f.claims.map(x=>`${x.slotMs}:${x.ruleId}`)).size,4);
  const second=f.queries.filter(x=>x.action==='targets'&&x.body.scheduledAtMs===1200000);assert.deepEqual(second.map(x=>x.body.cursor),[ids[1],null]);assert.ok(second.every(x=>x.body.limit===2));
 }finally{await f.runtime.stop();}
});
test('same-slot pagination and the per-slot target cap remain bounded without duplicate refresh or claim',async()=>{
 const f=fixture({ruleIds:ids,capacity:2,pageSize:1});f.runtime.start();try{await f.fire(600000);await f.fire(1200000);
  assert.deepEqual(f.reads.map(x=>x.ruleId),[ids[0],ids[1],ids[2]]);for(const slot of [600000,1200000])assert.ok(f.reads.filter(x=>x.slotMs===slot).length<=2);
  assert.equal(new Set(f.reads.map(x=>`${x.slotMs}:${x.ruleId}`)).size,f.reads.length);assert.equal(new Set(f.claims.map(x=>`${x.slotMs}:${x.ruleId}`)).size,f.claims.length);
  assert.equal(f.events.some(x=>x.reason==='refresh_capacity_limited'),true);
 }finally{await f.runtime.stop();}
});
test('a tail response consuming the slot deadline never starts wraparound provider work',async()=>{
 let setClock;const g=fixture({onRefresh:input=>{setClock=input.setClock;},targetsReply:(body,page)=>{if(body.scheduledAtMs===1200000&&body.cursor!==null)setClock(1260001);return page(body);}});
 g.runtime.start();try{await g.fire(600000);await g.fire(1200000);assert.equal(g.reads.filter(x=>x.slotMs===1200000).length,0);assert.equal(g.claims.filter(x=>x.slotMs===1200000).length,0);assert.equal(g.queries.filter(x=>x.action==='targets'&&x.body.scheduledAtMs===1200000).length,1);}finally{await g.runtime.stop();}
});
test('a partial refresh exceeding the deadline cannot claim or refresh another target',async()=>{
 const f=fixture({onRefresh:({setClock,clock})=>setClock(clock+60000)});f.runtime.start();try{await f.fire(600000);assert.equal(f.reads.length,1);assert.equal(f.records.length,0);assert.equal(f.claims.length,0);}finally{await f.runtime.stop();}
});
test('invalid or repeated continuation cursors fail closed and never wrap around an error',async()=>{
 for(const mode of ['malformed','repeated','throw']){const f=fixture({targetsReply:(body,page)=>{if(body.scheduledAtMs===1200000){if(mode==='throw')throw Error('synthetic_rpc_failure');return {slotMs:body.scheduledAtMs,items:[],nextCursor:mode==='malformed'?'invalid':body.cursor};}return page(body);}});f.runtime.start();try{await f.fire(600000);await f.fire(1200000);assert.equal(f.reads.length,2);assert.equal(f.claims.length,2);assert.equal(f.queries.filter(x=>x.action==='targets'&&x.body.scheduledAtMs===1200000).length,1);}finally{await f.runtime.stop();}}
});
test('a duplicate binding in a target page cannot refresh or claim the same rule twice',async()=>{
 const f=fixture({targetsReply:body=>({slotMs:body.scheduledAtMs,items:[{ruleId:ids[0]},{ruleId:ids[0]}],nextCursor:null})});f.runtime.start();try{await f.fire(600000);assert.equal(f.reads.length,1);assert.equal(f.claims.length,0);}finally{await f.runtime.stop();}
});
test('wraparound is performed at most once when the remaining rules have all disappeared',async()=>{
 const f=fixture({targetsReply:(body,page)=>body.scheduledAtMs===1200000?{slotMs:body.scheduledAtMs,items:[],nextCursor:null}:page(body)});f.runtime.start();try{await f.fire(600000);await f.fire(1200000);assert.deepEqual(f.queries.filter(x=>x.action==='targets'&&x.body.scheduledAtMs===1200000).map(x=>x.body.cursor),[ids[1],null]);assert.equal(f.reads.length,2);assert.equal(f.claims.length,2);}finally{await f.runtime.stop();}
});
