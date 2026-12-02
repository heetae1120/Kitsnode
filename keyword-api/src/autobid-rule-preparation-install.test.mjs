import test from 'node:test';
import assert from 'node:assert/strict';
import {installRulePreparation,readRulePreparationSource,runRulePreparationInstall} from '../../scripts/install-rule-preparation.mjs';
test('rule preparation installer stays disabled without explicit opt-in',async()=>{
 const result=await runRulePreparationInstall({env:{},createPool:()=>{throw Error('must not connect');}});assert.equal(result.phase,'disabled');
});
test('source review mismatch and malformed invocation cannot touch a pool',async()=>{
 let calls=0;const pool={connect:async()=>{calls++;throw Error('PRIVATE');}},id='11111111-1111-4111-8111-111111111111';
 assert.equal((await installRulePreparation({pool,trustedAdminActorId:id,runtimeOperationId:id,apply:true,expectedSourceSha256:'f'.repeat(64)})).phase,'blocked');
 assert.equal((await installRulePreparation({pool,trustedAdminActorId:id,runtimeOperationId:id,apply:true,expectedSourceSha256:'bad'})).phase,'failed');assert.equal(calls,0);assert.ok((await readRulePreparationSource()).sql.includes('rule_preparations'));
});
