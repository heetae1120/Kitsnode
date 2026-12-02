import {readFile,writeFile,realpath} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {readStandaloneSourceManifest} from '../../scripts/provision-admin-standalone.mjs';
import {createRuntimeCredentials} from './autobid-runtime-credentials.mjs';
import {installPerformanceHistory} from '../../scripts/install-performance-history.mjs';
import {configurePerformanceHistoryCleanup,cleanupJob} from '../../scripts/configure-performance-history-cleanup.mjs';
import {installDailyBudget,dailyBudgetJob,readDailyBudgetSource} from '../../scripts/install-daily-budget.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';

import {installAdminControls,readAdminControlSources} from '../../scripts/install-admin-controls.mjs';
import {inspectAdminControlsReadiness} from './autobid-admin-controls-readiness.mjs';
import {installRulePreparation,readRulePreparationSource,preparationCleanupJob} from '../../scripts/install-rule-preparation.mjs';
import {inspectRulePreparationReadiness} from './autobid-rule-preparation-readiness.mjs';
import {installExecutionWorker,readExecutionWorkerSource} from '../../scripts/install-execution-worker.mjs';
import {inspectExecutionWorkerReadiness} from './autobid-worker-readiness.mjs';
import {createWorkerCredentials} from './autobid-worker-credentials.mjs';
test('worker installation preserves configuration privileges and issues separate recoverable credentials',
 {skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:4});await assertIsolatedAutobidPool(pool);t.after(()=>pool.end());
 const actor=randomUUID(),manifest=Object.fromEntries((await readStandaloneSourceManifest()).map(x=>[x.source,x.sha256]));
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[actor]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actor]);await pool.query('UPDATE kitsnode_member_private.deployment_profile SET source_manifest=$1::jsonb',[JSON.stringify(manifest)]);
 const credentials=await createRuntimeCredentials({pool,trustedProjectRef:'example',sourceConnectionUrl:process.env.KITS_AUTOBID_TEST_DB_URL,storeSecret:async()=>({commit:async()=>{},rollback:async()=>{}})});assert.equal(credentials.phase,'created');
 const base={pool,trustedAdminActorId:actor,runtimeOperationId:credentials.operationId};const history=await installPerformanceHistory(base);assert.equal(history.phase,'preview');assert.equal((await installPerformanceHistory({...base,apply:true,expectedSourceSha256:history.sourceSha256})).phase,'applied');
 // SQL API fixture only, never a real scheduler daemon.
 await pool.query("CREATE SCHEMA cron; CREATE TABLE cron.job(jobid bigserial PRIMARY KEY,jobname text,schedule text NOT NULL,command text NOT NULL,username text NOT NULL DEFAULT current_user,database text NOT NULL DEFAULT current_database(),active boolean NOT NULL DEFAULT true,nodename text NOT NULL DEFAULT 'localhost',nodeport integer NOT NULL DEFAULT current_setting('port')::integer,UNIQUE(jobname,username)); CREATE FUNCTION cron.schedule(schedule text,command text) RETURNS bigint LANGUAGE plpgsql SET search_path=pg_catalog AS $$DECLARE v bigint; BEGIN INSERT INTO cron.job(schedule,command) VALUES(schedule,command) RETURNING jobid INTO v; RETURN v; END$$;");
 const cron=async()=>({installed:true,available:true,timezoneUTC:true,host:'localhost'});
 const cleanup=await configurePerformanceHistoryCleanup({...base,probeCron:cron});assert.equal(cleanup.phase,'preview');assert.equal((await configurePerformanceHistoryCleanup({...base,probeCron:cron,apply:true,expectedSourceSha256:cleanup.sourceSha256})).phase,'applied');

 const daily=await installDailyBudget({...base,probeCron:cron});assert.equal(daily.phase,'preview');assert.equal((await installDailyBudget({...base,probeCron:cron,apply:true,expectedSourceSha256:daily.sourceSha256})).phase,'applied');

 const controls=await installAdminControls({...base,probeCron:cron});assert.equal(controls.phase,'preview');assert.equal((await installAdminControls({...base,probeCron:cron,apply:true,expectedSourceSha256:controls.sourceSha256})).phase,'applied');

 const preparation=await installRulePreparation({...base,probeCron:cron});assert.equal(preparation.phase,'preview');assert.equal((await installRulePreparation({...base,probeCron:cron,apply:true,expectedSourceSha256:preparation.sourceSha256})).phase,'applied');
 const input={...base,probeCron:cron},preview=await installExecutionWorker(input);assert.equal(preview.phase,'preview',JSON.stringify(preview));
 await t.test('review mismatch and unrelated existing worker group cannot be overwritten',async()=>{
  assert.equal((await installExecutionWorker({...input,apply:true,expectedSourceSha256:'f'.repeat(64)})).phase,'blocked');
  await pool.query('CREATE ROLE kitsnode_autobid_execution_worker NOLOGIN');assert.equal((await installExecutionWorker({...input,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'blocked');await pool.query('DROP ROLE kitsnode_autobid_execution_worker');
 });
 await t.test('failed source rolls back role, functions and private receipt together',async()=>{
  const source=await readExecutionWorkerSource();source.sql+='\nSELECT 1/0;';const digest=createHash('sha256').update(source.sql).digest('hex');assert.equal((await installExecutionWorker({...input,loadSource:async()=>source,apply:true,expectedSourceSha256:digest})).phase,'failed');assert.equal((await pool.query("SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kitsnode_autobid_execution_worker') AS present")).rows[0].present,false);
 });
 await t.test('lost commit response remains pending until receipt proves exact worker capability',async()=>{
  const uncertain={connect:async()=>{const db=await pool.connect();return {query:async(...args)=>{const value=await db.query(...args);if(args[0]==='COMMIT')throw Error('PRIVATE commit');return value;},release:db.release.bind(db)};}};
  assert.equal((await installExecutionWorker({...input,pool:uncertain,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'execution_worker_commit_pending');
  const verified=await installExecutionWorker(input);assert.equal(verified.phase,'verified',JSON.stringify(verified));assert.equal((await installRulePreparation(input)).phase,'verified');assert.equal((await pool.query('SELECT count(*)::int AS n FROM cron.job')).rows[0].n,3);
 });
 await t.test('RPC-only readiness rejects direct columns, configuration membership and public RPC execution',async()=>{
  const limited={connect:async()=>{const db=await pool.connect();await db.query('SET ROLE kitsnode_autobid_execution_worker');return {query:db.query.bind(db),release:()=>{void db.query('RESET ROLE').then(()=>db.release(),()=>db.release(Error('reset_failed')));}};}};
  const ready=await inspectExecutionWorkerReadiness({pool:limited});assert.equal(ready.ready,true,JSON.stringify(ready));
  await pool.query('GRANT SELECT(running) ON kitsnode_autobid_execution.rules TO kitsnode_autobid_execution_worker');assert.equal((await inspectExecutionWorkerReadiness({pool:limited})).ready,false);await pool.query('REVOKE SELECT(running) ON kitsnode_autobid_execution.rules FROM kitsnode_autobid_execution_worker');
  await pool.query('GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.worker_action(uuid,text,jsonb) TO kitsnode_autobid_config_server');assert.equal((await inspectExecutionWorkerReadiness({pool:limited})).ready,false);await pool.query('REVOKE EXECUTE ON FUNCTION kitsnode_autobid_admin.worker_action(uuid,text,jsonb) FROM kitsnode_autobid_config_server');
  await pool.query('GRANT kitsnode_autobid_config_server TO kitsnode_autobid_execution_worker');assert.equal((await inspectExecutionWorkerReadiness({pool:limited})).ready,false);await pool.query('REVOKE kitsnode_autobid_config_server FROM kitsnode_autobid_execution_worker');
  assert.equal((await inspectExecutionWorkerReadiness({pool:limited})).ready,true);assert.equal((await installExecutionWorker(input)).phase,'verified');
 });
 await t.test('public Auth function execution remains inaccessible without schema usage and readiness detects an effective grant',async()=>{
  const limited={connect:async()=>{const db=await pool.connect();await db.query('SET ROLE kitsnode_autobid_execution_worker');return {query:db.query.bind(db),release:()=>{void db.query('RESET ROLE').then(()=>db.release(),()=>db.release(Error('reset_failed')));}};}};
  await pool.query("CREATE FUNCTION auth.worker_fixture_public_helper() RETURNS boolean LANGUAGE sql AS 'SELECT true'");
  try{
   const privileges=(await pool.query("SELECT has_function_privilege('kitsnode_autobid_execution_worker','auth.worker_fixture_public_helper()','EXECUTE') AS bare_execute,has_schema_privilege('kitsnode_autobid_execution_worker','auth','USAGE') AS schema_usage")).rows[0];assert.deepEqual(privileges,{bare_execute:true,schema_usage:false});
   const guarded=await limited.connect();try{await assert.rejects(guarded.query('SELECT auth.worker_fixture_public_helper()'),e=>e.code==='42501');}finally{guarded.release();}
   assert.equal((await inspectExecutionWorkerReadiness({pool:limited})).ready,true);assert.equal((await installExecutionWorker(input)).phase,'verified');
   await pool.query('GRANT USAGE ON SCHEMA auth TO kitsnode_autobid_execution_worker');
   assert.equal((await inspectExecutionWorkerReadiness({pool:limited})).ready,false);assert.notEqual((await installExecutionWorker(input)).phase,'verified');
  }finally{await pool.query('REVOKE USAGE ON SCHEMA auth FROM kitsnode_autobid_execution_worker');await pool.query('DROP FUNCTION auth.worker_fixture_public_helper()');}
  assert.equal((await inspectExecutionWorkerReadiness({pool:limited})).ready,true);assert.equal((await installExecutionWorker(input)).phase,'verified');
 });
 await t.test('credential staging failure rolls back login without affecting existing app credentials',async()=>{
  const issued=await createWorkerCredentials({pool,trustedAdminActorId:actor,trustedProjectRef:'example',sourceConnectionUrl:process.env.KITS_AUTOBID_TEST_DB_URL,expectedSourceSha256:preview.sourceSha256,storeSecret:async()=>{throw Error('PRIVATE vault')}});assert.equal(issued.phase,'credential_commit_pending');assert.equal((await pool.query("SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kitsnode_autobid_worker') AS present")).rows[0].present,false);assert.equal((await pool.query("SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kitsnode_autobid_runtime') AS present")).rows[0].present,true);
 });
 await t.test('separate login gets only worker membership, binds vault operation and never rotates on retry',async()=>{
  let stored,committed=false;const issued=await createWorkerCredentials({pool,trustedAdminActorId:actor,trustedProjectRef:'example',sourceConnectionUrl:process.env.KITS_AUTOBID_TEST_DB_URL,expectedSourceSha256:preview.sourceSha256,storeSecret:async value=>{stored=value;return {commit:async()=>{committed=true},rollback:async()=>{throw Error('must not rollback')}}}});assert.equal(issued.phase,'created',JSON.stringify(issued));assert.equal(committed,true);assert.equal(stored.roleName,'kitsnode_autobid_worker');assert.equal(new URL(stored.databaseUrl).username,stored.roleName);
  const hbaFile=await realpath((await pool.query('SHOW hba_file')).rows[0].hba_file),basePath=await realpath(process.platform==='win32'?path.join(process.env.PUBLIC||'C:\\Users\\Public','kitsnode-autobid-test-temp'):os.tmpdir());
  assert.equal(path.dirname(path.dirname(path.dirname(hbaFile))),basePath);assert.match(path.basename(path.dirname(path.dirname(hbaFile))),/^kitsnode-autobid-pg-/);assert.equal(path.basename(hbaFile),'pg_hba.conf');
  const oldHba=await readFile(hbaFile),before=(await pool.query('SELECT pg_conf_load_time() AS at')).rows[0].at.getTime();await writeFile(hbaFile,Buffer.concat([Buffer.from('host all kitsnode_autobid_worker 127.0.0.1/32 scram-sha-256\n'),oldHba]));await pool.query('SELECT pg_reload_conf()');
  let loaded=false;for(let i=0;i<40;i++){await delay(50);if((await pool.query('SELECT pg_conf_load_time() AS at')).rows[0].at.getTime()>before){loaded=true;break;}}assert.equal(loaded,true);
  const workerPool=new pg.Pool({connectionString:stored.databaseUrl,max:1});try{const badUrl=new URL(stored.databaseUrl);badUrl.password='wrong-password';const bad=new pg.Pool({connectionString:badUrl.href,max:1,connectionTimeoutMillis:2000});try{await assert.rejects(bad.query('SELECT 1'),e=>e.code==='28P01');}finally{await bad.end();}
const ready=await inspectExecutionWorkerReadiness({pool:workerPool,operationId:issued.operationId});assert.equal(ready.ready,true,JSON.stringify(ready));assert.equal((await inspectExecutionWorkerReadiness({pool:workerPool,operationId:randomUUID()})).ready,false);await assert.rejects(workerPool.query('SELECT * FROM auth.sessions'),e=>e.code==='42501');await assert.rejects(workerPool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=true'),e=>e.code==='42501');}finally{await workerPool.end();await writeFile(hbaFile,oldHba);await pool.query('SELECT pg_reload_conf()');}
  assert.equal((await createWorkerCredentials({pool,trustedAdminActorId:actor,trustedProjectRef:'example',sourceConnectionUrl:process.env.KITS_AUTOBID_TEST_DB_URL,expectedSourceSha256:preview.sourceSha256,storeSecret:async()=>{throw Error('must not stage twice')}})).phase,'blocked');assert.equal((await installExecutionWorker(input)).phase,'verified');
 });
 assert.equal((await pool.query('SELECT ready FROM kitsnode_member_private.protected_admin_registry_state')).rows[0].ready,false);assert.equal((await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate')).rows[0].enabled,false);
});
