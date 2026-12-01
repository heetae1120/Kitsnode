import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidCronMonitor} from './autobid-cron-monitor-candidate.mjs';
const now=Date.parse('2026-12-01T00:00:00Z');
const snapshot={observedAt:'2026-12-01T00:00:00Z',lastStartedAt:'2026-11-30T23:59:00Z',stale:false,unfinished:0,failures24h:0};
const config={enabled:true,readHealth:async()=>snapshot,notify:async()=>true,clock:()=>now,maxSnapshotAgeMs:120000,tickDeadlineMs:180000,timeoutMs:20};
test('disabled monitor performs no reads or alerts',async()=>{
 const m=createAutobidCronMonitor({readHealth:()=>{throw Error('called')}});
 assert.deepEqual(await m(),{status:'disabled'});
});
test('healthy snapshot causes no alert',async()=>{
 let count=0;const m=createAutobidCronMonitor({...config,notify:async()=>count++});
 assert.deepEqual(await m(),{status:'healthy'});assert.equal(count,0);
});
test('stale observations and failures notify with fixed codes only',async()=>{
 const alerts=[];const m=createAutobidCronMonitor({...config,readHealth:async()=>({...snapshot,stale:true,failures24h:1,secret:'private'}),notify:async x=>{alerts.push(x);return true}});
 assert.deepEqual(await m(),{status:'attention',notification:'sent',reasons:['missing_ticks','execution_failures']});
 assert.deepEqual(alerts,[{status:'attention',reasons:['missing_ticks','execution_failures']}]);
});
test('failed or hung health read fails closed and does not leak error',async()=>{
 for(const readHealth of [async()=>{throw Error('secret')},()=>new Promise(()=>{})]){
  const alerts=[];const m=createAutobidCronMonitor({...config,readHealth,notify:async x=>{alerts.push(x);return true}});
  assert.deepEqual(await m(),{status:'attention',notification:'sent',reasons:['observation_unavailable']});
  assert.deepEqual(alerts,[{status:'attention',reasons:['observation_unavailable']}]);
 }
});
test('failed or hung alert is surfaced rather than reported sent',async()=>{
 for(const notify of [async()=>{throw Error('secret')},async()=>false,()=>new Promise(()=>{})]){
  const m=createAutobidCronMonitor({...config,readHealth:async()=>null,notify});
  assert.deepEqual(await m(),{status:'attention',notification:'failed',reasons:['observation_unavailable']});
 }
});
test('invalid configuration fails before monitor is enabled',()=>{
 assert.throws(()=>createAutobidCronMonitor({...config,timeoutMs:0}),/invalid_configuration/);
});
