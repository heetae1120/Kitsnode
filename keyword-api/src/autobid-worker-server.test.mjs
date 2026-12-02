import test from 'node:test';
import assert from 'node:assert/strict';
import {readExecutionWorkerConfig,createExecutionWorkerService} from './autobid-worker-server.mjs';
const adminConfig={databaseUrl:'postgresql://kitsnode_autobid_runtime:PRIVATE@127.0.0.1:5432/postgres',trustedProjectRef:'example',trustedAdminActorId:'11111111-1111-4111-8111-111111111111'};
const env={KITS_ADMIN_EXECUTION_WORKER:'approved_rules',KITS_AUTOBID_WORKER_DATABASE_URL:'postgresql://kitsnode_autobid_worker:PRIVATE@127.0.0.1:5432/postgres',KITS_ADMIN_WORKER_OPERATION_ID:'22222222-2222-4222-8222-222222222222',KITS_ADMIN_WORKER_ESTIMATE_POLICY:'naver_average_position_bid_v1',KITS_ADMIN_WORKER_DEVICE_BINDING:'reviewed_request_contract',KITS_ADMIN_EXECUTION_CONTROL:'reviewed_rules',KITS_ADMIN_DAILY_BUDGET:'reported_stop'};
test('worker bootstrap is completely inert unless explicitly enabled',async()=>{
 assert.equal(readExecutionWorkerConfig({},null),null);assert.equal(await createExecutionWorkerService({env:{},createPool:()=>{throw Error('must not connect')}}),null);
});
test('worker credentials must name a separate fixed role on the exact server database and reviewed policy',()=>{
 assert.equal(readExecutionWorkerConfig(env,adminConfig).estimateDeviceBindingPolicy,'reviewed_request_contract');
 for(const patch of [{KITS_AUTOBID_WORKER_DATABASE_URL:adminConfig.databaseUrl},{KITS_AUTOBID_WORKER_DATABASE_URL:env.KITS_AUTOBID_WORKER_DATABASE_URL.replace(':5432',':5433')},{KITS_AUTOBID_WORKER_DATABASE_URL:env.KITS_AUTOBID_WORKER_DATABASE_URL.replace('/postgres','/other')},{KITS_AUTOBID_WORKER_DATABASE_URL:env.KITS_AUTOBID_WORKER_DATABASE_URL+'?options=bad'},{KITS_ADMIN_WORKER_ESTIMATE_POLICY:'automatic'},{KITS_ADMIN_WORKER_DEVICE_BINDING:'true'},{KITS_ADMIN_WORKER_OPERATION_ID:'bad'},{KITS_ADMIN_EXECUTION_CONTROL:undefined}])assert.throws(()=>readExecutionWorkerConfig({...env,...patch},adminConfig),/invalid_worker_configuration/);
});
test('readiness failure closes only the worker pool without constructing provider or runtime',async()=>{
 let ended=0;await assert.rejects(createExecutionWorkerService({env,adminConfig,createPool:()=>({end:async()=>ended++}),inspectReadiness:async()=>({ready:false}),createRuntime:()=>{throw Error('must not create')}}),/execution_worker_unavailable/);assert.equal(ended,1);
});
test('worker service binds concrete dependencies once, waits for start, and drains before pool close',async()=>{
 let state='idle',releaseStop,ended=0,created=0;const pool={end:async()=>ended++};
 const service=await createExecutionWorkerService({env,adminConfig,createPool:()=>pool,inspectReadiness:async input=>{assert.equal(input.pool,pool);assert.equal(input.operationId,env.KITS_ADMIN_WORKER_OPERATION_ID);return {ready:true}},transport:()=>{throw Error('must not call provider')},createProvider:options=>{created++;assert.equal(options.estimatePolicy,'naver_average_position_bid_v1');assert.equal(options.estimateDeviceBindingPolicy,'reviewed_request_contract');return {};},createRuntime:options=>{assert.equal(options.pool,pool);assert.equal(options.estimateDeviceBindingPolicy,'reviewed_request_contract');options.providerFactory({resolveBinding:()=>null});return {status:()=>state,start:()=>{state='running';return true},stop:()=>new Promise(resolve=>{releaseStop=()=>{state='stopped';resolve()}})};}});
 assert.equal(created,1);assert.deepEqual(service.status(),{enabled:true,state:'idle'});assert.equal(service.start(),true);assert.deepEqual(service.status(),{enabled:true,state:'running'});
 const closing=service.close();assert.equal(service.close(),closing);assert.equal(ended,0);releaseStop();await closing;assert.equal(ended,1);
});
