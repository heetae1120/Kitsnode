import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {issueAdminRuntimeCredentials} from '../../scripts/issue-admin-runtime-credentials.mjs';
const operationId='11111111-1111-4111-8111-111111111111',roleName='kitsnode_autobid_runtime';
const env={KITS_ADMIN_RUNTIME_CREDENTIALS_ENABLED:'initial_runtime',KITS_ADMIN_RUNTIME_VAULT_DIRECTORY:path.resolve('fixture-runtime-secrets'),KITS_AUTOBID_DATABASE_URL:'postgresql://fixture:PRIVATE-SECRET@127.0.0.1/postgres?options=unsafe',KITS_ADMIN_REQUEST_ORIGIN:'https://kitsnode-admin.local',KITS_ADMIN_PUBLIC_ORIGIN:'https://127.0.0.1:8790',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_abcdefghij',KITS_ADMIN_ACTOR_ID:operationId};
test('default issuance is disabled before pool, vault or credential work',async()=>{
 let called=0;const result=await issueAdminRuntimeCredentials({env:{},createPool:()=>{called++;},createVault:()=>{called++;},createCredentials:()=>{called++;}});assert.equal(result.phase,'disabled');assert.equal(result.operationId,null);assert.equal(called,0);
});
test('enabled issuance composes verified installer pool and staged vault once, emitting no secret',async()=>{
 let options,seen,ended=0,vaultOptions;const storeSecret=async()=>{};
 const result=await issueAdminRuntimeCredentials({env,createVault:value=>(vaultOptions=value,{storeSecret}),createPool:value=>(options=value,{end:async()=>{ended++;}}),createCredentials:async value=>{seen=value;return {ok:true,phase:'created',operationId,roleName,databaseUrl:'PRIVATE-SECRET',password:'PRIVATE-SECRET'};}});
 assert.deepEqual(result,{ok:true,phase:'created',operationId,roleName});assert.equal(ended,1);assert.equal(vaultOptions.directory,env.KITS_ADMIN_RUNTIME_VAULT_DIRECTORY);assert.equal(seen.storeSecret,storeSecret);assert.equal(seen.sourceConnectionUrl,env.KITS_AUTOBID_DATABASE_URL);assert.equal(options.max,1);assert.equal(new URL(options.connectionString).searchParams.has('options'),false);assert.equal(JSON.stringify(result).includes('PRIVATE'),false);
});
test('pending issuance and cleanup retain their operation without retries even if pool closing fails',async()=>{
 for(const [phase,code] of [['credential_commit_pending','runtime_stage_unconfirmed'],['credential_cleanup_pending','runtime_vault_cleanup_failed']]){
  let attempts=0,stored=0;const result=await issueAdminRuntimeCredentials({env,createVault:()=>({storeSecret:async()=>{stored++;}}),createPool:()=>({end:async()=>{throw Error('PRIVATE-close')}}),createCredentials:async()=>{attempts++;return {ok:false,phase,operationId,roleName,code,unsafe:'PRIVATE'};}});
  assert.equal(result.phase,phase);assert.equal(result.code,code);assert.equal(result.operationId,operationId);assert.equal(attempts,1);assert.equal(stored,0);assert.equal(JSON.stringify(result).includes('PRIVATE'),false);
 }
});
test('invalid local configuration never connects and unknown core outcomes stay pending rather than retryable failures',async()=>{
 let created=0;const failed=await issueAdminRuntimeCredentials({env:{...env,KITS_ADMIN_RUNTIME_VAULT_DIRECTORY:'relative'},createPool:()=>{created++;}});assert.equal(failed.phase,'failed');assert.equal(created,0);
 const pending=await issueAdminRuntimeCredentials({env,createVault:()=>({storeSecret:async()=>{}}),createPool:()=>({end:async()=>{}}),createCredentials:async()=>{throw Error('PRIVATE unknown commit')}});assert.equal(pending.phase,'credential_commit_pending');assert.equal(pending.operationId,null);assert.equal(JSON.stringify(pending).includes('PRIVATE'),false);
 const malicious=await issueAdminRuntimeCredentials({env,createVault:()=>({storeSecret:async()=>{}}),createPool:()=>({end:async()=>{}}),createCredentials:async()=>({ok:false,phase:'PRIVATE',operationId,roleName,code:'PRIVATE'})});assert.equal(malicious.phase,'credential_commit_pending');assert.equal(malicious.code,'runtime_commit_unconfirmed');
});
