import test from 'node:test';import assert from 'node:assert/strict';import {withStartTiming,timeStartStep} from './autobid-start-timing.mjs';
test('server timings are request-local, whitelist names, count calls and preserve response contract',async()=>{
 let release,entered;const wait=new Promise(r=>release=r),ready=new Promise(r=>entered=r);
 const a=withStartTiming(async()=>{await timeStartStep('cross_db',async()=>{entered();await wait;});await timeStartStep('cross_db',async()=>{});await timeStartStep('PRIVATE',async()=>{});return Response.json({ok:true});});
 const b=withStartTiming(async()=>{await timeStartStep('draft_read',async()=>{});return Response.json({ok:false},{status:409});});
 const first=a({});await ready;const second=await b({});release();const result=await first;
 assert.match(result.headers.get('server-timing'),/^cross_db;dur=[0-9.]+;desc="calls=2"$/);assert.match(second.headers.get('server-timing'),/^draft_read;/);assert.equal(second.status,409);assert.deepEqual(await result.json(),{ok:true});assert.doesNotMatch(result.headers.get('server-timing'),/PRIVATE|draft_read/);
});
test('instrumentation preserves failures and inactive callers do not need a timing context',async()=>{
 const failure=Error('fixture');await assert.rejects(timeStartStep('cross_db',async()=>{throw failure;}),x=>x===failure);
 assert.equal(await timeStartStep('cross_db',async()=>3),3);
});
