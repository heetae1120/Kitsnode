import test from 'node:test';
import assert from 'node:assert/strict';
import {installAdminControls,readAdminControlSources,runAdminControlInstall} from '../../scripts/install-admin-controls.mjs';
test('administrator controls installer stays disabled without explicit opt-in',async()=>{
 const result=await runAdminControlInstall({env:{},createPool:()=>{throw Error('must not connect');}});assert.equal(result.phase,'disabled');
});
test('source review mismatch and malformed invocation cannot touch a pool',async()=>{
 let calls=0;const pool={connect:async()=>{calls++;throw Error('PRIVATE');}},id='11111111-1111-4111-8111-111111111111';
 assert.equal((await installAdminControls({pool,trustedAdminActorId:id,runtimeOperationId:id,apply:true,expectedSourceSha256:'f'.repeat(64)})).phase,'blocked');
 assert.equal((await installAdminControls({pool,trustedAdminActorId:id,runtimeOperationId:id,apply:true,expectedSourceSha256:'bad'})).phase,'failed');assert.equal(calls,0);assert.equal((await readAdminControlSources()).length,3);
});
