import test from 'node:test';
import assert from 'node:assert/strict';
import {installDailyBudget,readDailyBudgetSource,runDailyBudgetInstall} from '../../scripts/install-daily-budget.mjs';
test('daily budget installer stays disabled without explicit opt-in',async()=>{
 const result=await runDailyBudgetInstall({env:{},createPool:()=>{throw Error('must not connect');}});assert.equal(result.phase,'disabled');
});
test('source review mismatch and malformed invocation cannot touch a pool',async()=>{
 let calls=0;const pool={connect:async()=>{calls++;throw Error('PRIVATE');}},id='11111111-1111-4111-8111-111111111111';
 assert.equal((await installDailyBudget({pool,trustedAdminActorId:id,runtimeOperationId:id,apply:true,expectedSourceSha256:'f'.repeat(64)})).phase,'blocked');
 assert.equal((await installDailyBudget({pool,trustedAdminActorId:id,runtimeOperationId:id,apply:true,expectedSourceSha256:'bad'})).phase,'failed');assert.equal(calls,0);assert.ok((await readDailyBudgetSource()).sql.includes('reported_daily_budget'));
});
