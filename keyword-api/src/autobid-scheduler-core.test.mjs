import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidSchedulerCore,assessAutobidSchedulerHealth} from './autobid-scheduler-core.mjs';
const tick=1800000000000,id=n=>`${String(n).padStart(8,'0')}-1111-4111-8111-111111111111`,item=n=>({ruleId:id(n),ruleVersion:3});
const done=status=>({status,retry:'disabled'});
function fixture(pages=[{slotMs:tick,items:[item(1)],nextCursor:null}],options={}){
 let time=tick+1;const executed=[],observations=[],queries=[];
 const args={enabled:true,store:{listDue:async q=>{queries.push(q);const p=pages.shift();if(p instanceof Error)throw p;return p}},execute:async x=>{executed.push(x);return done('applied')},observe:async x=>{observations.push(x)},now:()=>time,newId:()=>id(999),...options};
 return {args,executed,observations,queries,clock:t=>{time=t},run:()=>createAutobidSchedulerCore(args).run({scheduledAtMs:tick})};
}
test('disabled by default, and late, future or invalid ticks never run',async()=>{
 assert.equal((await createAutobidSchedulerCore().run({scheduledAtMs:tick})).reason,'disabled');
 const f=fixture();f.clock(tick+60000);assert.equal((await f.run()).reason,'missed_tick');assert.equal(f.executed.length,0);assert.equal(f.queries.length,0);assert.equal(f.observations[0].event,'tick_missed');
 f.clock(tick-1);assert.equal((await f.run()).reason,'missed_tick');
 assert.equal((await createAutobidSchedulerCore(f.args).run({scheduledAtMs:tick+1})).reason,'invalid_schedule');
});
test('pages through bounded due targets and isolates failures without leaking rule ids to observations',async()=>{
 const f=fixture([{slotMs:tick,items:[item(1),item(2)],nextCursor:'next'},{slotMs:tick,items:[item(3)],nextCursor:null}],{pageSize:2});
 f.args.execute=async x=>{f.executed.push(x);if(x.ruleId===id(2))throw Error('secret');return done(x.ruleId===id(1)?'applied':'unchanged')};
 const out=await f.run();assert.equal(out.status,'attention');assert.equal(out.reason,'results_need_attention');assert.deepEqual(out.counts,{discovered:3,attempted:3,applied:1,unchanged:1,skipped:0,blocked:0,paused:0,unconfirmed:1,duplicates:0});
 assert.deepEqual(f.queries.map(x=>x.cursor),[null,'next']);assert.equal(f.executed.length,3);assert.ok(f.executed.every(x=>x.expectedSlotMs===tick));assert.equal(JSON.stringify(f.observations).includes(id(1)),false);
});
test('a stale boundary or backwards clock stops later dispatch instead of catching up',async()=>{
 const f=fixture([{slotMs:tick,items:[item(1),item(2)],nextCursor:null}]);f.args.execute=async x=>{f.executed.push(x);f.clock(tick+600000);return done('applied')};
 const out=await f.run();assert.equal(out.reason,'deadline_exceeded');assert.equal(f.executed.length,1);
 const g=fixture([{slotMs:tick,items:[item(1),item(2)],nextCursor:null}]);g.args.execute=async x=>{g.executed.push(x);g.clock(tick);return done('applied')};assert.equal((await g.run()).reason,'clock_unavailable');assert.equal(g.executed.length,1);
});
test('invalid pages, mismatched DB slot and cursor cycles fail closed',async()=>{
 for(const page of [{slotMs:tick-600000,items:[item(1)],nextCursor:null},{slotMs:tick,items:[{...item(1),customer:'private'}],nextCursor:null},{slotMs:tick,items:[],nextCursor:'next'}]){const f=fixture([page]);assert.equal((await f.run()).reason,'invalid_page');assert.equal(f.executed.length,0)}
 const f=fixture([{slotMs:tick,items:[item(1)],nextCursor:'a'},{slotMs:tick,items:[item(2)],nextCursor:'a'}]);assert.equal((await f.run()).reason,'invalid_page');assert.equal(f.executed.length,1);
});
test('duplicates and capacity overflow are visible, while DB owns durable duplicate claim',async()=>{
 const f=fixture([{slotMs:tick,items:[item(1),item(1)],nextCursor:'next'},{slotMs:tick,items:[item(2)],nextCursor:'more'}],{pageSize:2,maxRules:3});const out=await f.run();assert.equal(out.reason,'capacity_exceeded');assert.equal(out.counts.duplicates,1);assert.equal(f.executed.length,2);
});
test('unknown execution and missing observation never become success',async()=>{
 const f=fixture();f.args.execute=async()=>({status:'applied'});assert.equal((await f.run()).counts.unconfirmed,1);
 const g=fixture();g.args.observe=async()=>{throw Error('unavailable')};const r=await g.run();assert.equal(r.reason,'observation_unavailable');assert.equal(g.executed.length,0);
 const h=fixture();let n=0;h.args.observe=async()=>{if(++n===2)throw Error('unavailable')};assert.equal((await h.run()).reason,'observation_unavailable');assert.equal(h.executed.length,1);
});
test('independent heartbeat reports missing or unverifiable completion',()=>{
 assert.deepEqual(assessAutobidSchedulerHealth({nowMs:tick,lastCompletedAtMs:null}),{status:'attention',reason:'missing_ticks'});
 assert.equal(assessAutobidSchedulerHealth({nowMs:tick,lastCompletedAtMs:tick-1200001}).reason,'missing_ticks');
 assert.equal(assessAutobidSchedulerHealth({nowMs:tick,lastCompletedAtMs:tick+1}).reason,'observation_unavailable');
 assert.equal(assessAutobidSchedulerHealth({nowMs:tick,lastCompletedAtMs:tick-600000,lastStatus:'completed'}).status,'healthy');
 assert.equal(assessAutobidSchedulerHealth({nowMs:tick,lastCompletedAtMs:tick-600000,lastStatus:'attention'}).reason,'last_tick_attention');
 assert.equal(assessAutobidSchedulerHealth({nowMs:tick,lastCompletedAtMs:tick-600000}).reason,'observation_unavailable');
});
