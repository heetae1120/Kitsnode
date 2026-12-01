import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {readStandaloneSourceManifest} from '../../scripts/provision-admin-standalone.mjs';
import {createRuntimeCredentials} from './autobid-runtime-credentials.mjs';
import {installPerformanceHistory,readPerformanceHistorySource} from '../../scripts/install-performance-history.mjs';

test('reviewed history add-on installs once without changing baseline or activating authority',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:4});await assertIsolatedAutobidPool(pool);
 const actor=randomUUID(),manifest=Object.fromEntries((await readStandaloneSourceManifest()).map(x=>[x.source,x.sha256]));
 const beforeRegistry=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state')).rows[0],beforeSubjects=(await pool.query('SELECT subject_id FROM kitsnode_member_private.protected_admin_subjects')).rows,beforeManifest=(await pool.query('SELECT source_manifest FROM kitsnode_member_private.deployment_profile')).rows[0].source_manifest;let created=false;
 t.after(async()=>{try{
  await pool.query('DROP TABLE IF EXISTS kitsnode_member_private.addon_installations; DROP TRIGGER IF EXISTS detach_performance_history_on_update ON kitsnode_autobid_admin.connections; DROP TRIGGER IF EXISTS detach_performance_history_on_delete ON kitsnode_autobid_admin.connections; DROP TABLE IF EXISTS kitsnode_autobid_admin.performance_days; DROP FUNCTION IF EXISTS kitsnode_autobid_admin.valid_performance_payload(jsonb); DROP FUNCTION IF EXISTS kitsnode_autobid_admin.detach_performance_history(); DROP FUNCTION IF EXISTS kitsnode_autobid_admin.purge_performance_history(integer)');
  if(created)await pool.query('DROP ROLE kitsnode_autobid_runtime');await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects');for(const row of beforeSubjects)await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[row.subject_id]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2',[beforeRegistry.ready,beforeRegistry.version]);await pool.query('UPDATE kitsnode_member_private.deployment_profile SET source_manifest=$1::jsonb',[JSON.stringify(beforeManifest)]);await pool.query('DELETE FROM auth.users WHERE id=$1',[actor]);
 }finally{await pool.end();}});
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[actor]);await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects');await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actor]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=false,version=0');await pool.query('UPDATE kitsnode_member_private.deployment_profile SET source_manifest=$1::jsonb',[JSON.stringify(manifest)]);
 const issued=await createRuntimeCredentials({pool,trustedProjectRef:'example',sourceConnectionUrl:process.env.KITS_AUTOBID_TEST_DB_URL,storeSecret:async()=>({commit:async()=>{},rollback:async()=>{}})});assert.equal(issued.phase,'created',JSON.stringify(issued));created=true;
 const input={pool,trustedAdminActorId:actor,runtimeOperationId:issued.operationId},source=await readPerformanceHistorySource(),preview=await installPerformanceHistory(input);assert.equal(preview.phase,'preview',JSON.stringify(preview));
 assert.equal((await pool.query("SELECT to_regclass('kitsnode_autobid_admin.performance_days') AS relation")).rows[0].relation,null);
 await t.test('source review mismatch cannot create any objects',async()=>{assert.equal((await installPerformanceHistory({...input,apply:true,expectedSourceSha256:'a'.repeat(64)})).code,'performance_history_review_mismatch');});
 await t.test('source failure rolls back every add-on object',async()=>{
  const broken={...source,sql:source.sql+'\nSELECT 1/0;'},expectedSourceSha256=createHash('sha256').update(broken.sql).digest('hex');
  assert.equal((await installPerformanceHistory({...input,apply:true,expectedSourceSha256,loadSource:async()=>broken})).phase,'failed');assert.equal((await pool.query("SELECT to_regclass('kitsnode_autobid_admin.performance_days') AS relation")).rows[0].relation,null);assert.equal((await installPerformanceHistory(input)).phase,'preview');
 });
 await t.test('a committed ban while waiting for the Auth lock wins before DDL',async()=>{
  const holder=await pool.connect();let entered;const atLock=new Promise(resolve=>entered=resolve);await holder.query('BEGIN');await holder.query("UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id=$1",[actor]);
  const watched={connect:async()=>{const client=await pool.connect();return {query:async(sql,args)=>{if(sql.includes('history-addon:health')&&sql.endsWith('FOR SHARE'))entered();return client.query(sql,args);},release:client.release.bind(client)};}};
  const pending=installPerformanceHistory({...input,pool:watched,apply:true,expectedSourceSha256:preview.sourceSha256});try{await atLock;await holder.query('COMMIT');const value=await pending;assert.equal(value.phase,'blocked');assert.equal(value.checks.administrator_healthy,false);}finally{await holder.query('ROLLBACK');holder.release();}
  await pool.query('UPDATE auth.users SET banned_until=NULL WHERE id=$1',[actor]);
 });
 await t.test('reviewed apply persists separate receipt and verifies without replaying DDL',async()=>{
  const value=await installPerformanceHistory({...input,apply:true,expectedSourceSha256:preview.sourceSha256});assert.equal(value.phase,'applied',JSON.stringify(value));assert.equal((await installPerformanceHistory(input)).phase,'verified');assert.equal((await installPerformanceHistory({...input,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'verified');
  assert.deepEqual((await pool.query('SELECT source_manifest FROM kitsnode_member_private.deployment_profile')).rows[0].source_manifest,manifest);assert.equal((await pool.query('SELECT ready FROM kitsnode_member_private.protected_admin_registry_state')).rows[0].ready,false);assert.equal((await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate')).rows[0].enabled,false);assert.equal((await pool.query('SELECT 1 FROM auth.sessions WHERE user_id=$1',[actor])).rowCount,0);
 });
 await t.test('changed source and catalog refuse overwrite',async()=>{
  assert.equal((await installPerformanceHistory({...input,loadSource:async()=>({...source,sql:source.sql+'\n-- changed reviewed source\n'})})).phase,'blocked');await pool.query('ALTER TABLE kitsnode_autobid_admin.performance_days ADD COLUMN synthetic_change boolean');try{assert.equal((await installPerformanceHistory(input)).phase,'blocked');}finally{await pool.query('ALTER TABLE kitsnode_autobid_admin.performance_days DROP COLUMN synthetic_change');}assert.equal((await installPerformanceHistory(input)).phase,'verified');
 });
});
