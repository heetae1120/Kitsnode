'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createSessionRenewalHost}=require('../session-renewal-host.cjs'),{createSessionLifecycle}=require('../session-lifecycle.cjs');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222';
function timers(){const values=new Map();let id=0;return {values,setTimeoutFn:(fn,ms)=>{assert.equal(ms,30000);values.set(++id,fn);return id},clearTimeoutFn:key=>values.delete(key)}}
test('renewal runs independently of report collection, only near expiry, and stops owned timer',async()=>{
 let now=0,calls=0;const clock=timers(),host=createSessionRenewalHost({...clock,getSession:()=>({expiresAtMs:300000}),refreshSession:async()=>calls++,now:()=>now});assert.equal(host.start(),true);assert.equal(host.start(),false);assert.equal(clock.values.size,1);await host.tick();assert.equal(calls,0);now=200000;await host.tick();assert.equal(calls,1);host.stop();assert.equal(clock.values.size,0);await host.tick();assert.equal(calls,1);
});
test('overlapping renewals coalesce and late completion after stop cannot re-arm timer',async()=>{
 let release,calls=0;const clock=timers(),host=createSessionRenewalHost({...clock,getSession:()=>null,refreshSession:()=>{calls++;return new Promise(resolve=>release=resolve)}});host.start();const pending=host.tick();await host.tick();assert.equal(calls,1);host.stop();release();await pending;assert.equal(clock.values.size,0);
});
test('ordinary expiry after sleep renews only the same retained provider session and never exposes expired access',async()=>{
 let now=100,renewed=0;const first={actorId,sessionId,token:'FIRST',expiresAtMs:1000};const lifecycle=createSessionLifecycle({enabled:true,now:()=>now,provider:{signIn:async()=>first,renew:async before=>{assert.equal(before.token,'FIRST');renewed++;return {...first,token:'SECOND',expiresAtMs:5000}},revoke:async()=>true}});await lifecycle.login();now=2000;assert.equal(lifecycle.getSession(),null);assert.deepEqual(await lifecycle.login(),{status:'unavailable'});assert.deepEqual(await lifecycle.refresh(),{status:'authenticated',actorId,sessionId});assert.equal(renewed,1);assert.equal(lifecycle.getSession().token,'SECOND');
});
test('clock uncertainty, prior logout, unknown refresh outcome and mismatched renewed identity cannot recover automatically',async()=>{
 for(const kind of ['clock','logout','unknown','mismatch']){let now=100,renewed=0;const first={actorId,sessionId,token:'FIRST',expiresAtMs:1000},lifecycle=createSessionLifecycle({enabled:true,now:()=>now,provider:{signIn:async()=>first,renew:async()=>{renewed++;if(kind==='unknown')throw Error('PRIVATE');return {...first,sessionId:kind==='mismatch'?actorId:sessionId,expiresAtMs:5000}},revoke:async()=>false}});await lifecycle.login();now=kind==='clock'?NaN:2000;lifecycle.getSession();if(kind==='clock')now=3000;if(kind==='logout')await lifecycle.logout();assert.deepEqual(await lifecycle.refresh(),{status:'unavailable'});assert.equal(lifecycle.getSession(),null);assert.equal((await lifecycle.login()).status,'unavailable');assert.equal(renewed,kind==='unknown'||kind==='mismatch'?1:0)}
});
