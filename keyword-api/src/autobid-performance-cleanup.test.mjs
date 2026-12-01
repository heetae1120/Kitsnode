import test from 'node:test';
import assert from 'node:assert/strict';
import {configurePerformanceHistoryCleanup,runPerformanceHistoryCleanupConfiguration,readCleanupSource,inspectCronEngine} from '../../scripts/configure-performance-history-cleanup.mjs';

test('cleanup configuration is disabled without explicit intent and constructs no pool',async()=>{
 assert.equal((await runPerformanceHistoryCleanupConfiguration({env:{},createPool:()=>{throw Error('must not connect');}})).phase,'disabled');
});
test('cleanup apply requires exact source review before any DB connection',async()=>{
 const input={pool:{connect:()=>{throw Error('must not connect');}},trustedAdminActorId:'11111111-1111-4111-8111-111111111111',runtimeOperationId:'22222222-2222-4222-8222-222222222222',apply:true};
 assert.equal((await configurePerformanceHistoryCleanup(input)).code,'invalid_configuration');
 const result=await configurePerformanceHistoryCleanup({...input,expectedSourceSha256:'a'.repeat(64)});assert.equal(result.phase,'blocked');assert.equal(result.code,'cleanup_review_mismatch');assert.match(result.sourceSha256,/^[a-f0-9]{64}$/);
 const source=await readCleanupSource();assert.match(source.sql,/SECURITY INVOKER/);assert.doesNotMatch(source.sql,/CREATE OR REPLACE|cron\.schedule|ALTER TABLE kitsnode_autobid_admin\.performance_days/);
});
test('cron engine refuses wrong timezone, database, preload and disabled job launcher',async()=>{
 const good={installed:true,available:true,preload:'pg_stat_statements, pg_cron',timezone:'GMT',database:'postgres',current_database:'postgres',launch:'on'};
 const inspect=async row=>inspectCronEngine({query:async()=>({rows:[row]})});assert.deepEqual(await inspect(good),{installed:true,available:true,timezoneUTC:true,host:'localhost'});
 for(const changed of [{database:'elsewhere'},{preload:'pg_stat_statements'},{available:false},{launch:'off'}])assert.equal((await inspect({...good,...changed})).available,false);
 assert.equal((await inspect({...good,timezone:'Asia/Seoul'})).timezoneUTC,false);
 assert.equal((await inspect({...good,host:'remote.example.invalid'})).available,false);assert.equal((await inspect({...good,host:'/var/run/postgresql'})).host,'/var/run/postgresql');
});
