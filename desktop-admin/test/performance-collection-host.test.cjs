'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createPerformanceCollectionHost}=require('../performance-collection-host.cjs');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222';
const NOW=Date.parse('2026-12-02T03:00:00Z');
const complete=()=>Response.json({ok:true,status:'completed',attemptedTargets:1,completedTargets:1,failedTargets:0,storedDays:7});
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(extra={}){
 let time=NOW,sequence=0,current={actorId,sessionId,token:'MAIN-SECRET',expiresAtMs:NOW+3600000},notify,sessionReads=0,subscriptions=0;
 const timers=new Map(),history=new Map(),calls=[];
 const options={enabled:true,serverOrigin:'https://api.example.invalid',requestOrigin:'https://desktop.example.invalid',now:()=>time,getSession:async()=>{sessionReads++;return current?{...current}:null;},subscribeSession:listener=>{notify=listener;subscriptions++;return()=>subscriptions--;},transport:async(url,init)=>{calls.push([url,init]);return complete();},
  setTimer:(callback,delay)=>{const id=++sequence;timers.set(id,{callback,delay});history.set(id,{callback,delay});return id;},clearTimer:id=>timers.delete(id),...extra};
 const host=createPerformanceCollectionHost(options);
 const fire=async id=>{const value=timers.get(id);assert.ok(value,`missing timer ${id}`);timers.delete(id);value.callback();await flush();};
 const fireDelay=async delay=>{const match=[...timers].find(([,value])=>value.delay===delay);assert.ok(match,`missing delay ${delay}`);await fire(match[0]);};
 return {host,options,timers,history,calls,fire,fireDelay,setTime:value=>time=value,setSession:value=>current=value,notify:()=>notify(),get subscriptions(){return subscriptions;},get sessionReads(){return sessionReads;}};
}
test('collection host is inert until explicit start and disabled construction touches no dependency',async()=>{
 const disabled=createPerformanceCollectionHost();assert.equal(disabled.start(),false);assert.deepEqual(disabled.status(),{state:'disabled',busy:false});disabled.stop();
 const f=fixture();assert.equal(f.subscriptions,0);assert.equal(f.timers.size,0);assert.equal(f.calls.length,0);assert.equal(f.sessionReads,0);
 assert.equal(f.host.start(),true);assert.equal(f.host.start(),false);assert.equal(f.subscriptions,1);assert.equal(f.calls.length,0);
 await f.fireDelay(0);assert.equal(f.calls.length,1);assert.equal(f.sessionReads,2);assert.deepEqual(f.host.status(),{state:'waiting',busy:false});
 assert.equal(f.calls[0][0],'https://api.example.invalid/api/admin/performance-collection');const init=f.calls[0][1];assert.equal(init.method,'POST');assert.deepEqual(JSON.parse(init.body),{action:'tick'});assert.equal(init.headers.authorization,'Bearer MAIN-SECRET');assert.equal(init.headers.origin,'https://desktop.example.invalid');assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');assert.equal([...f.timers.values()][0].delay,60000);assert.equal(JSON.stringify(f.host.status()).includes('MAIN-SECRET'),false);
 f.host.stop();assert.equal(f.timers.size,0);assert.equal(f.subscriptions,0);
});
test('signed out polling performs no network and a successful login is observed on the next heartbeat',async()=>{
 const f=fixture();f.setSession(null);f.host.start();await f.fireDelay(0);assert.equal(f.calls.length,0);
 f.setSession({actorId,sessionId,token:'new.session',expiresAtMs:NOW+3600000});await f.fireDelay(60000);assert.equal(f.calls.length,1);f.host.stop();
});
test('404 pauses this host until an explicit restart',async()=>{
 let requests=0;const f=fixture({transport:async()=>{requests++;return new Response(null,{status:404});}});f.host.start();await f.fireDelay(0);
 assert.deepEqual(f.host.status(),{state:'unsupported',busy:false});assert.equal(f.timers.size,0);f.notify();assert.equal(f.timers.size,0);
 f.host.stop();assert.equal(f.host.start(),true);await f.fireDelay(0);assert.equal(requests,2);f.host.stop();
});
test('server auth denial is not retried with the same session; a changed token permits a later heartbeat',async()=>{
 let requests=0;const f=fixture({transport:async()=>{requests++;return requests===1?new Response(null,{status:401}):complete();}});f.host.start();await f.fireDelay(0);assert.equal(f.host.status().state,'waiting_auth');await f.fireDelay(60000);assert.equal(requests,1);
 f.setSession({actorId,sessionId,token:'new-token',expiresAtMs:NOW+3600000});f.notify();await f.fireDelay(60000);assert.equal(requests,2);assert.equal(f.host.status().state,'waiting');f.host.stop();
});
test('failures use bounded exponential backoff and successful collection resets the delay',async()=>{
 let requests=0;const f=fixture({maxBackoffMs:240000,transport:async()=>{requests++;return requests<4?new Response(null,{status:429}):complete();}});f.host.start();await f.fireDelay(0);assert.equal(f.host.status().state,'attention');await f.fireDelay(120000);await f.fireDelay(240000);await f.fireDelay(240000);assert.equal(requests,4);assert.equal([...f.timers.values()][0].delay,60000);f.host.stop();
});
test('malformed, oversized, secret-bearing and inconsistent summaries are rejected and never exposed',async()=>{
 for(const reply of [()=>Response.json({ok:true,status:'idle',attemptedTargets:0,completedTargets:0,failedTargets:0,storedDays:0,token:'SECRET'}),()=>Response.json({ok:true,status:'completed',attemptedTargets:1,completedTargets:2,failedTargets:0,storedDays:7}),()=>new Response('x'.repeat(16385)),()=>new Response(new Uint8Array([255]))]){
  const f=fixture({transport:async()=>reply()});f.host.start();await f.fireDelay(0);assert.deepEqual(f.host.status(),{state:'attention',busy:false});assert.equal(JSON.stringify(f.host.status()).includes('SECRET'),false);f.host.stop();
 }
});
test('logout aborts an unresolved request and holds the worker lease until its actual completion',async()=>{
 let settle,signal,requests=0;const held=new Promise(resolve=>settle=resolve),f=fixture({transport:async(_url,init)=>{requests++;signal=init.signal;return held;}});f.host.start();await f.fireDelay(0);assert.equal(f.host.status().busy,true);
 f.setSession(null);f.notify();assert.equal(signal.aborted,true);assert.equal(f.timers.size,1); // Only the unresolved request deadline remains.
 f.host.stop();assert.equal(f.host.start(),false);assert.equal(requests,1);settle(complete());await flush();assert.deepEqual(f.host.status(),{state:'stopped',busy:false});assert.equal(f.timers.size,0);assert.equal(f.host.start(),true);await f.fireDelay(0);assert.equal(requests,1);f.host.stop();
});
test('deadline aborts a stalled request without overlapping a second worker or accepting its late result',async()=>{
 let settle,signal,requests=0;const f=fixture({transport:async(_url,init)=>{requests++;signal=init.signal;return new Promise(resolve=>settle=resolve);}});f.host.start();await f.fireDelay(0);await f.fireDelay(60000);assert.equal(signal.aborted,true);assert.deepEqual(f.host.status(),{state:'attention',busy:true});assert.equal(f.timers.size,0);assert.equal(f.host.start(),false);
 settle(complete());await flush();assert.equal(requests,1);assert.deepEqual(f.host.status(),{state:'attention',busy:false});assert.equal([...f.timers.values()][0].delay,120000);f.host.stop();
});
test('close during session lookup prevents any later request and a stale timer cannot run after restart',async()=>{
 let settle;const f=fixture({getSession:()=>new Promise(resolve=>settle=resolve)});f.host.start();const initial=[...f.timers][0];await f.fire(initial[0]);f.host.stop();settle({actorId,sessionId,token:'late',expiresAtMs:NOW+3600000});await flush();assert.equal(f.calls.length,0);assert.equal(f.timers.size,0);f.host.start();initial[1].callback();await flush();assert.equal(f.host.status().busy,false);f.host.stop();
});
test('session changes without notifications fence completion and backwards clocks stop future work',async()=>{
 let settle;const f=fixture({transport:async()=>new Promise(resolve=>settle=resolve)});f.host.start();await f.fireDelay(0);f.setSession({actorId,sessionId,token:'replacement',expiresAtMs:NOW+3600000});settle(complete());await flush();assert.equal(f.host.status().state,'waiting');f.setTime(NOW-1);await f.fireDelay(60000);assert.deepEqual(f.host.status(),{state:'attention',busy:false});assert.equal(f.timers.size,0);f.host.stop();
});
test('invalid configuration and broken schedulers do not leave a subscription or request behind',()=>{
 assert.throws(()=>createPerformanceCollectionHost({enabled:true}),/invalid_configuration/);
 const f=fixture({setTimer(){throw Error('PRIVATE');}});assert.equal(f.host.start(),false);assert.deepEqual(f.host.status(),{state:'attention',busy:false});f.host.stop();assert.equal(f.subscriptions,0);assert.equal(f.calls.length,0);
});
test('a valid near-expiry session renews before collection and the old bearer is never sent',async()=>{
 let renewals=0,f;f=fixture({refreshSession:async()=>{renewals++;f.notify();f.setSession({actorId,sessionId,token:'RENEWED',expiresAtMs:NOW+3600000});return {status:'authenticated',actorId,sessionId};}});
 f.setSession({actorId,sessionId,token:'OLD',expiresAtMs:NOW+90000});f.host.start();await f.fireDelay(0);assert.equal(renewals,1);assert.equal(f.calls.length,0);assert.equal(f.host.status().state,'waiting');
 await f.fireDelay(60000);assert.equal(f.calls.length,1);assert.equal(f.calls[0][1].headers.authorization,'Bearer RENEWED');assert.equal(renewals,1);f.host.stop();
});
test('expired sessions are never renewed and a failed or insufficient renewal is not retried forever',async()=>{
 for(const mode of ['expired','failed','insufficient']){
  let renewals=0;const f=fixture({refreshSession:async()=>{renewals++;return {status:mode==='insufficient'?'authenticated':'unavailable'};}});
  f.setSession({actorId,sessionId,token:'OLD',expiresAtMs:mode==='expired'?NOW:NOW+90000});f.host.start();await f.fireDelay(0);await f.fireDelay(60000);
  assert.equal(renewals,mode==='expired'?0:1);assert.equal(f.calls.length,0);f.host.stop();
 }
});
test('a late failed renewal cannot block a different login that replaced the old session',async()=>{
 let settle,f;f=fixture({refreshSession:()=>{f.notify();return new Promise(resolve=>settle=resolve);}});f.setSession({actorId,sessionId,token:'OLD',expiresAtMs:NOW+90000});f.host.start();await f.fireDelay(0);assert.equal(f.host.status().busy,true);
 f.setSession(null);f.notify();f.setSession({actorId,sessionId:'33333333-3333-4333-8333-333333333333',token:'NEW-LOGIN',expiresAtMs:NOW+3600000});f.notify();settle({status:'unavailable'});await flush();assert.equal(f.calls.length,0);await f.fireDelay(60000);assert.equal(f.calls.length,1);assert.equal(f.calls[0][1].headers.authorization,'Bearer NEW-LOGIN');f.host.stop();
});
