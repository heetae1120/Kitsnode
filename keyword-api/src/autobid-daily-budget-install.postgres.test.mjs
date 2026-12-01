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

test('daily budget add-on installs stop-only privileges and a separate synthetic cache cleanup job atomically',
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
 const queries=[],guarded={connect:async()=>{const client=await pool.connect();return {query:async(sql,args)=>{queries.push(sql);if(/LOCK TABLE cron\.job|FROM cron\.job[^;]*FOR UPDATE|cron\.schedule\(\$1,\$2,\$3\)/i.test(sql))throw Object.assign(Error('PRIVATE forbidden cron write'),{code:'42501'});return client.query(sql,args);},release:client.release.bind(client)};}};
 const input={...base,pool:guarded,probeCron:cron};const preview=await installDailyBudget(input);assert.equal(preview.phase,'preview',JSON.stringify(preview));
 await t.test('preview and mismatched source review do not create budget objects',async()=>{
  assert.equal((await pool.query("SELECT to_regclass('kitsnode_autobid_execution.reported_daily_spend') AS relation")).rows[0].relation,null);
  assert.equal((await installDailyBudget({...input,apply:true,expectedSourceSha256:'f'.repeat(64)})).code,'daily_budget_review_mismatch');assert.equal((await pool.query('SELECT count(*)::int AS n FROM cron.job')).rows[0].n,1);
 });
 await t.test('foreign reserved name or command is never overwritten',async()=>{
  for(const named of [true,false]){
   await pool.query('INSERT INTO cron.job(jobname,schedule,command,username) VALUES($1,$2,$3,$4)',[named?dailyBudgetJob.name:null,dailyBudgetJob.schedule,named?'SELECT 1':dailyBudgetJob.command,'foreign']);
   assert.equal((await installDailyBudget({...input,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'blocked');
   assert.equal((await pool.query("SELECT count(*)::int AS n FROM cron.job WHERE username='foreign'")).rows[0].n,1);await pool.query("DELETE FROM cron.job WHERE username='foreign'");
  }
 });
 await t.test('source failure rolls back cache, stop helper, trigger, index and job together',async()=>{
  const source=await readDailyBudgetSource(),broken={...source,sql:source.sql+'\nSELECT 1/0;'},expectedSourceSha256=createHash('sha256').update(broken.sql).digest('hex');
  const value=await installDailyBudget({...input,apply:true,expectedSourceSha256,loadSource:async()=>broken});assert.equal(value.phase,'failed');assert.deepEqual(value.diagnostics,{stage:'add_on_sql',sqlstate:'22012'});
  assert.equal((await pool.query("SELECT to_regclass('kitsnode_autobid_execution.reported_daily_spend') AS relation")).rows[0].relation,null);assert.equal((await pool.query('SELECT count(*)::int AS n FROM cron.job')).rows[0].n,1);
 });
 await t.test('lost COMMIT reply is pending, and a read-only receipt recheck confirms the exact two independent jobs',async()=>{
  const uncertain={connect:async()=>{const client=await guarded.connect();return {query:async(sql,args)=>{const value=await client.query(sql,args);if(sql==='COMMIT')throw Error('PRIVATE lost commit');return value;},release:client.release.bind(client)};}};
  assert.equal((await installDailyBudget({...input,pool:uncertain,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'daily_budget_commit_pending');
  const verified=await installDailyBudget(input);assert.equal(verified.phase,'verified',JSON.stringify(verified));assert.equal((await installDailyBudget({...input,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'verified');
  assert.equal((await installPerformanceHistory(base)).phase,'verified');assert.equal((await configurePerformanceHistoryCleanup({...base,probeCron:cron})).phase,'verified');
  const jobs=(await pool.query('SELECT jobname,schedule,command,active FROM cron.job ORDER BY jobid')).rows;
  assert.deepEqual(jobs,[{jobname:null,schedule:cleanupJob.schedule,command:cleanupJob.command,active:true},{jobname:null,schedule:dailyBudgetJob.schedule,command:dailyBudgetJob.command,active:true}]);
  assert.equal((await pool.query('SELECT ready FROM kitsnode_member_private.protected_admin_registry_state')).rows[0].ready,false);assert.equal((await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate')).rows[0].enabled,false);
 });
 await t.test('application roles receive only the stop-only function, never direct execution writes or cleanup execution',async()=>{
  for(const role of ['anon','authenticated','service_role','kitsnode_autobid_config_server','kitsnode_autobid_runtime']){
   const allowed=(await pool.query("SELECT has_function_privilege($1,'kitsnode_autobid_admin.reported_daily_budget(uuid,uuid,bigint,jsonb,text,date,bigint,bigint)','EXECUTE') AS stop,has_table_privilege($1,'kitsnode_autobid_execution.reported_daily_spend','SELECT,INSERT,UPDATE,DELETE') AS direct,has_function_privilege($1,'kitsnode_autobid_admin.run_reported_budget_cleanup()','EXECUTE') AS cleanup",[role])).rows[0];
   assert.deepEqual(allowed,{stop:['kitsnode_autobid_config_server','kitsnode_autobid_runtime'].includes(role),direct:false,cleanup:false});
  }
 });
 await t.test('scheduled cache wrapper drains prior-day rows in bounded batches and preserves today',async()=>{
  const owner=randomUUID(),sid=randomUUID(),connectionId=randomUUID(),activeActor={id:actor,sessionId:sid,expiresAtMs:Date.now()+300000};
  await pool.query('INSERT INTO auth.users(id) VALUES($1)',[owner]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,actor]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true WHERE singleton');
  const admin=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:actor});
  assert.equal((await admin.recordConnection({actor:activeActor,connectionId,ownerId:owner,customerId:'940202',adAccountId:'940303',expectedRevision:0,operationId:randomUUID(),evidence:{reference:'synthetic cleanup cache',termsVersion:'fixture-v1',scope:'configuration only',expiresAt:new Date(Date.now()+300000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:false}})).ok,true);
  await pool.query("INSERT INTO kitsnode_autobid_execution.reported_daily_spend(connection_id,product_id,owner_id,customer_id,ad_account_id,connection_revision,connection_generation,delegation_generation,registry_version,campaign_id,group_id,day_kst,spend_won,observed_at_ms) SELECT c.id,'nad-cache-'||n,c.owner_id,c.customer_id,c.ad_account_id,c.revision,c.connection_generation,c.delegation_generation,0,'cmp-cache','grp-cache',(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date-CASE WHEN n<=1002 THEN 1 ELSE 0 END,10,0 FROM kitsnode_autobid_admin.connections c CROSS JOIN generate_series(1,1003) n WHERE c.id=$1",[connectionId]);
  assert.equal((await pool.query('SELECT kitsnode_autobid_admin.run_reported_budget_cleanup() AS removed')).rows[0].removed,1002);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM kitsnode_autobid_execution.reported_daily_spend WHERE connection_id=$1',[connectionId])).rows[0].n,1);
  await pool.query('DELETE FROM kitsnode_autobid_admin.operations WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId]);await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);await pool.query('DELETE FROM auth.users WHERE id=$1',[owner]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=false WHERE singleton');
  assert.equal((await installDailyBudget(input)).phase,'verified');
 });
 await t.test('changed source, job or helper definitions are refused without automatic repair',async()=>{
  const source=await readDailyBudgetSource();assert.equal((await installDailyBudget({...input,loadSource:async()=>({...source,sql:source.sql+'\n-- changed'})})).phase,'blocked');
  await pool.query('UPDATE cron.job SET nodeport=nodeport+1 WHERE command=$1',[dailyBudgetJob.command]);assert.equal((await installDailyBudget(input)).phase,'blocked');await pool.query("UPDATE cron.job SET nodeport=current_setting('port')::int WHERE command=$1",[dailyBudgetJob.command]);
  await pool.query("ALTER FUNCTION kitsnode_autobid_admin.run_reported_budget_cleanup() SET lock_timeout='3s'");assert.equal((await installDailyBudget(input)).phase,'blocked');await pool.query("ALTER FUNCTION kitsnode_autobid_admin.run_reported_budget_cleanup() SET lock_timeout='2s'");assert.equal((await installDailyBudget(input)).phase,'verified');
  assert.equal(queries.some(sql=>/LOCK TABLE cron\.job|FROM cron\.job[^;]*FOR UPDATE|cron\.schedule\(\$1,\$2,\$3\)/i.test(sql)),false);
 });
});
