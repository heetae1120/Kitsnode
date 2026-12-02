import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {issueWorkerCredentials} from '../../scripts/issue-worker-credentials.mjs';
const operationId='11111111-1111-4111-8111-111111111111';
const env={KITS_ADMIN_WORKER_CREDENTIALS_ENABLED:'initial_worker',KITS_ADMIN_WORKER_VAULT_DIRECTORY:path.join(os.tmpdir(),'not-contacted-worker-vault'),KITS_AUTOBID_DATABASE_URL:'postgresql://postgres:PRIVATE-INSTALLER@127.0.0.1:1/postgres?options=role%3Dother&application_name=PRIVATE',KITS_ADMIN_REQUEST_ORIGIN:'https://kitsnode-admin.local',KITS_ADMIN_PUBLIC_ORIGIN:'https://127.0.0.1:8790',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_abcdefghij',KITS_ADMIN_ACTOR_ID:operationId,KITS_ADMIN_WORKER_SOURCE_SHA256:'a'.repeat(64)};

test('worker issuer is disabled without exact opt-in and never creates a pool or vault',async()=>{
 let calls=0;const result=await issueWorkerCredentials({env:{},createPool:()=>{calls++;throw Error('unexpected');},createVault:()=>{calls++;throw Error('unexpected');}});assert.equal(result.phase,'disabled');assert.equal(calls,0);
});

test('worker issuer uses a separate vault, strips installer session options, and sanitizes the credential receipt',async()=>{
 let poolOptions,closed=0,seen;const pool={end:async()=>closed++},storeSecret=async()=>{};
 const result=await issueWorkerCredentials({env,createPool:options=>{poolOptions=options;return pool;},createVault:options=>{assert.equal(options.directory,env.KITS_ADMIN_WORKER_VAULT_DIRECTORY);return {storeSecret};},createCredentials:async input=>{seen=input;return {ok:true,phase:'created',operationId,roleName:'kitsnode_autobid_worker',password:'PRIVATE-GENERATED',databaseUrl:'PRIVATE-URL'};}});
 const connection=new URL(poolOptions.connectionString);assert.equal(connection.searchParams.has('options'),false);assert.equal(connection.searchParams.has('application_name'),false);assert.equal(seen.storeSecret,storeSecret);assert.equal(seen.expectedSourceSha256,'a'.repeat(64));assert.equal(closed,1);assert.deepEqual(result,{ok:true,phase:'created',operationId,roleName:'kitsnode_autobid_worker'});assert.equal(JSON.stringify(result).includes('PRIVATE'),false);
});

test('uncertain worker issuance and cross-role receipts cannot be reinterpreted as success or automatically retried',async()=>{
 for(const kind of ['throw','role','missing','commit']){
  let calls=0,closed=0;const result=await issueWorkerCredentials({env,createPool:()=>({end:async()=>closed++}),createVault:()=>({storeSecret:async()=>{}}),createCredentials:async()=>{calls++;if(kind==='throw')throw Error('PRIVATE-ERROR');return kind==='missing'?{}:{ok:kind!=='commit',phase:kind==='commit'?'credential_commit_pending':'created',operationId,roleName:kind==='role'?'kitsnode_autobid_runtime':'kitsnode_autobid_worker',message:'PRIVATE-RAW'};}});
  assert.equal(result.ok,false);assert.equal(result.phase,'credential_commit_pending');assert.equal(calls,1);assert.equal(closed,1);assert.equal(JSON.stringify(result).includes('PRIVATE'),false);
 }
});
