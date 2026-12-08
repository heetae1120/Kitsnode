import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {readStandaloneSourceManifest} from '../../scripts/provision-admin-standalone.mjs';
import {createRuntimeCredentials} from './autobid-runtime-credentials.mjs';
import {installPerformanceHistory} from '../../scripts/install-performance-history.mjs';
import {configurePerformanceHistoryCleanup,cleanupJob} from '../../scripts/configure-performance-history-cleanup.mjs';
import {installDailyBudget,dailyBudgetJob,readDailyBudgetSource} from '../../scripts/install-daily-budget.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';

import {installAdminControls,readAdminControlSources,inspectAdminControlInstallation} from '../../scripts/install-admin-controls.mjs';
import {installManagedConnection} from '../../scripts/install-managed-connection.mjs';
import {installConnectionAuthorization} from '../../scripts/install-connection-authorization.mjs';
import {installKeywordOperations} from '../../scripts/install-keyword-operations.mjs';
import {inspectAdminControlsReadiness} from './autobid-admin-controls-readiness.mjs';
test('administrator controls add-on preserves prior receipts, installs exact private helpers and detects drift',
 {skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:4});await assertIsolatedAutobidPool(pool);t.after(()=>pool.end());
 const actor=randomUUID(),manifest=Object.fromEntries((await readStandaloneSourceManifest()).map(x=>[x.source,x.sha256]));
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[actor]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actor]);await pool.query('UPDATE kitsnode_member_private.deployment_profile SET source_manifest=$1::jsonb',[JSON.stringify(manifest)]);
 const credentials=await createRuntimeCredentials({pool,trustedProjectRef:'example',sourceConnectionUrl:process.env.KITS_AUTOBID_TEST_DB_URL,storeSecret:async()=>({commit:async()=>{},rollback:async()=>{}})});assert.equal(credentials.phase,'created');
 const base={pool,trustedAdminActorId:actor,runtimeOperationId:credentials.operationId};await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true WHERE singleton');for(const installer of [installManagedConnection,installConnectionAuthorization]){const p=await installer(base);assert.equal(p.phase,'preview',JSON.stringify(p));assert.equal((await installer({...base,apply:true,expectedSourceSha256:p.sourceSha256})).phase,'applied');}await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=false WHERE singleton');const history=await installPerformanceHistory(base);assert.equal(history.phase,'preview');assert.equal((await installPerformanceHistory({...base,apply:true,expectedSourceSha256:history.sourceSha256})).phase,'applied');
 // SQL API fixture only, never a real scheduler daemon.
 await pool.query("CREATE SCHEMA cron; CREATE TABLE cron.job(jobid bigserial PRIMARY KEY,jobname text,schedule text NOT NULL,command text NOT NULL,username text NOT NULL DEFAULT current_user,database text NOT NULL DEFAULT current_database(),active boolean NOT NULL DEFAULT true,nodename text NOT NULL DEFAULT 'localhost',nodeport integer NOT NULL DEFAULT current_setting('port')::integer,UNIQUE(jobname,username)); CREATE FUNCTION cron.schedule(schedule text,command text) RETURNS bigint LANGUAGE plpgsql SET search_path=pg_catalog AS $$DECLARE v bigint; BEGIN INSERT INTO cron.job(schedule,command) VALUES(schedule,command) RETURNING jobid INTO v; RETURN v; END$$;");
 const cron=async()=>({installed:true,available:true,timezoneUTC:true,host:'localhost'});
 const cleanup=await configurePerformanceHistoryCleanup({...base,probeCron:cron});assert.equal(cleanup.phase,'preview');assert.equal((await configurePerformanceHistoryCleanup({...base,probeCron:cron,apply:true,expectedSourceSha256:cleanup.sourceSha256})).phase,'applied');

 const daily=await installDailyBudget({...base,probeCron:cron});assert.equal(daily.phase,'preview');assert.equal((await installDailyBudget({...base,probeCron:cron,apply:true,expectedSourceSha256:daily.sourceSha256})).phase,'applied');
 const input={...base,probeCron:cron},preview=await installAdminControls(input);assert.equal(preview.phase,'preview',JSON.stringify(preview));
 await t.test('read-only preview and wrong review never create control helpers',async()=>{
  assert.equal((await installAdminControls({...input,apply:true,expectedSourceSha256:'f'.repeat(64)})).phase,'blocked');
  assert.equal((await pool.query("SELECT to_regprocedure('kitsnode_autobid_admin.recovery_session_absent(uuid,uuid)') AS fn")).rows[0].fn,null);
 });
 await t.test('failure in the second source rolls back the first helper and receipt',async()=>{
  const sources=await readAdminControlSources();sources[1].sql+='\nSELECT 1/0;';
  const digest=createHash('sha256').update(JSON.stringify(sources.map(s=>[s.source,createHash('sha256').update(s.sql).digest('hex')]))).digest('hex');
  assert.equal((await installAdminControls({...input,apply:true,expectedSourceSha256:digest,loadSources:async()=>sources})).phase,'failed');
  assert.equal((await pool.query("SELECT to_regprocedure('kitsnode_autobid_admin.canonical_control_json(jsonb)') AS fn")).rows[0].fn,null);
 });
 await t.test('preexisting partial function is blocked rather than overwritten',async()=>{
  await pool.query("CREATE FUNCTION kitsnode_autobid_admin.recovery_session_absent(uuid,uuid) RETURNS boolean LANGUAGE sql AS 'SELECT false'");
  assert.equal((await installAdminControls({...input,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'blocked');
  await pool.query('DROP FUNCTION kitsnode_autobid_admin.recovery_session_absent(uuid,uuid)');
 });
 await t.test('only the exact prior receipt can upgrade and a failed patch preserves old functions and receipt',async()=>{
  const sources=(await readAdminControlSources()).slice(0,2),oldSha=createHash('sha256').update(JSON.stringify(sources.map(s=>[s.source,createHash('sha256').update(s.sql).digest('hex')]))).digest('hex');
  assert.equal((await installAdminControls({...input,loadSources:async()=>sources,apply:true,expectedSourceSha256:oldSha})).phase,'applied');
  assert.equal((await installAdminControls(input)).phase,'preview');
  const broken=await readAdminControlSources();broken[2].sql+='\nSELECT 1/0;';const badSha=createHash('sha256').update(JSON.stringify(broken.map(s=>[s.source,createHash('sha256').update(s.sql).digest('hex')]))).digest('hex');
  assert.equal((await installAdminControls({...input,loadSources:async()=>broken,apply:true,expectedSourceSha256:badSha})).phase,'failed');
  assert.equal((await pool.query('SELECT source_sha256 FROM kitsnode_member_private.admin_controls_installation')).rows[0].source_sha256,oldSha);
  assert.equal((await installAdminControls({...input,loadSources:async()=>sources})).phase,'verified');
  const version3=(await readAdminControlSources()).slice(0,3),sha3=createHash('sha256').update(JSON.stringify(version3.map(s=>[s.source,createHash('sha256').update(s.sql).digest('hex')]))).digest('hex');
  assert.equal((await installAdminControls({...input,loadSources:async()=>version3,apply:true,expectedSourceSha256:sha3})).phase,'applied');
  assert.equal((await installAdminControls({...input,loadSources:async()=>version3})).phase,'verified');
 });
 await t.test('lost commit response remains pending until the exact receipt is read back',async()=>{
  const uncertain={connect:async()=>{const db=await pool.connect();return {query:async(...args)=>{const value=await db.query(...args);if(args[0]==='COMMIT')throw Error('PRIVATE lost commit');return value;},release:db.release.bind(db)};}};
  assert.equal((await installAdminControls({...input,pool:uncertain,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'admin_controls_commit_pending');
  const verified=await installAdminControls(input);assert.equal(verified.phase,'verified',JSON.stringify(verified));
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM cron.job')).rows[0].n,2);
  assert.equal((await pool.query('SELECT ready FROM kitsnode_member_private.protected_admin_registry_state')).rows[0].ready,false);
  assert.equal((await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate')).rows[0].enabled,false);
 });
 await t.test('restricted runtime readiness passes, then rejects function and direct-write privilege drift',async()=>{
  const limited={connect:async()=>{const db=await pool.connect();await db.query('SET ROLE kitsnode_autobid_config_server');return {query:db.query.bind(db),release:()=>{void db.query('RESET ROLE').then(()=>db.release(),()=>db.release(Error('reset_failed')));}};}};
  assert.equal((await inspectAdminControlsReadiness({pool:limited})).ready,true);
  await pool.query('GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.recovery_session_absent(uuid,uuid) TO anon');
  assert.equal((await inspectAdminControlsReadiness({pool:limited})).ready,false);assert.notEqual((await installAdminControls(input)).phase,'verified');
  await pool.query('REVOKE EXECUTE ON FUNCTION kitsnode_autobid_admin.recovery_session_absent(uuid,uuid) FROM anon');
  assert.equal((await installAdminControls(input)).phase,'verified');
  await pool.query('GRANT UPDATE(running) ON kitsnode_autobid_execution.rules TO kitsnode_autobid_config_server');
  assert.equal((await inspectAdminControlsReadiness({pool:limited})).ready,false);
  await pool.query('REVOKE UPDATE(running) ON kitsnode_autobid_execution.rules FROM kitsnode_autobid_config_server');
  assert.equal((await inspectAdminControlsReadiness({pool:limited})).ready,true);
 });
 await t.test('reviewed eight-source replacement verifies against immutable original controls receipt; missing receipt, body and ACL drift fail closed',async()=>{
  for(const name of ['20261202005139_autobid_rule_preparation.sql','20261202012142_autobid_execution_worker.sql'])await pool.query(await readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8'));
  const original=(await pool.query('SELECT * FROM kitsnode_member_private.admin_controls_installation')).rows;
  await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true WHERE singleton');
  const ops=await installKeywordOperations(base);assert.equal(ops.phase,'preview',JSON.stringify(ops));assert.equal((await installKeywordOperations({...base,apply:true,expectedSourceSha256:ops.sourceSha256})).phase,'applied');
  const inspect=async db=>inspectAdminControlInstallation(db,{names:['canonical_control_json','execution_control','recovery_session_absent'],sourceSha256:preview.sourceSha256});
  assert.equal((await inspect(pool)).installed,true);
  assert.deepEqual((await pool.query('SELECT * FROM kitsnode_member_private.admin_controls_installation')).rows,original);
  const limited={connect:async()=>{const db=await pool.connect();await db.query('SET ROLE kitsnode_autobid_config_server');return {query:db.query.bind(db),release:()=>{void db.query('RESET ROLE').then(()=>db.release(),()=>db.release(Error('reset_failed')));}};}};
  assert.equal((await inspectAdminControlsReadiness({pool:limited})).ready,true);
  const tx=await pool.connect();try{await tx.query('BEGIN');await tx.query('DELETE FROM kitsnode_member_private.keyword_operations_installation');await assert.rejects(inspect(tx),/unverified_scheduled_controls/);await tx.query('ROLLBACK');}finally{tx.release();}
  const scheduled=await readFile(new URL('../../supabase/migrations/20261204162847_autobid_scheduled_advertising_control.sql',import.meta.url),'utf8');
  await pool.query(scheduled.replace('BEGIN','BEGIN\n-- unreviewed fixture drift\n'));
  assert.equal((await inspect(pool)).installed,false);assert.equal((await inspectAdminControlsReadiness({pool:limited})).ready,false);
  await pool.query(scheduled);assert.equal((await inspect(pool)).installed,true);
  await pool.query('GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.execution_control(uuid,uuid,bigint,uuid,text,text,uuid,jsonb) TO anon');
  await assert.rejects(inspect(pool),/invalid_controls_catalog/);assert.equal((await inspectAdminControlsReadiness({pool:limited})).ready,false);
  await pool.query('REVOKE EXECUTE ON FUNCTION kitsnode_autobid_admin.execution_control(uuid,uuid,bigint,uuid,text,text,uuid,jsonb) FROM anon');
  assert.equal((await inspect(pool)).installed,true);assert.deepEqual((await pool.query('SELECT * FROM kitsnode_member_private.admin_controls_installation')).rows,original);
 });
});
