import test from 'node:test';
import assert from 'node:assert/strict';
import {installExecutionWorker,readExecutionWorkerSource,runExecutionWorkerInstall} from '../../scripts/install-execution-worker.mjs';
test('execution worker installer stays disabled without explicit opt-in',async()=>{
 const result=await runExecutionWorkerInstall({env:{},createPool:()=>{throw Error('must not connect');}});assert.equal(result.phase,'disabled');
});
test('source review mismatch and malformed invocation cannot touch a pool',async()=>{
 let calls=0;const pool={connect:async()=>{calls++;throw Error('PRIVATE');}},id='11111111-1111-4111-8111-111111111111';
 assert.equal((await installExecutionWorker({pool,trustedAdminActorId:id,runtimeOperationId:id,apply:true,expectedSourceSha256:'f'.repeat(64)})).phase,'blocked');
 assert.equal((await installExecutionWorker({pool,trustedAdminActorId:id,runtimeOperationId:id,apply:true,expectedSourceSha256:'bad'})).phase,'failed');assert.equal(calls,0);assert.ok((await readExecutionWorkerSource()).sql.includes('worker_action'));
});
