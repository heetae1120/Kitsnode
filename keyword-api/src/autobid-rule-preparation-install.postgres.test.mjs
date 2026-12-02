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
test('rule preparation add-on installs private snapshots atomically and preserves prior jobs and controls',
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
 const input={...base,probeCron:cron},preview=await installRulePreparation(input);assert.equal(preview.phase,'preview',JSON.stringify(preview));
 await t.test('preview and wrong review do not create preparations or jobs',async()=>{
  assert.equal((await installRulePreparation({...input,apply:true,expectedSourceSha256:'f'.repeat(64)})).phase,'blocked');
  assert.equal((await pool.query("SELECT to_regclass('kitsnode_autobid_execution.rule_preparations') AS object")).rows[0].object,null);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM cron.job')).rows[0].n,2);
 });
 await t.test('reserved foreign scheduler definitions are never overwritten',async()=>{
  await pool.query('INSERT INTO cron.job(jobname,schedule,command,username) VALUES($1,$2,$3,$4)',[preparationCleanupJob.name,'0 0 * * *','SELECT 1','foreign']);
  assert.equal((await installRulePreparation({...input,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'blocked');await pool.query("DELETE FROM cron.job WHERE username='foreign'");
 });
 await t.test('SQL failure rolls back table, functions, trigger, index, receipt and scheduling',async()=>{
  const source=await readRulePreparationSource();source.sql+='\nSELECT 1/0;';const digest=createHash('sha256').update(source.sql).digest('hex');
  assert.equal((await installRulePreparation({...input,loadSource:async()=>source,apply:true,expectedSourceSha256:digest})).phase,'failed');
  assert.equal((await pool.query("SELECT to_regclass('kitsnode_autobid_execution.rule_preparations') AS object")).rows[0].object,null);
 });
 await t.test('commit uncertainty stays pending and exact read-only receipt confirms all three jobs',async()=>{
  const uncertain={connect:async()=>{const db=await pool.connect();return {query:async(...args)=>{const v=await db.query(...args);if(args[0]==='COMMIT')throw Error('PRIVATE lost commit');return v;},release:db.release.bind(db)};}};
  assert.equal((await installRulePreparation({...input,pool:uncertain,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'rule_preparation_commit_pending');
  assert.equal((await installRulePreparation(input)).phase,'verified');assert.equal((await installAdminControls(input)).phase,'verified');assert.equal((await installDailyBudget(input)).phase,'verified');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM cron.job WHERE active')).rows[0].n,3);
 });
 await t.test('runtime readiness rejects public helper grants, direct snapshot columns, and disabled lifecycle trigger',async()=>{
  const limited={connect:async()=>{const db=await pool.connect();await db.query('SET ROLE kitsnode_autobid_config_server');return {query:db.query.bind(db),release:()=>{void db.query('RESET ROLE').then(()=>db.release(),()=>db.release(Error('reset_failed')));}};}};
  const ready=await inspectRulePreparationReadiness({pool:limited});assert.equal(ready.ready,true,JSON.stringify(ready));
  await pool.query('GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.purge_rule_preparations(integer) TO anon');assert.equal((await inspectRulePreparationReadiness({pool:limited})).ready,false);assert.notEqual((await installRulePreparation(input)).phase,'verified');await pool.query('REVOKE EXECUTE ON FUNCTION kitsnode_autobid_admin.purge_rule_preparations(integer) FROM anon');
  await pool.query('GRANT SELECT(binding) ON kitsnode_autobid_execution.rule_preparations TO kitsnode_autobid_config_server');assert.equal((await inspectRulePreparationReadiness({pool:limited})).ready,false);await pool.query('REVOKE SELECT(binding) ON kitsnode_autobid_execution.rule_preparations FROM kitsnode_autobid_config_server');
  await pool.query('ALTER TABLE kitsnode_autobid_admin.connections DISABLE TRIGGER clear_rule_preparations_on_change');assert.equal((await inspectRulePreparationReadiness({pool:limited})).ready,false);await pool.query('ALTER TABLE kitsnode_autobid_admin.connections ENABLE TRIGGER clear_rule_preparations_on_change');assert.equal((await inspectRulePreparationReadiness({pool:limited})).ready,true);
 });
 await t.test('bounded scheduled cleanup removes expired rows and preserves unexpired snapshots',async()=>{
  const conn=randomUUID();await pool.query("INSERT INTO kitsnode_autobid_admin.connections(id,owner_id,customer_id,ad_account_id,revision,connection_generation,delegation_generation,evidence_ref,terms_version,delegation_scope,delegation_expires_at) VALUES($1,$2,'99001','99002',1,$3,$4,'fixture','fixture','fixture',clock_timestamp()+interval '1 hour')",[conn,actor,randomUUID(),randomUUID()]);
  await pool.query("INSERT INTO kitsnode_autobid_execution.rule_preparations(id,actor_id,session_id,connection_id,product_id,binding,settings,rule_id,rule_version,control_version,current_bid,observed_at_ms,expires_at_ms,stage) SELECT md5(n::text)::uuid,$1,md5(('session'||n)::text)::uuid,$2,'nad-cleanup','{}','{}',md5(('rule'||n)::text)::uuid,-1,-1,100,base-100000,base, 'prepared' FROM generate_series(1,1003) n CROSS JOIN LATERAL(SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint+CASE WHEN n<=1002 THEN -1000 ELSE 3600000 END AS base) clock",[actor,conn]);
  await pool.query(preparationCleanupJob.command);assert.equal((await pool.query('SELECT count(*)::int AS n FROM kitsnode_autobid_execution.rule_preparations WHERE connection_id=$1',[conn])).rows[0].n,1);
  await pool.query('UPDATE kitsnode_autobid_admin.connections SET active=false WHERE id=$1',[conn]);assert.equal((await pool.query('SELECT count(*)::int AS n FROM kitsnode_autobid_execution.rule_preparations WHERE connection_id=$1',[conn])).rows[0].n,0);
  await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1',[conn]);
 });
 assert.equal((await pool.query('SELECT ready FROM kitsnode_member_private.protected_admin_registry_state')).rows[0].ready,false);assert.equal((await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate')).rows[0].enabled,false);
});
