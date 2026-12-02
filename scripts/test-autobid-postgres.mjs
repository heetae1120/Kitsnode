import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,rm,realpath} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {randomUUID} from 'node:crypto';

// Throwaway localhost database only. Never reads DATABASE_URL, .env, Supabase
// links, credentials or a caller-supplied remote connection string.
const root=fileURLToPath(new URL('../',import.meta.url));
const standalone=process.argv.includes('--standalone');
const provision=process.argv.includes('--provision');
const performanceHistory=process.argv.includes('--performance-history');
const dailyBudget=process.argv.includes('--daily-budget');
const executionControl=process.argv.includes('--execution-control');
const rulePreparation=process.argv.includes('--rule-preparation');
const executionWorker=process.argv.includes('--execution-worker');
if(executionWorker&&!rulePreparation)throw Error('Execution worker requires isolated preparation fixtures.');
if(rulePreparation&&!executionControl)throw Error('Rule preparation requires isolated execution control fixtures.');
if(executionControl&&(!standalone||!dailyBudget||!performanceHistory||provision))throw Error('Execution control requires standalone history and daily budget fixtures.');
if(performanceHistory&&(!standalone||provision))throw Error('Performance history requires an isolated standalone fixture.');
if(dailyBudget&&(!standalone||provision))throw Error('Daily budget requires an isolated standalone fixture.');
const bin=process.env.KITS_POSTGRES_BIN || (process.platform==='win32'
  ? 'C:\\Users\\Public\\kitsnode-autobid-test-tools\\pgsql\\bin' : '');
const exe=name=>bin?path.join(bin,name+(process.platform==='win32'?'.exe':'')):name;
const run=(name,args)=>{
  const result=spawnSync(exe(name),args,{encoding:'utf8',windowsHide:true,timeout:30000,...(name==='pg_ctl'?{stdio:'ignore'}:{})});
  if(result.error||result.status!==0)throw Error(`${name} failed: ${result.error?.message || result.stderr || result.stdout}`);
  return result.stdout;
};
const port=await new Promise((resolve,reject)=>{const listener=net.createServer();listener.once('error',reject);listener.listen(0,'127.0.0.1',()=>{const p=listener.address().port;listener.close(error=>error?reject(error):resolve(p));});});
// Native Windows initdb stores ANSI paths in UTF-8 config; a Korean profile
// path can make startup fail. Use an explicitly named ASCII test directory.
const temporaryBase=process.platform==='win32'?path.join(process.env.PUBLIC||'C:\\Users\\Public','kitsnode-autobid-test-temp'):os.tmpdir();
await mkdir(temporaryBase,{recursive:true});
const temporaryRoot=await realpath(temporaryBase);
const directory=await mkdtemp(path.join(temporaryRoot,'kitsnode-autobid-pg-'));
const data=path.join(directory,'data');let started=false,pool;
try {
  console.log('Preparing isolated PostgreSQL cluster (synthetic data only).');
  run('initdb',['-D',data,'-U','postgres','-A','trust','--locale=C','--encoding=UTF8','--no-instructions']);
  started=true;
  run('pg_ctl',['-D',data,'-o',`-p ${port} -h 127.0.0.1`,'-l',path.join(directory,'server.log'),'-w','start']);
  const connectionString=`postgresql://postgres@127.0.0.1:${port}/postgres`;
  const testMarker=randomUUID();
  pool=new pg.Pool({connectionString,max:3});
  await pool.query('CREATE SCHEMA kitsnode_autobid_test_guard; CREATE TABLE kitsnode_autobid_test_guard.marker(value uuid NOT NULL)');
  await pool.query('INSERT INTO kitsnode_autobid_test_guard.marker(value) VALUES($1)',[testMarker]);
  await pool.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, aud text DEFAULT 'authenticated', is_anonymous boolean DEFAULT false, banned_until timestamptz, deleted_at timestamptz,raw_app_meta_data jsonb DEFAULT '{}'::jsonb);
    CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),not_after timestamptz);`);
  if(!standalone&&!provision)await pool.query(`CREATE SCHEMA kitsnode_member_private;
    CREATE TABLE kitsnode_member_private.protected_admin_subjects(subject_id uuid PRIMARY KEY REFERENCES auth.users(id),created_at timestamptz DEFAULT now());
    CREATE TABLE kitsnode_member_private.protected_admin_registry_state(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),ready boolean NOT NULL DEFAULT false,version bigint NOT NULL DEFAULT 0);
    INSERT INTO kitsnode_member_private.protected_admin_registry_state(singleton) VALUES(true);
    REVOKE ALL ON SCHEMA auth,kitsnode_member_private FROM PUBLIC,anon,authenticated,service_role;
    CREATE FUNCTION public.kits_invite_active_session(p_user uuid,p_session uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
      SELECT EXISTS(SELECT 1 FROM auth.sessions WHERE id=p_session AND user_id=p_user AND (not_after IS NULL OR not_after>now())) $$;
    REVOKE ALL ON FUNCTION public.kits_invite_active_session(uuid,uuid) FROM PUBLIC,anon,authenticated;
    GRANT EXECUTE ON FUNCTION public.kits_invite_active_session(uuid,uuid) TO service_role;`);
  const sources=[...(standalone?['keyword-api/sql/autobid-standalone-bootstrap.sql']:[]),'supabase/migrations/20261201124325_autobid_admin_persistent_store.sql','supabase/migrations/20261201125651_autobid_persistent_execution_ledger.sql',...(!standalone?['tests/fixtures/autobid-existing-withdrawal-bootstrap.sql']:[]),'supabase/migrations/20261201130302_autobid_member_retention_lifecycle.sql','supabase/migrations/20261201131013_autobid_attempt_reconciliation.sql','supabase/migrations/20261201144336_autobid_configuration_server_role.sql'];
  for(const file of provision?[]:sources) {
    const target=path.join(root,file);
    if(!existsSync(target))throw Error(`Required source SQL missing: ${file}`);
    const sql=await readFile(target,'utf8');if(!sql.trim())throw Error(`Required source SQL empty: ${file}`);
    await pool.query(sql);
  }
  if(performanceHistory)await pool.query(await readFile(path.join(root,'supabase/migrations/20261201155955_autobid_performance_history.sql'),'utf8'));
  if(dailyBudget)await pool.query(await readFile(path.join(root,'supabase/migrations/20261201164202_autobid_daily_reported_budget.sql'),'utf8'));
  if(executionControl)for(const name of ['20261201171741_autobid_execution_control.sql','20261201171840_autobid_exact_session_recovery.sql','20261201172800_autobid_execution_control_budget_latch.sql','20261202012206_autobid_independent_budget_day_latch.sql'])await pool.query(await readFile(path.join(root,'supabase/migrations',name),'utf8'));
  if(rulePreparation)await pool.query(await readFile(path.join(root,'supabase/migrations/20261202005139_autobid_rule_preparation.sql'),'utf8'));
  if(executionWorker)await pool.query(await readFile(path.join(root,'supabase/migrations/20261202012142_autobid_execution_worker.sql'),'utf8'));
  // Mirror the existing member migrations' RLS flags as well as column shape.
  // This synthetic bootstrap is not a production migration or deployment proof.
  if(!standalone&&!provision)await pool.query(`ALTER TABLE kitsnode_member_private.protected_admin_subjects ENABLE ROW LEVEL SECURITY;
    ALTER TABLE kitsnode_member_private.protected_admin_registry_state ENABLE ROW LEVEL SECURITY;
    ALTER TABLE kitsnode_member_private.deletion_access_blocks ENABLE ROW LEVEL SECURITY;`);
  const testFiles=process.argv.slice(2).filter(value=>!['--standalone','--provision','--performance-history','--daily-budget','--execution-control','--rule-preparation','--execution-worker'].includes(value));
  const defaults=provision?['keyword-api/src/autobid-standalone-provision.postgres.test.mjs']:standalone?['keyword-api/src/autobid-installation-verification.postgres.test.mjs','keyword-api/src/autobid-standalone.postgres.test.mjs']:['keyword-api/src/autobid-admin-inventory.postgres.test.mjs','keyword-api/src/autobid-admin-readiness.postgres.test.mjs','keyword-api/src/autobid-admin-postgres-store.postgres.test.mjs','keyword-api/src/autobid-config-role.postgres.test.mjs','keyword-api/src/autobid-config-server-store.postgres.test.mjs','keyword-api/src/autobid-execution-postgres-store.postgres.test.mjs','keyword-api/src/autobid-persistent-server-runtime.postgres.test.mjs','keyword-api/src/autobid-persistent-admin-service.postgres.test.mjs','keyword-api/src/autobid-reconciliation-service.postgres.test.mjs','keyword-api/src/autobid-retention.postgres.test.mjs','keyword-api/src/autobid-retention-maintenance.postgres.test.mjs'];
  const result=spawnSync(process.execPath,['--test','--test-concurrency=1',...(testFiles.length?testFiles:defaults)],{
    cwd:root,env:{...process.env,KITS_AUTOBID_TEST_DB_URL:connectionString,KITS_AUTOBID_ISOLATED_TEST_MARKER:testMarker},stdio:'inherit',windowsHide:true,timeout:180000});
  if(result.error)throw result.error;
  process.exitCode=result.status??1;
} catch(error) {
  console.error('Isolated database verification failed:',error.message);process.exitCode=1;
} finally {
  await pool?.end();
  let safeToRemove=!started;
  if(started) {
    try {run('pg_ctl',['-D',data,'-m','fast','-w','stop']);safeToRemove=true;} catch {
      const status=spawnSync(exe('pg_ctl'),['-D',data,'status'],{stdio:'ignore',windowsHide:true,timeout:10000});
      safeToRemove=status.status===3;
      if(!safeToRemove){console.error('Isolated PostgreSQL stop failed; preserving its temporary directory.');process.exitCode=1;}
    }
  }
  // Check the resolved absolute target before a recursive Windows cleanup.
  const resolved=await realpath(directory);
  if(safeToRemove&&path.dirname(resolved)===temporaryRoot&&path.basename(resolved).startsWith('kitsnode-autobid-pg-')){
    try{await rm(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
    catch{console.error('Preserved stopped isolated test files; Windows is still holding a file handle.');process.exitCode=1;}
  }
  else console.error('Preserved isolated test files:',resolved);
}
