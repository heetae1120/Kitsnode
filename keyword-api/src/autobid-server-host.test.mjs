import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidServerHost} from './autobid-server-host.mjs';
import {createAutobidSchedulerCore} from './autobid-scheduler-core.mjs';

const slot = 1_800_000_000_000;
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture(overrides = {}) {
 let time = slot + 1, next = 0; const timers = new Map(), calls = [], events = [];
 const args = {enabled:true, now:()=>time, setTimer:(fn, delay)=>{const id=++next;timers.set(id,{fn,delay});return id}, clearTimer:id=>timers.delete(id), scheduler:{run:async args=>{calls.push(args);return {status:'completed',reason:'complete'}}}, observe:async event=>{events.push(event);return {ok:true}}, ...overrides};
 const host = createAutobidServerHost(args);
 return {host,calls,events,timers,setTime:t=>{time=t},fire:async()=>{const [id, item] = timers.entries().next().value;timers.delete(id);item.fn();await flush()}, getDelay:()=>timers.values().next().value?.delay};
}
test('disabled by default and validates injected dependencies',()=>{
 let calls=0;const h=createAutobidServerHost({scheduler:{run:()=>calls++}});assert.equal(h.start(),false);assert.equal(h.status(),'disabled');assert.equal(calls,0);
 assert.throws(()=>createAutobidServerHost({enabled:true}),/invalid_dependencies/);
});
test('runs only at next ten-minute boundaries and never backfills after sleep',async()=>{
 const f=fixture();assert.equal(f.host.start(),true);assert.equal(f.getDelay(),599_999);assert.equal(f.host.start(),false);
 f.setTime(slot+1_800_000+10);await f.fire();assert.deepEqual(f.calls,[{scheduledAtMs:slot+600_000}]);assert.deepEqual(f.events[0],{event:'host_ticks_missed',fromScheduledAtMs:slot+1_200_000,toScheduledAtMs:slot+1_800_000,count:2});assert.equal(f.events[1].scheduledAtMs,slot+600_000);assert.equal(f.getDelay(),599_990);
 f.setTime(slot+2_400_000);await f.fire();assert.deepEqual(f.calls.map(c=>c.scheduledAtMs),[slot+600_000,slot+2_400_000]);await f.host.stop();assert.equal(f.timers.size,0);
});
test('does not overlap ticks and stop waits for outstanding work',async()=>{
 let resolve;const wait=new Promise(r=>resolve=r);const f=fixture({scheduler:{run:()=>wait}});f.host.start();f.setTime(slot+600_000);await f.fire();assert.equal(f.timers.size,0);
 let stopped=false;const stopping=f.host.stop().then(()=>{stopped=true});await flush();assert.equal(stopped,false);resolve({status:'completed',reason:'complete'});await stopping;await flush();assert.equal(f.host.status(),'stopped');assert.equal(f.timers.size,0);assert.equal(f.events.length,0);
});
test('concurrent stop callers all wait for the same outstanding work',async()=>{
 let resolve;const wait=new Promise(r=>resolve=r);const f=fixture({scheduler:{run:()=>wait}});f.host.start();f.setTime(slot+600_000);await f.fire();
 let completed=0;const first=f.host.stop(),second=f.host.stop();assert.equal(first,second);first.then(()=>completed++);second.then(()=>completed++);await flush();assert.equal(completed,0);
 resolve({status:'completed',reason:'complete'});await Promise.all([first,second]);assert.equal(completed,2);assert.equal(f.host.status(),'stopped');assert.equal(f.timers.size,0);
});
test('clock reversal fails closed while an early timer waits for the same boundary',async()=>{
 const f=fixture();f.host.start();f.setTime(slot);await f.fire();assert.equal(f.host.status(),'attention');assert.equal(f.calls.length,0);assert.equal(f.events[0].reason,'clock_unavailable');
 const g=fixture();g.host.start();g.setTime(slot+599_999);await g.fire();assert.equal(g.host.status(),'running');assert.equal(g.calls.length,0);assert.equal(g.getDelay(),1);
 g.setTime(slot+600_000);await g.fire();assert.deepEqual(g.calls,[{scheduledAtMs:slot+600_000}]);assert.equal(g.getDelay(),600_000);assert.equal(g.events.some(x=>x.event==='host_attention'),false);await g.host.stop();
});

test('repeated early wakes never execute early and stop cancels the pending boundary',async()=>{
 const f=fixture();f.host.start();f.setTime(slot+599_998);await f.fire();assert.equal(f.getDelay(),2);
 f.setTime(slot+599_999);await f.fire();assert.equal(f.getDelay(),1);assert.equal(f.calls.length,0);
 const stale=f.timers.values().next().value.fn;await f.host.stop();f.setTime(slot+600_000);stale();await flush();assert.equal(f.calls.length,0);assert.equal(f.timers.size,0);
});
test('invalid scheduler response, exceptions and missing observation stop the host',async()=>{
 for(const overrides of [{scheduler:{run:async()=>({status:'applied'})}},{scheduler:{run:async()=>{throw Error('secret')}}},{observe:async()=>{throw Error('secret')}}]){
  const f=fixture(overrides);f.host.start();f.setTime(slot+600_000);await f.fire();assert.equal(f.host.status(),'attention');assert.equal(f.timers.size,0);
 }
});
test('stopped host cannot be rearmed by a stale callback or failed running task',async()=>{
 let reject;const wait=new Promise((_,r)=>reject=r);const f=fixture({scheduler:{run:()=>wait}});f.host.start();const stale=f.timers.values().next().value.fn;f.setTime(slot+600_000);await f.fire();const stopped=f.host.stop();reject(Error('unavailable'));await stopped;await flush();stale();await flush();assert.equal(f.host.status(),'stopped');assert.equal(f.timers.size,0);assert.equal(f.host.start(),false);
});
test('real scheduler rejects a delayed wake instead of executing a stale slot',async()=>{
 let time=slot+1, sent=0, pending;const recorded=[];
 const scheduler=createAutobidSchedulerCore({enabled:true,now:()=>time,store:{listDue:async()=>{sent++;throw Error('unexpected')}},execute:async()=>{sent++},observe:async event=>recorded.push(event)});
 const host=createAutobidServerHost({enabled:true,scheduler,now:()=>time,setTimer:fn=>{pending=fn;return 1},clearTimer:()=>{},observe:async event=>{recorded.push(event);return {ok:true}}});
 host.start();time=slot+660_000;pending();await flush();assert.equal(sent,0);assert.ok(recorded.some(x=>x.event==='tick_missed'));assert.ok(recorded.some(x=>x.event==='host_tick'&&x.reason==='missed_tick'));await host.stop();
});
test('reports boundaries passed during a long scheduler run without replay',async()=>{
 let finish;const pending=new Promise(r=>finish=r);const f=fixture({scheduler:{run:()=>pending}});f.host.start();f.setTime(slot+600_000);await f.fire();
 f.setTime(slot+2_400_010);finish({status:'completed',reason:'complete'});await flush();
 assert.deepEqual(f.events.find(x=>x.event==='host_ticks_missed'),{event:'host_ticks_missed',fromScheduledAtMs:slot+1_200_000,toScheduledAtMs:slot+2_400_000,count:3});assert.equal(f.getDelay(),599_990);await f.host.stop();
});
test('failed gap observation stops before stale work and no timer is rearmed',async()=>{
 let calls=0;const f=fixture({scheduler:{run:()=>{calls++;return {status:'completed',reason:'complete'}}},observe:async x=>{if(x.event==='host_ticks_missed')throw Error('storage unavailable');return {ok:true}}});f.host.start();f.setTime(slot+1_800_000);await f.fire();assert.equal(calls,0);assert.equal(f.host.status(),'attention');assert.equal(f.timers.size,0);
});
test('concurrent stop waits for gap observation and prevents dispatch',async()=>{
 let finish,entered;const arrived=new Promise(r=>entered=r),pending=new Promise(r=>finish=r);let calls=0;
 const f=fixture({scheduler:{run:()=>{calls++;return {status:'completed',reason:'complete'}}},observe:async x=>{if(x.event==='host_ticks_missed'){entered();await pending}return {ok:true}}});f.host.start();f.setTime(slot+1_800_000);const firing=f.fire();await arrived;
 let stopped=false;const a=f.host.stop().then(()=>{stopped=true}),b=f.host.stop();await flush();assert.equal(stopped,false);finish();await Promise.all([firing,a,b]);assert.equal(calls,0);assert.equal(f.host.status(),'stopped');assert.equal(f.timers.size,0);
});

test('unacknowledged gap observations fail closed',async()=>{
 for(const result of [undefined,false,{ok:false},{}]){let calls=0;const f=fixture({scheduler:{run:()=>{calls++;return {status:'completed',reason:'complete'}}},observe:async()=>result});f.host.start();f.setTime(slot+1_800_000);await f.fire();assert.equal(f.host.status(),'attention');assert.equal(calls,0);assert.equal(f.timers.size,0)}
});
test('stop waits for asynchronous startup fault observation',async()=>{
 let finish,entered;const arrived=new Promise(r=>entered=r),pending=new Promise(r=>finish=r);
 const host=createAutobidServerHost({enabled:true,now:()=>NaN,scheduler:{run:()=>{throw Error('unexpected')}},observe:async()=>{entered();await pending;return {ok:true}}});
 assert.equal(host.start(),false);await arrived;let done=false;const stopping=host.stop().then(()=>{done=true});await flush();assert.equal(done,false);finish();await stopping;assert.equal(host.status(),'stopped');
});
