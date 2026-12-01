import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyAdminInstallation,runAdminInstallationVerification} from '../../scripts/verify-admin-installation.mjs';
const administrator='11111111-1111-4111-8111-111111111111';
const manifest=Array.from({length:6},(_,index)=>({source:`fixed-source-${index}`,sha256:String(index).repeat(64)}));
const allChecks={database_read_only:true,profile_manifest:true,designated_administrator:true,administrator_disabled:true,execution_disabled:true,configuration_role_restricted:true,execution_unused:true};
function fixture({change,fail,rollbackFail=false}={}){
 const log=[];let releases=0;
 const client={async query(sql,args){log.push({sql,args});if(fail?.(sql))throw Error('PRIVATE postgresql://secret@database');if(sql==='ROLLBACK'&&rollbackFail)throw Error('PRIVATE rollback');
  if(sql.includes('transaction_read_only'))return {rows:[{ok:true}]};
  if(sql.includes('source_manifest'))return {rows:[{singleton:true,profile:'standalone_v1',source_manifest:Object.fromEntries(manifest.map(x=>[x.source,x.sha256])),...change}]};
  if(sql.includes('AS registered'))return {rows:[{registered:true,disabled:true}]};
  if(sql.includes('AS ok'))return {rows:[{ok:true}]};
  return {rows:[]};
 },release(){releases++;}};
 return {pool:{connect:async()=>client},log,get releases(){return releases;}};
}
test('installation verification uses read-only transaction, rolls back and emits fixed booleans only',async()=>{
 const f=fixture(),result=await verifyAdminInstallation({pool:f.pool,trustedAdminActorId:administrator,loadManifest:async()=>manifest});
 assert.deepEqual(result,{ok:true,phase:'verified',checks:allChecks});assert.equal(f.releases,1);assert.equal(f.log[0].sql,'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.equal(f.log.at(-1).sql,'ROLLBACK');
 assert.equal(f.log.some(x=>/auth\.sessions|auth\.users|\bINSERT\b|\bUPDATE\b|\bDELETE\b|\bCOMMIT\b|\bGRANT\b/i.test(x.sql)),false);assert.equal(JSON.stringify(result).includes(administrator),false);assert.equal(JSON.stringify(result).includes('sha256'),false);
});
test('manifest drift, wrong profile, extra manifest sources and rollback errors cannot verify',async()=>{
 for(const change of [{profile:'other'},{source_manifest:{}},{source_manifest:{...Object.fromEntries(manifest.map(x=>[x.source,x.sha256])),extra:'a'.repeat(64)}}]){
  const f=fixture({change}),result=await verifyAdminInstallation({pool:f.pool,trustedAdminActorId:administrator,loadManifest:async()=>manifest});assert.equal(result.ok,false);assert.equal(result.phase,'blocked');assert.equal(result.checks.profile_manifest,false);
 }
 for(const options of [{rollbackFail:true},{fail:sql=>sql.includes('source_manifest')}]){const f=fixture(options),result=await verifyAdminInstallation({pool:f.pool,trustedAdminActorId:administrator,loadManifest:async()=>manifest});assert.equal(result.ok,false);assert.equal(result.phase,'failed');assert.equal(f.releases,1);assert.equal(JSON.stringify(result).includes('PRIVATE'),false);}
});
test('invalid administrator or incomplete source manifest makes no DB connection',async()=>{
 let connects=0;const pool={connect:async()=>{connects++;throw Error('forbidden')}};
 assert.equal((await verifyAdminInstallation({pool,trustedAdminActorId:'invalid'})).ok,false);assert.equal((await verifyAdminInstallation({pool,trustedAdminActorId:administrator,loadManifest:async()=>manifest.slice(1)})).ok,false);assert.equal(connects,0);
});
test('runner is disabled by default and enforces DB-only read-only TLS configuration with sanitized output',async()=>{
 let created=0;assert.equal((await runAdminInstallationVerification({env:{},createPool:()=>{created++;}})).phase,'disabled');assert.equal(created,0);
 const env={KITS_ADMIN_INSTALLATION_VERIFY:'read_only',KITS_AUTOBID_DATABASE_URL:'postgresql://fixture:SECRET@db.example.supabase.co/postgres?options=unsafe',KITS_ADMIN_REQUEST_ORIGIN:'https://kitsnode-admin.local',KITS_ADMIN_PUBLIC_ORIGIN:'https://127.0.0.1:8790',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_abcdefghij',KITS_ADMIN_ACTOR_ID:administrator};
 let options,ended=0;const result=await runAdminInstallationVerification({env,createPool:value=>(options=value,{end:async()=>{ended++;}}),verify:async()=>({ok:true,phase:'verified',checks:{...allChecks},secret:'PRIVATE'})});
 assert.equal(result.ok,true);assert.equal(ended,1);assert.equal(options.ssl.rejectUnauthorized,true);assert.equal(options.options,'-c default_transaction_read_only=on');assert.equal(new URL(options.connectionString).searchParams.has('options'),false);assert.equal(JSON.stringify(result).includes('PRIVATE'),false);
 const failed=await runAdminInstallationVerification({env,createPool:()=>({end:async()=>{}}),verify:async()=>{throw Error('PRIVATE')}});assert.equal(failed.ok,false);assert.equal(JSON.stringify(failed).includes('PRIVATE'),false);
});
