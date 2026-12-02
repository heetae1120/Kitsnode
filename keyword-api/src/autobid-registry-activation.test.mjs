import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {manageAdminRegistry,runAdminRegistryManagement} from '../../scripts/activate-admin-registry.mjs';
const actor='11111111-1111-4111-8111-111111111111',operation='22222222-2222-4222-8222-222222222222';
const manifest=Array.from({length:6},(_,i)=>({source:`source-${i}`,sha256:String(i).repeat(64)}));
const digest=createHash('sha256').update(JSON.stringify(manifest.map(x=>[x.source,x.sha256]))).digest('hex');
function fixture({ready=false,healthy=true,changedHealth=false,gate=false,role=true,fail,commitFail=false}={}){
 const log=[];let released=0,healthReads=0;
 const client={async query(sql,args){log.push({sql,args});if(fail?.(sql)||sql==='COMMIT'&&commitFail)throw Error('PRIVATE password');
  if(sql.startsWith('SELECT singleton,ready,version'))return {rows:[{singleton:true,ready,version:'0'}]};
  if(sql.startsWith('SELECT subject_id'))return {rows:[{subject_id:actor}]};
  if(sql.startsWith("SELECT aud='authenticated'")){healthReads++;return {rows:[{healthy:healthy&&(!changedHealth||healthReads===1)}]};}
  if(sql.startsWith('SELECT singleton,profile'))return {rows:[{singleton:true,profile:'standalone_v1',source_manifest:Object.fromEntries(manifest.map(x=>[x.source,x.sha256]))}]};
  if(sql.startsWith('SELECT singleton,enabled'))return {rows:[{singleton:true,enabled:gate}]};
  if(sql.startsWith('/* registry:history-presence */'))return {rows:[{present:false}]};
  if(sql.includes('shobj_description'))return {rows:[{ok:role}]};
  if(sql.startsWith('UPDATE kitsnode_member_private.protected_admin_registry_state'))return {rows:[{version:'1'}]};
  return {rows:[]};
 },release(){released++;}};
 return {pool:{connect:async()=>client},log,get released(){return released;}};
}
const input=f=>({pool:f.pool,trustedAdminActorId:actor,runtimeOperationId:operation,loadManifest:async()=>manifest});
test('default registry preview is read-only and returns a bounded review token without activation',async()=>{
 const f=fixture(),result=await manageAdminRegistry(input(f));assert.equal(result.ok,true);assert.equal(result.phase,'preview');assert.equal(result.registryVersion,'0');assert.equal(result.manifestDigest,digest);assert.equal(f.log[0].sql,'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.equal(f.log.at(-1).sql,'ROLLBACK');assert.equal(f.log.some(x=>/^(UPDATE|COMMIT|LOCK TABLE)|FOR SHARE/.test(x.sql)),false);assert.equal(f.released,1);assert.equal(JSON.stringify(result).includes(actor),false);
});
test('explicit activation requires exact version and digest and updates only readiness/version',async()=>{
 const f=fixture(),result=await manageAdminRegistry({...input(f),activate:true,expectedRegistryVersion:'0',approvedManifestDigest:digest});assert.equal(result.phase,'activated');assert.equal(result.registryVersion,'1');assert.equal(f.log.at(-1).sql,'COMMIT');const updates=f.log.filter(x=>x.sql.startsWith('UPDATE'));assert.equal(updates.length,1);assert.match(updates[0].sql,/protected_admin_registry_state SET ready=true,version=version\+1/);assert.equal(f.log.some(x=>x.sql.includes('auth.sessions')||/UPDATE.*gate|UPDATE.*auth\.users/.test(x.sql)),false);
 for(const fields of [{expectedRegistryVersion:'1',approvedManifestDigest:digest},{expectedRegistryVersion:'0',approvedManifestDigest:'a'.repeat(64)}]){const denied=fixture(),value=await manageAdminRegistry({...input(denied),activate:true,...fields});assert.equal(value.phase,'blocked');assert.equal(value.code,'registry_review_mismatch');assert.equal(denied.log.some(x=>x.sql.startsWith('UPDATE')),false);}
});
test('latest revoked admin, enabled execution, active registry or changed runtime role blocks activation',async()=>{
 for(const options of [{changedHealth:true},{gate:true},{ready:true},{role:false}]){const f=fixture(options),value=await manageAdminRegistry({...input(f),activate:true,expectedRegistryVersion:'0',approvedManifestDigest:digest});assert.equal(value.phase,'blocked');assert.equal(f.log.some(x=>x.sql.startsWith('UPDATE')),false);assert.equal(f.log.at(-1).sql,'ROLLBACK');}
});
test('write errors roll back while COMMIT uncertainty stays pending and never guesses rollback',async()=>{
 const before=fixture({fail:sql=>sql.startsWith('UPDATE')}),failed=await manageAdminRegistry({...input(before),activate:true,expectedRegistryVersion:'0',approvedManifestDigest:digest});assert.equal(failed.phase,'failed');assert.equal(before.log.at(-1).sql,'ROLLBACK');assert.equal(JSON.stringify(failed).includes('PRIVATE'),false);
 const after=fixture({commitFail:true}),pending=await manageAdminRegistry({...input(after),activate:true,expectedRegistryVersion:'0',approvedManifestDigest:digest});assert.equal(pending.phase,'activation_commit_pending');assert.equal(after.log.at(-1).sql,'COMMIT');assert.equal(after.released,1);
});
test('runner stays disabled without opt-in and invalid activation review creates no pool',async()=>{
 let pools=0;assert.equal((await runAdminRegistryManagement({env:{},createPool:()=>{pools++;}})).phase,'disabled');assert.equal(pools,0);
 const env={KITS_ADMIN_REGISTRY_ENABLED:'reviewed_registry',KITS_ADMIN_REGISTRY_ACTION:'activate',KITS_AUTOBID_DATABASE_URL:'postgresql://fixture:PRIVATE@127.0.0.1/postgres',KITS_ADMIN_REQUEST_ORIGIN:'https://kitsnode-admin.local',KITS_ADMIN_PUBLIC_ORIGIN:'https://127.0.0.1:8790',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_abcdefghij',KITS_ADMIN_ACTOR_ID:actor,KITS_ADMIN_RUNTIME_OPERATION_ID:operation};
 assert.equal((await runAdminRegistryManagement({env,createPool:()=>{pools++;}})).ok,false);assert.equal(pools,0);
 const unknown=await runAdminRegistryManagement({env:{...env,KITS_ADMIN_REGISTRY_EXPECTED_VERSION:'0',KITS_ADMIN_REGISTRY_MANIFEST_DIGEST:digest},createPool:()=>({end:async()=>{}}),manage:async()=>{throw Error('PRIVATE commit?')}});assert.equal(unknown.phase,'activation_commit_pending');assert.equal(JSON.stringify(unknown).includes('PRIVATE'),false);
});
