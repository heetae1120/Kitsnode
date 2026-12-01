import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidPeriodicCollection} from './autobid-periodic-collection.mjs';
const NOW=Date.parse('2026-12-02T03:00:00Z'),actor={id:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222',generation:'33333333-3333-4333-8333-333333333333',expiresAtMs:NOW+3600000};
const target=i=>({connectionId:'44444444-4444-4444-8444-444444444444',productId:`nad-${i}`,campaignId:'cmp-test',groupId:'grp-test'});
function fixture(extra={}){
 const log=[];let time=NOW,current=actor;const due=new Set(['nad-0']);
 const options={enabled:true,now:()=>time,verifySession:async()=>({...current}),listTargets:async()=>({ok:true,targets:[target(0)]}),isDue:async({target})=>({ok:true,due:due.has(target.productId)}),
  refreshTarget:async value=>{log.push(['refresh',value.target.productId]);return true;},collect:async value=>{log.push(['collect',value.targets[0].productId]);due.delete(value.targets[0].productId);return {ok:true,status:'completed',completedTargets:1,storedDays:7,partialTargets:0};},
  acquireLease:async()=>({release:async()=>log.push(['released'])}),...extra};
 const service=createAutobidPeriodicCollection(options);return {service,log,due,setTime:x=>time=x,setActor:x=>current=x,tick:signal=>service.tick({token:'MAIN-TOKEN',...(signal?{signal}:{})})};
}
test('periodic collection default OFF has no construction or tick I/O',async()=>{assert.deepEqual(await createAutobidPeriodicCollection().tick(),{ok:false,reason:'disabled'});});
test('hourly database due evidence prevents catalog and stats reads on the next heartbeat',async()=>{
 const f=fixture();assert.deepEqual(await f.tick(),{ok:true,status:'completed',attemptedTargets:1,completedTargets:1,failedTargets:0,storedDays:7});
 assert.equal((await f.tick()).status,'idle');assert.deepEqual(f.log,[['refresh','nad-0'],['collect','nad-0'],['released'],['released']]);await f.service.close();assert.equal((await f.tick()).reason,'closed');
});
test('managed targets are snapshotted, deduplicated and bounded with fair batches of five',async()=>{
 const f=fixture({listTargets:async()=>({ok:true,targets:Array.from({length:6},(_,i)=>target(i))})});for(let i=0;i<6;i++)f.due.add(`nad-${i}`);
 assert.equal((await f.tick()).attemptedTargets,5);assert.equal((await f.tick()).attemptedTargets,1);assert.equal(f.log.filter(x=>x[0]==='collect').length,6);
 const invalid=fixture({listTargets:async()=>({ok:true,targets:[target(0),target(0)]})});assert.equal((await invalid.tick()).reason,'unavailable');assert.deepEqual(invalid.log,[['released']]);
});
test('refresh failure has cooldown, provider rate limit stops the batch and creates global backoff',async()=>{
 let reads=0;const f=fixture({refreshTarget:async()=>{reads++;return {reason:'rate_limited'};}});
 assert.equal((await f.tick()).status,'partial');assert.equal((await f.tick()).reason,'rate_limited');assert.equal(reads,1);
 f.setTime(NOW+900001);assert.equal((await f.tick()).status,'partial');assert.equal(reads,2);
 const failed=fixture({refreshTarget:async()=>false});assert.equal((await failed.tick()).failedTargets,1);assert.equal((await failed.tick()).status,'idle');assert.equal(failed.log.some(x=>x[0]==='collect'),false);
});
test('session replacement during hierarchy refresh prevents all stats and returns no identifiers',async()=>{
 const f=fixture({refreshTarget:async()=>{f.setActor({...actor,sessionId:'55555555-5555-4555-8555-555555555555'});return true;}});
 const result=await f.tick();assert.deepEqual(result,{ok:false,reason:'unauthorized'});assert.equal(f.log.some(x=>x[0]==='collect'),false);assert.equal(JSON.stringify(result).includes('nad-'),false);
});
test('a new authority generation does not inherit the previous target failure cooldown',async()=>{
 const f=fixture({refreshTarget:async()=>false});assert.equal((await f.tick()).attemptedTargets,1);assert.equal((await f.tick()).attemptedTargets,0);
 f.setActor({...actor,generation:'66666666-6666-4666-8666-666666666666'});assert.equal((await f.tick()).attemptedTargets,1);
});
test('only one heartbeat runs, close aborts pending work and late provider success cannot start another target',async()=>{
 let finish;const f=fixture({refreshTarget:()=>new Promise(resolve=>finish=resolve)}),pending=f.tick();await new Promise(resolve=>setImmediate(resolve));
 assert.equal((await f.tick()).reason,'busy');const closing=f.service.close();await new Promise(resolve=>setImmediate(resolve));assert.equal(f.log.some(x=>x[0]==='released'),false);finish(true);await closing;assert.equal((await pending).reason,'cancelled');assert.equal(f.log.some(x=>x[0]==='collect'),false);
});
test('cancelled database work keeps the cross-process lease until its actual promise settles',async()=>{
 let finish;const f=fixture({collect:()=>new Promise(resolve=>finish=resolve)}),controller=new AbortController(),pending=f.tick(controller.signal);await new Promise(resolve=>setImmediate(resolve));controller.abort();await new Promise(resolve=>setImmediate(resolve));
 assert.equal((await f.tick()).reason,'busy');assert.equal(f.log.some(x=>x[0]==='released'),false);finish({ok:true,status:'completed',completedTargets:1,storedDays:7});assert.equal((await pending).reason,'cancelled');assert.equal(f.log.filter(x=>x[0]==='released').length,1);
});
test('whole-tick deadline covers Auth and late lease acquisition releases without work',async()=>{
 const auth=fixture({timeoutMs:10,verifySession:()=>new Promise(()=>{})});assert.equal((await auth.tick()).reason,'cancelled');
 let finish;const f=fixture({timeoutMs:10,acquireLease:()=>new Promise(resolve=>finish=resolve)});assert.equal((await f.tick()).reason,'cancelled');let released=0;finish({release:async()=>released++});await new Promise(resolve=>setImmediate(resolve));assert.equal(released,1);assert.equal(f.log.length,0);
});
test('history failure or clock reversal stops without retry and errors contain no raw details',async()=>{
 const f=fixture({collect:async()=>({ok:false,reason:'history_unavailable'})});assert.equal((await f.tick()).status,'partial');assert.equal((await f.tick()).status,'idle');
 f.setTime(NOW-1);assert.deepEqual(await f.tick(),{ok:false,reason:'unavailable'});
 const errors=fixture({listTargets:async()=>{throw Error('PRIVATE-TOKEN');}});assert.deepEqual(await errors.tick(),{ok:false,reason:'unavailable'});
});
