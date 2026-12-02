import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {readStandaloneSourceManifest} from '../../scripts/provision-admin-standalone.mjs';
import {manageAdminRegistry} from '../../scripts/activate-admin-registry.mjs';
import {createRuntimeCredentials} from './autobid-runtime-credentials.mjs';
import {installPerformanceHistory} from '../../scripts/install-performance-history.mjs';

test('reviewed registry activation uses real installed roles and leaves execution off under revocation races',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:4});await assertIsolatedAutobidPool(pool);
 const administrator=randomUUID(),manifest=Object.fromEntries((await readStandaloneSourceManifest()).map(x=>[x.source,x.sha256]));let created=false;
 const beforeRegistry=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 const beforeSubjects=(await pool.query('SELECT subject_id FROM kitsnode_member_private.protected_admin_subjects')).rows.map(x=>x.subject_id);
 const beforeManifest=(await pool.query('SELECT source_manifest FROM kitsnode_member_private.deployment_profile WHERE singleton')).rows[0].source_manifest;
 t.after(async()=>{try{if(created)await pool.query('DROP ROLE kitsnode_autobid_runtime');await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects');for(const id of beforeSubjects)await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[id]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[beforeRegistry.ready,beforeRegistry.version]);await pool.query('UPDATE kitsnode_member_private.deployment_profile SET source_manifest=$1::jsonb WHERE singleton',[JSON.stringify(beforeManifest)]);await pool.query('DELETE FROM auth.users WHERE id=$1',[administrator]);}finally{await pool.end();}});
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[administrator]);await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects');await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[administrator]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=false,version=0 WHERE singleton');await pool.query('UPDATE kitsnode_member_private.deployment_profile SET source_manifest=$1::jsonb WHERE singleton',[JSON.stringify(manifest)]);
 const issued=await createRuntimeCredentials({pool,trustedProjectRef:'example',sourceConnectionUrl:process.env.KITS_AUTOBID_TEST_DB_URL,storeSecret:async()=>({commit:async()=>{},rollback:async()=>{}})});assert.equal(issued.phase,'created',JSON.stringify(issued));created=true;
 const input={pool,trustedAdminActorId:administrator,runtimeOperationId:issued.operationId};
 const preview=await manageAdminRegistry(input);assert.equal(preview.phase,'preview',JSON.stringify(preview));assert.equal(preview.registryVersion,'0');assert.equal((await pool.query('SELECT ready FROM kitsnode_member_private.protected_admin_registry_state')).rows[0].ready,false);
 await t.test('verified history permissions are compatible, while receipt and privilege drift remain blocked',async()=>{
  const planned=await installPerformanceHistory(input);assert.equal(planned.phase,'preview',JSON.stringify(planned));
  const installed=await installPerformanceHistory({...input,apply:true,expectedSourceSha256:planned.sourceSha256});assert.equal(installed.phase,'applied',JSON.stringify(installed));
  assert.equal((await manageAdminRegistry(input)).phase,'preview');
  const receiptRow=(await pool.query("DELETE FROM kitsnode_member_private.addon_installations WHERE addon='performance_history_v1' RETURNING *")).rows[0];
  try{const result=await manageAdminRegistry(input);assert.equal(result.phase,'blocked');assert.equal(result.checks.runtime_role_verified,false);}finally{await pool.query('INSERT INTO kitsnode_member_private.addon_installations(addon,source,source_sha256,schema_sha256,installed_at) VALUES($1,$2,$3,$4,$5)',[receiptRow.addon,receiptRow.source,receiptRow.source_sha256,receiptRow.schema_sha256,receiptRow.installed_at]);}
  for(const privilege of [
   ['GRANT DELETE ON kitsnode_autobid_admin.performance_days TO kitsnode_autobid_config_server','REVOKE DELETE ON kitsnode_autobid_admin.performance_days FROM kitsnode_autobid_config_server'],
   ['GRANT SELECT(id) ON auth.users TO kitsnode_autobid_runtime','REVOKE SELECT(id) ON auth.users FROM kitsnode_autobid_runtime'],
   ['GRANT UPDATE ON kitsnode_autobid_execution.gate TO kitsnode_autobid_config_server','REVOKE UPDATE ON kitsnode_autobid_execution.gate FROM kitsnode_autobid_config_server'],
  ]){
   await pool.query(privilege[0]);
   try{const result=await manageAdminRegistry(input);assert.equal(result.phase,'blocked');assert.equal(result.checks.runtime_role_verified,false);}finally{await pool.query(privilege[1]);}
  }
  const receipt=(await pool.query("SELECT source_sha256 FROM kitsnode_member_private.addon_installations WHERE addon='performance_history_v1'")).rows[0].source_sha256;
  await pool.query("UPDATE kitsnode_member_private.addon_installations SET source_sha256=repeat('0',64) WHERE addon='performance_history_v1'");
  try{assert.equal((await manageAdminRegistry(input)).checks.runtime_role_verified,false);}finally{await pool.query("UPDATE kitsnode_member_private.addon_installations SET source_sha256=$1 WHERE addon='performance_history_v1'",[receipt]);}
  assert.equal((await manageAdminRegistry(input)).phase,'preview');
  assert.equal((await pool.query('SELECT ready FROM kitsnode_member_private.protected_admin_registry_state')).rows[0].ready,false);
 });
 await t.test('wrong review version or digest cannot activate',async()=>{
  for(const review of [{expectedRegistryVersion:'1',approvedManifestDigest:preview.manifestDigest},{expectedRegistryVersion:'0',approvedManifestDigest:'a'.repeat(64)}])assert.equal((await manageAdminRegistry({...input,activate:true,...review})).code,'registry_review_mismatch');
  assert.equal((await pool.query('SELECT ready FROM kitsnode_member_private.protected_admin_registry_state')).rows[0].ready,false);
 });
 await t.test('a committed ban wins an activation waiting for the Auth row lock',async()=>{
  const holder=await pool.connect();let waiting;const atHealth=new Promise(resolve=>waiting=resolve);
  await holder.query('BEGIN');await holder.query("UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id=$1",[administrator]);
  const watched={connect:async()=>{const client=await pool.connect();return {query:async(sql,args)=>{if(sql.startsWith("SELECT aud='authenticated'")&&sql.endsWith('FOR SHARE'))waiting();return client.query(sql,args);},release:client.release.bind(client)};}};
  const pending=manageAdminRegistry({...input,pool:watched,activate:true,expectedRegistryVersion:'0',approvedManifestDigest:preview.manifestDigest});
  try{await atHealth;await holder.query('COMMIT');const result=await pending;assert.equal(result.phase,'blocked');assert.equal(result.checks.administrator_healthy,false);}finally{await holder.query('ROLLBACK');holder.release();}
  assert.equal((await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state')).rows[0].ready,false);
  await pool.query('UPDATE auth.users SET banned_until=NULL WHERE id=$1',[administrator]);
 });
 await t.test('an update trigger failure rolls back readiness and its version atomically',async()=>{
  await pool.query("CREATE FUNCTION kitsnode_member_private.reject_test_activation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.ready THEN RAISE EXCEPTION 'synthetic activation audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_test_activation BEFORE UPDATE ON kitsnode_member_private.protected_admin_registry_state FOR EACH ROW EXECUTE FUNCTION kitsnode_member_private.reject_test_activation()");
  try{const result=await manageAdminRegistry({...input,activate:true,expectedRegistryVersion:'0',approvedManifestDigest:preview.manifestDigest});assert.equal(result.phase,'failed');const row=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state')).rows[0];assert.equal(row.ready,false);assert.equal(Number(row.version),0);}finally{await pool.query('DROP TRIGGER reject_test_activation ON kitsnode_member_private.protected_admin_registry_state; DROP FUNCTION kitsnode_member_private.reject_test_activation()');}
 });
 await t.test('only exact reviewed activation changes registry and never gate, metadata or sessions',async()=>{
  const result=await manageAdminRegistry({...input,activate:true,expectedRegistryVersion:'0',approvedManifestDigest:preview.manifestDigest});assert.equal(result.phase,'activated',JSON.stringify(result));assert.equal(result.registryVersion,'1');assert.equal((await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate')).rows[0].enabled,false);assert.deepEqual((await pool.query('SELECT raw_app_meta_data FROM auth.users WHERE id=$1',[administrator])).rows[0].raw_app_meta_data,{});assert.equal((await pool.query('SELECT 1 FROM auth.sessions WHERE user_id=$1',[administrator])).rowCount,0);
  assert.equal((await manageAdminRegistry({...input,activate:true,expectedRegistryVersion:'0',approvedManifestDigest:preview.manifestDigest})).phase,'blocked');
 });
});
