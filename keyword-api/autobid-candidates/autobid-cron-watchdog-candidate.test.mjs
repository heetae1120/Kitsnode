import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCronHealth } from './autobid-cron-watchdog-candidate.mjs';
const nowMs = Date.parse('2026-12-01T00:00:00Z');
const config = { nowMs, maxSnapshotAgeMs: 120000, tickDeadlineMs: 180000 };
const healthy = () => ({ observedAt: '2026-12-01T00:00:00Z', lastStartedAt: '2026-11-30T23:59:00Z', stale: false, unfinished: 0, failures24h: 0 });
test('healthy across date boundary and missing tick after deadline', () => {
 assert.deepEqual(evaluateCronHealth(healthy(),config),{status:'healthy',reasons:[]});
 assert.deepEqual(evaluateCronHealth({...healthy(),lastStartedAt:'2026-11-30T23:56:00Z'},config).reasons,['missing_ticks']);
 assert.deepEqual(evaluateCronHealth({...healthy(),lastStartedAt:null},config).reasons,['missing_ticks']);
});
test('reports unfinished and failed executions without identifying a customer', () => {
 const result=evaluateCronHealth({...healthy(),unfinished:1,failures24h:2,customerId:'secret'},config);
 assert.deepEqual(result,{status:'attention',reasons:['unfinished_ticks','execution_failures']});
 assert.equal(JSON.stringify(result).includes('secret'),false);
});
test('old, future, malformed, and unavailable observation cannot report healthy', () => {
 for(const snapshot of [null, {...healthy(),observedAt:'2026-11-30T23:57:00Z'}, {...healthy(),observedAt:'2026-12-01T00:01:00Z'}, {...healthy(),lastStartedAt:'2026-12-01T00:01:00Z'}, {...healthy(),unfinished:-1}, {...healthy(),stale:'false'}]) assert.deepEqual(evaluateCronHealth(snapshot,config),{status:'attention',reasons:['observation_unavailable']});
 assert.equal(evaluateCronHealth(healthy(),{...config,tickDeadlineMs:0}).status,'attention');
});
