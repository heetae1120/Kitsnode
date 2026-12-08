import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {readStandaloneSourceManifest} from '../../scripts/provision-admin-standalone.mjs';
import {createRuntimeCredentials} from './autobid-runtime-credentials.mjs';
import {createWorkerCredentials} from './autobid-worker-credentials.mjs';
import {installPerformanceHistory} from '../../scripts/install-performance-history.mjs';
import {configurePerformanceHistoryCleanup} from '../../scripts/configure-performance-history-cleanup.mjs';
import {installDailyBudget} from '../../scripts/install-daily-budget.mjs';
import {installAdminControls} from '../../scripts/install-admin-controls.mjs';
import {installRulePreparation} from '../../scripts/install-rule-preparation.mjs';
import {installExecutionWorker} from '../../scripts/install-execution-worker.mjs';
import {manageExecutionGate} from '../../scripts/manage-execution-gate.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {readFile} from 'node:fs/promises';

test('reviewed gate lifecycle uses real receipts and restricted roles without changing execution records', {skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:60000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:4});await assertIsolatedAutobidPool(pool);t.after(()=>pool.end());
 const actor=randomUUID(),manifest=Object.fromEntries((await readStandaloneSourceManifest()).map(x=>[x.source,x.sha256]));
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[actor]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actor]);await pool.query('UPDATE kitsnode_member_private.deployment_profile SET source_manifest=$1::jsonb',[JSON.stringify(manifest)]);
 const vault=async()=>({commit:async()=>{},rollback:async()=>{}});
 const runtime=await createRuntimeCredentials({pool,trustedProjectRef:'example',sourceConnectionUrl:process.env.KITS_AUTOBID_TEST_DB_URL,storeSecret:vault});assert.equal(runtime.phase,'created');
 const base={pool,trustedAdminActorId:actor,runtimeOperationId:runtime.operationId};
 const h=await installPerformanceHistory(base);assert.equal((await installPerformanceHistory({...base,apply:true,expectedSourceSha256:h.sourceSha256})).phase,'applied');
 await pool.query("CREATE SCHEMA cron; CREATE TABLE cron.job(jobid bigserial PRIMARY KEY,jobname text,schedule text NOT NULL,command text NOT NULL,username text NOT NULL DEFAULT current_user,database text NOT NULL DEFAULT current_database(),active boolean NOT NULL DEFAULT true,nodename text NOT NULL DEFAULT 'localhost',nodeport integer NOT NULL DEFAULT current_setting('port')::integer,UNIQUE(jobname,username)); CREATE FUNCTION cron.schedule(schedule text,command text) RETURNS bigint LANGUAGE plpgsql SET search_path=pg_catalog AS $$DECLARE v bigint; BEGIN INSERT INTO cron.job(schedule,command) VALUES(schedule,command) RETURNING jobid INTO v; RETURN v; END$$;");
 const probeCron=async()=>({installed:true,available:true,timezoneUTC:true,host:'localhost'}),installInput={...base,probeCron};
 for(const install of [configurePerformanceHistoryCleanup,installDailyBudget,installAdminControls,installRulePreparation,installExecutionWorker]){const review=await install(installInput);assert.equal(review.phase,'preview',JSON.stringify(review));assert.equal((await install({...installInput,apply:true,expectedSourceSha256:review.sourceSha256})).phase,'applied');}
 const workerReview=await installExecutionWorker(installInput),worker=await createWorkerCredentials({pool,trustedAdminActorId:actor,trustedProjectRef:'example',sourceConnectionUrl:process.env.KITS_AUTOBID_TEST_DB_URL,expectedSourceSha256:workerReview.sourceSha256,storeSecret:vault});assert.equal(worker.phase,'created');
 const input={...base,workerOperationId:worker.operationId,probeCron};
 const reviewed=(review,extra={})=>({...input,apply:true,expectedGateVersion:review.gateVersion,approvedReviewDigest:review.reviewDigest,reviewedAtMs:review.reviewedAtMs,...extra});
 await t.test('default review cannot enable before separate administrator activation',async()=>{const p=await manageExecutionGate(input);assert.equal(p.phase,'blocked',JSON.stringify(p));assert.equal(p.checks.administrator_ready,false);assert.equal((await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate')).rows[0].enabled,false);});
 await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=1');
 await t.test('exact role/readiness/source review permits enable and later exact owner review disables',async()=>{
  const p=await manageExecutionGate(input);assert.equal(p.phase,'preview',JSON.stringify(p));assert.equal((await manageExecutionGate(reviewed(p))).phase,'enabled');
  const stop=await manageExecutionGate({...input,action:'disable'});assert.equal(stop.phase,'preview');assert.equal((await manageExecutionGate(reviewed(stop,{action:'disable'}))).phase,'disabled');
 });
 await t.test('ABA gate writes, changed registry and receipt tampering invalidate a review',async()=>{
  let p=await manageExecutionGate(input);await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=true');await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=false');assert.equal((await manageExecutionGate(reviewed(p))).code,'gate_review_mismatch');
  p=await manageExecutionGate(input);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET version=version+1');assert.equal((await manageExecutionGate(reviewed(p))).code,'gate_review_mismatch');
  const original=(await pool.query('SELECT source_sha256 FROM kitsnode_member_private.execution_worker_installation')).rows[0].source_sha256;await pool.query("UPDATE kitsnode_member_private.execution_worker_installation SET source_sha256=$1",['0'.repeat(64)]);assert.equal((await manageExecutionGate(input)).phase,'blocked');await pool.query('UPDATE kitsnode_member_private.execution_worker_installation SET source_sha256=$1',[original]);
 });
 await t.test('worker direct-write grants and configuration gate grants invalidate enable',async()=>{
  await pool.query('GRANT UPDATE(enabled) ON kitsnode_autobid_execution.gate TO kitsnode_autobid_worker');const a=await manageExecutionGate(input);assert.equal(a.phase,'blocked');assert.equal(a.checks.worker_readiness,false);await pool.query('REVOKE UPDATE(enabled) ON kitsnode_autobid_execution.gate FROM kitsnode_autobid_worker');
  await pool.query('GRANT UPDATE(enabled) ON kitsnode_autobid_execution.gate TO kitsnode_autobid_config_server');assert.equal((await manageExecutionGate(input)).phase,'blocked');await pool.query('REVOKE UPDATE(enabled) ON kitsnode_autobid_execution.gate FROM kitsnode_autobid_config_server');
 });
 await t.test('only exact reviewed rank helper is an allowed additional worker capability',async()=>{
  for(const name of ['20261204021355_autobid_advertising_profiles.sql','20261204023703_autobid_rank_observation_source.sql'])await pool.query(await readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8'));
  let p=await manageExecutionGate(input);assert.equal(p.phase,'preview',JSON.stringify(p));assert.equal(p.checks.worker_role_restricted,true);
  await pool.query('GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.rank_observation_worker(uuid,jsonb,integer) TO authenticated');p=await manageExecutionGate(input);assert.equal(p.phase,'blocked');assert.equal(p.checks.worker_role_restricted,false);await pool.query('REVOKE EXECUTE ON FUNCTION kitsnode_autobid_admin.rank_observation_worker(uuid,jsonb,integer) FROM authenticated');
  assert.equal((await manageExecutionGate(input)).phase,'preview');
 });
 await t.test('unknown attempt and budget stop remain intact while an unhealthy administrator can still stop the gate',async()=>{
  const owner=randomUUID(),connection=randomUUID(),rule=randomUUID(),generation=randomUUID(),delegation=randomUUID();await pool.query('INSERT INTO auth.users(id) VALUES($1)',[owner]);
  await pool.query("INSERT INTO kitsnode_autobid_admin.connections(id,owner_id,customer_id,ad_account_id,revision,connection_generation,delegation_generation,evidence_ref,terms_version,delegation_scope,delegation_expires_at) VALUES($1,$2,'123','123',1,$3,$4,'test','v1','test',clock_timestamp()+interval '1 hour')",[connection,owner,generation,delegation]);
  await pool.query("INSERT INTO kitsnode_autobid_execution.rules(id,connection_id,customer_id,connection_generation,delegation_generation,admin_registry_version,campaign_id,group_id,product_id,min_bid,max_bid,max_change,daily_budget_won,windows,confirmed_bid,stop_reason,stop_day) VALUES($1,$2,'123',$3,$4,1,'cmp-1','grp-1','nad-1',50,1000,100,1000,$5::jsonb,600,'daily_budget_reached',(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date)",[rule,connection,generation,delegation,JSON.stringify(fullWeekWindows({pcRank:1,mobileRank:2,maxBid:1000}))]);
  const stoppedReview=await manageExecutionGate(input);assert.equal(stoppedReview.phase,'preview');
  // Model a concurrent explicit start holding the same registry/gate locks.
  // The reviewed gate apply must re-check after that transaction releases.
  const starter=await pool.connect();await starter.query('BEGIN');await starter.query('SELECT ready FROM kitsnode_member_private.protected_admin_registry_state FOR SHARE');await starter.query('SELECT enabled FROM kitsnode_autobid_execution.gate FOR SHARE');await starter.query('UPDATE kitsnode_autobid_execution.rules SET running=true WHERE id=$1',[rule]);
  const racing=manageExecutionGate(reviewed(stoppedReview));await delay(20);await starter.query('COMMIT');starter.release();
  const raced=await racing;assert.equal(raced.phase,'blocked');assert.equal(raced.checks.rules_stopped,false);assert.equal((await pool.query('SELECT running FROM kitsnode_autobid_execution.rules WHERE id=$1',[rule])).rows[0].running,true);
  await pool.query('UPDATE kitsnode_autobid_execution.rules SET running=false WHERE id=$1',[rule]);
  await pool.query("INSERT INTO kitsnode_autobid_execution.attempts(id,rule_id,slot_id,slot_ms,rule_version,control_version,customer_id,product_id,connection_generation,delegation_generation,window_start_ms,window_end_ms,window_max_bid,before_bid,state) VALUES($1,$2,$3,0,0,0,'123','nad-1',$4,$5,0,600000,1000,600,'unconfirmed')",[randomUUID(),rule,randomUUID(),generation,delegation]);
  const p=await manageExecutionGate(input);assert.equal(p.phase,'blocked');assert.equal(p.checks.no_unresolved_attempts,false);
  await pool.query("UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 day' WHERE id=$1",[actor]);
  const snapshot=async()=>(await pool.query("SELECT jsonb_build_object('rules',(SELECT jsonb_agg(to_jsonb(r)) FROM kitsnode_autobid_execution.rules r),'attempts',(SELECT jsonb_agg(to_jsonb(a)) FROM kitsnode_autobid_execution.attempts a),'approvals',(SELECT jsonb_agg(to_jsonb(p)) FROM kitsnode_autobid_execution.rule_approvals p)) AS value")).rows[0].value;
  const before=await snapshot(),stop=await manageExecutionGate({...input,action:'disable'});assert.equal(stop.phase,'preview');assert.equal((await manageExecutionGate(reviewed(stop,{action:'disable'}))).phase,'disabled');assert.deepEqual(await snapshot(),before);
 });
 await t.test('restricted role cannot operate the maintenance gate and uncertain commit is never replayed',async()=>{
  const limited={connect:async()=>{const db=await pool.connect();await db.query('SET ROLE kitsnode_autobid_runtime');return {query:db.query.bind(db),release:()=>{void db.query('RESET ROLE').then(()=>db.release(),()=>db.release(Error('reset_failed')))}};}};
  assert.equal((await manageExecutionGate({...input,pool:limited,action:'disable'})).code,'owner_connection_required');
  const review=await manageExecutionGate({...input,action:'disable'}),uncertain={connect:async()=>{const db=await pool.connect();return {query:async(...args)=>{const value=await db.query(...args);if(args[0]==='COMMIT')throw Error('PRIVATE commit');return value},release:db.release.bind(db)};}};
  assert.equal((await manageExecutionGate(reviewed(review,{pool:uncertain,action:'disable'}))).phase,'gate_commit_pending');assert.equal((await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate')).rows[0].enabled,false);
 });
});
