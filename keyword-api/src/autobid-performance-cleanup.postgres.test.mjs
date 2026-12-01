import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {readStandaloneSourceManifest} from '../../scripts/provision-admin-standalone.mjs';
import {createRuntimeCredentials} from './autobid-runtime-credentials.mjs';
import {installPerformanceHistory} from '../../scripts/install-performance-history.mjs';
import {configurePerformanceHistoryCleanup,cleanupJob,readCleanupSource} from '../../scripts/configure-performance-history-cleanup.mjs';

test('daily cleanup installs exact synthetic cron catalog and removes only expired rows',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:4});await assertIsolatedAutobidPool(pool);t.after(()=>pool.end());
 const actor=randomUUID(),manifest=Object.fromEntries((await readStandaloneSourceManifest()).map(x=>[x.source,x.sha256]));
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[actor]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actor]);
 await pool.query('UPDATE kitsnode_member_private.deployment_profile SET source_manifest=$1::jsonb',[JSON.stringify(manifest)]);
 const credentials=await createRuntimeCredentials({pool,trustedProjectRef:'example',sourceConnectionUrl:process.env.KITS_AUTOBID_TEST_DB_URL,storeSecret:async()=>({commit:async()=>{},rollback:async()=>{}})});assert.equal(credentials.phase,'created');
 const base={pool,trustedAdminActorId:actor,runtimeOperationId:credentials.operationId};const historyPreview=await installPerformanceHistory(base);assert.equal(historyPreview.phase,'preview');assert.equal((await installPerformanceHistory({...base,apply:true,expectedSourceSha256:historyPreview.sourceSha256})).phase,'applied');
 // Synthetic cron SQL API only. This fixture does not claim a pg_cron daemon ran.
 await pool.query(`CREATE SCHEMA cron; CREATE TABLE cron.job(jobid bigserial PRIMARY KEY,jobname text,schedule text NOT NULL,command text NOT NULL,username text NOT NULL DEFAULT current_user,database text NOT NULL DEFAULT current_database(),active boolean NOT NULL DEFAULT true,nodename text NOT NULL DEFAULT 'localhost',nodeport integer NOT NULL DEFAULT current_setting('port')::integer,UNIQUE(jobname,username));
 CREATE FUNCTION cron.schedule(schedule text,command text) RETURNS bigint LANGUAGE plpgsql SET search_path=pg_catalog AS $$DECLARE v bigint; BEGIN INSERT INTO cron.job(schedule,command) VALUES(schedule,command) RETURNING jobid INTO v; RETURN v; END$$;
 CREATE FUNCTION cron.schedule(job_name text,schedule text,command text) RETURNS bigint LANGUAGE plpgsql SET search_path=pg_catalog AS $$DECLARE v bigint; BEGIN INSERT INTO cron.job(jobname,schedule,command) VALUES(job_name,schedule,command) ON CONFLICT(jobname,username) DO UPDATE SET schedule=excluded.schedule,command=excluded.command RETURNING jobid INTO v; RETURN v; END$$;`);
 const commands=[],guarded={connect:async()=>{const client=await pool.connect();return {query:async(sql,args)=>{commands.push(sql);if(/LOCK TABLE cron\.job|FROM cron\.job[^;]*FOR UPDATE|cron\.schedule\(\$1,\$2,\$3\)/i.test(sql))throw Object.assign(Error('PRIVATE forbidden cron write'),{code:'42501'});return client.query(sql,args);},release:client.release.bind(client)};}};
 const input={...base,pool:guarded,probeCron:async()=>({installed:true,available:true,timezoneUTC:true,host:'localhost'})};const preview=await configurePerformanceHistoryCleanup(input);assert.equal(preview.phase,'preview',JSON.stringify(preview));assert.equal((await pool.query('SELECT count(*)::int AS n FROM cron.job')).rows[0].n,0);
 await t.test('foreign same-name job is not overwritten',async()=>{
  await pool.query('INSERT INTO cron.job(jobname,schedule,command,username) VALUES($1,$2,$3,$4)',[cleanupJob.name,'* * * * *','SELECT 123','foreign']);
  assert.equal((await configurePerformanceHistoryCleanup({...input,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'blocked');
  assert.equal((await pool.query('SELECT command FROM cron.job')).rows[0].command,'SELECT 123');await pool.query('DELETE FROM cron.job');
  await pool.query('INSERT INTO cron.job(schedule,command,username) VALUES($1,$2,$3)',[cleanupJob.schedule,cleanupJob.command,'foreign']);
  assert.equal((await configurePerformanceHistoryCleanup({...input,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'blocked');assert.equal((await pool.query('SELECT username FROM cron.job')).rows[0].username,'foreign');await pool.query('DELETE FROM cron.job');
 });
 await t.test('a competing unnamed job remains untouched while our duplicate append rolls back',async()=>{
  let inserted=false;
  const race={connect:async()=>{const client=await guarded.connect();return {query:async(sql,args)=>{
   if(sql==='SELECT cron.schedule($1,$2)::text AS job_id'&&!inserted){inserted=true;await pool.query('INSERT INTO cron.job(schedule,command,username) VALUES($1,$2,$3)',[cleanupJob.schedule,cleanupJob.command,'foreign']);}
   return client.query(sql,args);
  },release:client.release.bind(client)};}};
  const result=await configurePerformanceHistoryCleanup({...input,pool:race,apply:true,expectedSourceSha256:preview.sourceSha256});assert.equal(result.phase,'failed');assert.equal(result.diagnostics.stage,'verify_installation');
  const rows=(await pool.query('SELECT username FROM cron.job')).rows;assert.deepEqual(rows,[{username:'foreign'}]);
  assert.equal((await pool.query("SELECT to_regclass('kitsnode_member_private.performance_cleanup_installation') AS relation")).rows[0].relation,null);await pool.query('DELETE FROM cron.job');
 });
 await t.test('source failure rolls back new helper and receipt without creating a cron job',async()=>{
  const source=await readCleanupSource(),broken={...source,sql:source.sql+'\nSELECT 1/0;'};
  const expectedSourceSha256=createHash('sha256').update(broken.sql).digest('hex');
  const failed=await configurePerformanceHistoryCleanup({...input,apply:true,expectedSourceSha256,loadSource:async()=>broken});assert.equal(failed.phase,'failed');assert.deepEqual(failed.diagnostics,{stage:'add_on_sql',sqlstate:'22012'});
  assert.equal((await pool.query("SELECT to_regclass('kitsnode_member_private.performance_cleanup_installation') AS relation")).rows[0].relation,null);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM cron.job')).rows[0].n,0);
 });
 await t.test('apply records exact job, reverify is idempotent and preserves history receipt',async()=>{
  const uncertain={connect:async()=>{const client=await guarded.connect();return {query:async(sql,args)=>{const value=await client.query(sql,args);if(sql==='COMMIT')throw Error('PRIVATE lost commit reply');return value;},release:client.release.bind(client)};}};
  assert.equal((await configurePerformanceHistoryCleanup({...input,pool:uncertain,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'cleanup_commit_pending');
  assert.equal((await configurePerformanceHistoryCleanup(input)).phase,'verified');assert.equal((await installPerformanceHistory(base)).phase,'verified');
  assert.equal((await configurePerformanceHistoryCleanup({...input,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'verified');
  const job=(await pool.query('SELECT jobname,schedule,command,active FROM cron.job')).rows[0];assert.deepEqual(job,{jobname:null,schedule:cleanupJob.schedule,command:cleanupJob.command,active:true});
  assert.equal(commands.some(sql=>/LOCK TABLE cron\.job|FROM cron\.job[^;]*FOR UPDATE|cron\.schedule\(\$1,\$2,\$3\)/i.test(sql)),false);
  assert.equal((await pool.query('SELECT ready FROM kitsnode_member_private.protected_admin_registry_state')).rows[0].ready,false);assert.equal((await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate')).rows[0].enabled,false);
 });
 await t.test('bounded helper deletes expired metrics while retaining unexpired data and denying app roles',async()=>{
  const payload={status:'no_data',hours:[],sourceTimes:{compTm:null,cycleBaseTm:null}};
  await pool.query("INSERT INTO kitsnode_autobid_admin.performance_days(metric_date,observed_at_ms,payload) SELECT (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date-$1::integer,0,$2::jsonb FROM generate_series(1,$3)",[365,JSON.stringify(payload),1203]);
  await pool.query("INSERT INTO kitsnode_autobid_admin.performance_days(metric_date,observed_at_ms,payload) VALUES((clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date-364,0,$1::jsonb)",[JSON.stringify(payload)]);
  assert.equal((await pool.query('SELECT kitsnode_autobid_admin.run_performance_history_cleanup() AS removed')).rows[0].removed,1203);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM kitsnode_autobid_admin.performance_days')).rows[0].n,1);
  assert.equal((await pool.query('SELECT last_removed FROM kitsnode_member_private.performance_cleanup_installation')).rows[0].last_removed,1203);
  assert.equal((await configurePerformanceHistoryCleanup(input)).phase,'verified');
  for(const role of ['anon','authenticated','service_role','kitsnode_autobid_config_server','kitsnode_autobid_runtime'])assert.equal((await pool.query("SELECT has_function_privilege($1,'kitsnode_autobid_admin.run_performance_history_cleanup()','EXECUTE') AS allowed",[role])).rows[0].allowed,false);
 });
 await t.test('concurrent helper lock causes no overlapping deletion and changed jobs are not repaired',async()=>{
  const holder=await pool.connect();await holder.query('BEGIN');await holder.query("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-performance-history-expiry-v1',0))");
  try{assert.equal((await pool.query('SELECT kitsnode_autobid_admin.run_performance_history_cleanup() AS removed')).rows[0].removed,0);}finally{await holder.query('ROLLBACK');holder.release();}
  await pool.query('UPDATE cron.job SET nodeport=nodeport+1');assert.equal((await configurePerformanceHistoryCleanup(input)).phase,'blocked');await pool.query("UPDATE cron.job SET nodeport=current_setting('port')::integer");
  await pool.query("UPDATE cron.job SET nodename='/var/run/postgresql'");assert.equal((await configurePerformanceHistoryCleanup({...input,probeCron:async()=>({installed:true,available:true,timezoneUTC:true,host:'/var/run/postgresql'})})).phase,'verified');await pool.query("UPDATE cron.job SET nodename='localhost'");
  await pool.query('UPDATE cron.job SET active=false');assert.equal((await configurePerformanceHistoryCleanup({...input,apply:true,expectedSourceSha256:preview.sourceSha256})).phase,'blocked');assert.equal((await pool.query('SELECT active FROM cron.job')).rows[0].active,false);
 });
});
