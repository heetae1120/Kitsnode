import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {lstat,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {readStandaloneSourceManifest} from './provision-admin-standalone.mjs';
import {readPerformanceHistorySource,inspectPerformanceHistoryInstallation} from './install-performance-history.mjs';
import {readCleanupSource,inspectCronEngine,inspectPerformanceCleanupInstallation} from './configure-performance-history-cleanup.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
export const dailyBudgetSource='supabase/migrations/20261201164202_autobid_daily_reported_budget.sql';
export const dailyBudgetJob=Object.freeze({name:'kitsnode-reported-budget-cleanup-v1',schedule:'10 19 * * *',command:"/* kitsnode-reported-budget-cleanup-v1 */ SET statement_timeout = '5min'; SELECT kitsnode_autobid_admin.run_reported_budget_cleanup();"});
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
export const dailyBudgetCheckIds=['history_installation','cleanup_installation','administrator_disabled','execution_disabled','cron_available','cron_timezone_utc','budget_state_valid'];
export const dailyBudgetStages=['load_source','connect','preview_checks','write_checks','check_jobs','add_on_sql','create_receipt','schedule_job','fingerprint','record_receipt','verify_installation','commit'];
export const dailyBudgetStates=['42501','0A000','42P01','42704','22023','23505','55P03','57014','40001','40P01','22012','XX000','P0001','42883','42601','55000'];
const diagnostic=x=>x&&dailyBudgetStages.includes(x.stage)?{stage:x.stage,sqlstate:dailyBudgetStates.includes(x.sqlstate)?x.sqlstate:null}:undefined;
const empty=()=>Object.fromEntries(dailyBudgetCheckIds.map(id=>[id,false]));
export async function readDailyBudgetSource(){
 const file=path.join(root,dailyBudgetSource),info=await lstat(file);
 if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>1048576)throw Error('invalid_source');
 return {source:dailyBudgetSource,sql:await readFile(file,'utf8')};
}
async function fingerprint(client){
 const sql=[
 "/* budget-addon:catalog */ SELECT jsonb_build_object(",
 "'tables',(SELECT jsonb_agg(jsonb_build_object('schema',n.nspname,'name',c.relname,'owner',c.relowner,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'acl',c.relacl::text,",
 "'fields',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'notnull',a.attnotnull,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),",
 "'constraints',(SELECT jsonb_agg(pg_get_constraintdef(k.oid) ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid=c.oid),",
 "'indexes',(SELECT jsonb_agg(pg_get_indexdef(i.indexrelid) ORDER BY i.indexrelid::regclass::text) FROM pg_index i WHERE i.indrelid=c.oid),",
 "'policies',(SELECT jsonb_agg(jsonb_build_object('name',polname,'roles',polroles::text,'cmd',polcmd,'qual',pg_get_expr(polqual,polrelid),'check',pg_get_expr(polwithcheck,polrelid)) ORDER BY polname) FROM pg_policy WHERE polrelid=c.oid)) ORDER BY n.nspname,c.relname)",
 "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE (n.nspname='kitsnode_autobid_execution' AND c.relname='reported_daily_spend') OR (n.nspname='kitsnode_member_private' AND c.relname='daily_budget_installation')),",
 "'functions',(SELECT jsonb_agg(jsonb_build_object('definition',pg_get_functiondef(p.oid),'owner',p.proowner,'acl',p.proacl::text) ORDER BY p.proname) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='kitsnode_autobid_admin' AND p.proname IN('reported_daily_budget','clear_reported_daily_spend','purge_reported_daily_spend','run_reported_budget_cleanup')),",
 "'trigger',(SELECT jsonb_build_object('definition',pg_get_triggerdef(t.oid),'enabled',t.tgenabled) FROM pg_trigger t WHERE t.tgrelid='kitsnode_autobid_admin.connections'::regclass AND t.tgname='clear_reported_daily_spend_on_change'),",
 "'rule_index',(SELECT pg_get_indexdef(c.oid) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='kitsnode_autobid_execution' AND c.relname='reported_budget_rules_target')) AS material"
 ].join('\n');
 const material=(await client.query(sql)).rows[0]?.material;
 if(material?.tables?.length!==2||material?.functions?.length!==4||!material?.trigger||!material?.rule_index)throw Error('invalid_addon_catalog');
 return sha(JSON.stringify(material));
}
async function state(client,{sourceSha256,engine,lock=false}){
 const presence=(await client.query("/* budget-addon:presence */ SELECT to_regclass('kitsnode_member_private.daily_budget_installation') IS NOT NULL AS marker,to_regclass('kitsnode_autobid_execution.reported_daily_spend') IS NOT NULL OR to_regprocedure('kitsnode_autobid_admin.reported_daily_budget(uuid,uuid,bigint,jsonb,text,date,bigint,bigint)') IS NOT NULL OR to_regprocedure('kitsnode_autobid_admin.run_reported_budget_cleanup()') IS NOT NULL OR to_regprocedure('kitsnode_autobid_admin.clear_reported_daily_spend()') IS NOT NULL OR to_regprocedure('kitsnode_autobid_admin.purge_reported_daily_spend(integer)') IS NOT NULL OR to_regclass('kitsnode_autobid_execution.reported_daily_spend_day') IS NOT NULL OR to_regclass('kitsnode_autobid_execution.reported_budget_rules_target') IS NOT NULL OR EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='kitsnode_autobid_admin.connections'::regclass AND tgname='clear_reported_daily_spend_on_change') AS objects")).rows[0];
 const receipts=presence?.marker?(await client.query("/* budget-addon:receipt */ SELECT singleton,source_sha256,schema_sha256,job_id::text FROM kitsnode_member_private.daily_budget_installation"+(lock?' FOR UPDATE':''))).rows:[];
 const visible=engine.installed&&(await client.query("SELECT NOT row_security_active('cron.job'::regclass) AS visible")).rows[0]?.visible===true;
 if(!visible)return {valid:false,installed:false};
 const jobs=(await client.query("/* budget-addon:jobs */ SELECT jobid::text,jobname,schedule,command,active,nodename,username=current_user AS owned,database=current_database() AS same_database,nodeport=current_setting('port')::integer AS same_port FROM cron.job WHERE jobname=$1 OR command=$2 OR jobid=$3::bigint",[dailyBudgetJob.name,dailyBudgetJob.command,receipts.length===1?receipts[0].job_id:null])).rows;
 if(!presence?.marker&&!presence?.objects&&!jobs.length)return {valid:true,installed:false};
 if(!presence?.marker||!presence?.objects||jobs.length!==1||receipts.length!==1)return {valid:false,installed:false};
 const job=jobs[0],receipt=receipts[0];
 const exact=job.jobname===null&&job.active===true&&job.owned===true&&job.same_database===true&&job.same_port===true&&job.nodename===(engine.host??'localhost')&&job.schedule===dailyBudgetJob.schedule&&job.command===dailyBudgetJob.command&&receipt.singleton===true&&receipt.source_sha256===sourceSha256&&receipt.job_id===job.jobid&&hash(receipt.schema_sha256);
 const shape=(await client.query([
 "/* budget-addon:shape */ SELECT (SELECT count(*)=2 AND bool_and(c.relrowsecurity AND NOT c.relforcerowsecurity AND pg_has_role(current_user,c.relowner,'USAGE')) FROM pg_class c WHERE c.oid IN('kitsnode_autobid_execution.reported_daily_spend'::regclass,'kitsnode_member_private.daily_budget_installation'::regclass))",
 "AND (SELECT count(*)=0 FROM pg_policy WHERE polrelid IN('kitsnode_autobid_execution.reported_daily_spend'::regclass,'kitsnode_member_private.daily_budget_installation'::regclass))",
 "AND (SELECT count(*)=4 AND bool_and(pg_has_role(current_user,p.proowner,'USAGE') AND p.proconfig @> ARRAY['search_path=pg_catalog'] AND p.prosecdef=(p.proname IN('reported_daily_budget','clear_reported_daily_spend'))) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='kitsnode_autobid_admin' AND p.proname IN('reported_daily_budget','clear_reported_daily_spend','purge_reported_daily_spend','run_reported_budget_cleanup'))",
 "AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role','kitsnode_autobid_config_server','kitsnode_autobid_runtime']) r WHERE has_table_privilege(r,'kitsnode_autobid_execution.reported_daily_spend','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_table_privilege(r,'kitsnode_member_private.daily_budget_installation','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')",
 "OR has_function_privilege(r,'kitsnode_autobid_admin.clear_reported_daily_spend()','EXECUTE') OR has_function_privilege(r,'kitsnode_autobid_admin.purge_reported_daily_spend(integer)','EXECUTE') OR has_function_privilege(r,'kitsnode_autobid_admin.run_reported_budget_cleanup()','EXECUTE')",
 "OR has_function_privilege(r,'kitsnode_autobid_admin.reported_daily_budget(uuid,uuid,bigint,jsonb,text,date,bigint,bigint)','EXECUTE')<>(r IN('kitsnode_autobid_config_server','kitsnode_autobid_runtime')) OR has_table_privilege(r,'kitsnode_autobid_execution.rules','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_table_privilege(r,'kitsnode_autobid_execution.gate','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))",
 "AND EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='kitsnode_autobid_admin.connections'::regclass AND tgname='clear_reported_daily_spend_on_change' AND tgenabled='O' AND tgfoid='kitsnode_autobid_admin.clear_reported_daily_spend()'::regprocedure)",
 "AND to_regclass('kitsnode_autobid_execution.reported_daily_spend_day') IS NOT NULL AND to_regclass('kitsnode_autobid_execution.reported_budget_rules_target') IS NOT NULL AS ok"
 ].join('\n'))).rows[0]?.ok===true;
 const valid=exact&&shape&&receipt.schema_sha256===await fingerprint(client);return {valid,installed:valid};
}
export {state as inspectDailyBudgetInstallation};
export async function installDailyBudget({pool,trustedAdminActorId,runtimeOperationId,apply=false,expectedSourceSha256,loadSource=readDailyBudgetSource,loadHistorySource=readPerformanceHistorySource,loadCleanupSource=readCleanupSource,loadManifest=readStandaloneSourceManifest,probeCron=inspectCronEngine}={}){
 let client,begun=false,committing=false,checks=empty(),sourceSha256=null,stage='load_source',diagnostics;
 const result=(phase,code)=>({ok:['preview','applied','verified'].includes(phase),phase,checks,sourceSha256,...(code?{code}:{}),...(diagnostics?{diagnostics}:{})});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||!uuid(runtimeOperationId)||typeof apply!=='boolean'||![loadSource,loadHistorySource,loadCleanupSource,loadManifest,probeCron].every(f=>typeof f==='function')||apply&&!hash(expectedSourceSha256))return result('failed','invalid_configuration');
 try{
  const [source,history,cleanup,manifest]=await Promise.all([loadSource(),loadHistorySource(),loadCleanupSource(),loadManifest()]);
  if(source?.source!==dailyBudgetSource||typeof source.sql!=='string'||!source.sql.trim()||Buffer.byteLength(source.sql)>1048576||typeof history?.sql!=='string'||typeof cleanup?.sql!=='string'||!Array.isArray(manifest)||manifest.length!==6)throw Error('invalid_source');
  sourceSha256=sha(source.sql);if(apply&&sourceSha256!==expectedSourceSha256)return result('blocked','daily_budget_review_mismatch');
  stage='connect';client=await pool.connect();
  const inspect=async(lock=false)=>{
   const base=await inspectPerformanceHistoryInstallation(client,{trustedAdminActorId,runtimeOperationId,manifest,sourceSha256:sha(history.sql),lock});
   checks.history_installation=base.installed&&Object.values(base.checks).every(Boolean);checks.administrator_disabled=base.checks.administrator_disabled;checks.execution_disabled=base.checks.execution_disabled;
   const engine=await probeCron(client);checks.cron_available=engine.installed===true&&engine.available===true;checks.cron_timezone_utc=engine.timezoneUTC===true;
   const prior=await inspectPerformanceCleanupInstallation(client,{sourceSha256:sha(cleanup.sql),engine,lock});checks.cleanup_installation=prior.installed&&prior.valid;
   const current=await state(client,{sourceSha256,engine,lock});checks.budget_state_valid=current.valid;return {engine,...current};
  };
  stage='preview_checks';await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;await client.query("SET LOCAL lock_timeout='2s'");await client.query("SET LOCAL statement_timeout='15s'");let current=await inspect();await client.query('ROLLBACK');begun=false;
  if(!Object.values(checks).every(Boolean))return result('blocked','daily_budget_prerequisites_missing');if(current.installed)return result('verified');if(!apply)return result('preview');
  stage='write_checks';await client.query('BEGIN');begun=true;await client.query("SET LOCAL lock_timeout='2s'");await client.query("SET LOCAL statement_timeout='15s'");await client.query("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-runtime-credentials-v1',0))");
  current=await inspect(true);if(!Object.values(checks).every(Boolean)){await client.query('ROLLBACK');begun=false;return result('blocked','daily_budget_prerequisites_missing');}if(current.installed){await client.query('ROLLBACK');begun=false;return result('verified');}
  stage='add_on_sql';await client.query(source.sql);
  stage='create_receipt';await client.query("CREATE TABLE kitsnode_member_private.daily_budget_installation(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),schema_sha256 text NOT NULL CHECK(schema_sha256 ~ '^[a-f0-9]{64}$'),job_id bigint NOT NULL CHECK(job_id>0),installed_at timestamptz NOT NULL DEFAULT clock_timestamp()); ALTER TABLE kitsnode_member_private.daily_budget_installation ENABLE ROW LEVEL SECURITY; REVOKE ALL ON kitsnode_member_private.daily_budget_installation FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;");
  stage='schedule_job';const jobId=(await client.query('SELECT cron.schedule($1,$2)::text AS job_id',[dailyBudgetJob.schedule,dailyBudgetJob.command])).rows[0]?.job_id;if(typeof jobId!=='string'||!/^[1-9][0-9]*$/.test(jobId))throw Error('invalid_job');
  stage='fingerprint';const schemaSha256=await fingerprint(client);
  stage='record_receipt';await client.query('INSERT INTO kitsnode_member_private.daily_budget_installation(singleton,source_sha256,schema_sha256,job_id) VALUES(true,$1,$2,$3)',[sourceSha256,schemaSha256,jobId]);
  stage='verify_installation';current=await inspect(true);if(!current.installed||!Object.values(checks).every(Boolean))throw Error('addon_changed');
  stage='commit';committing=true;await client.query('COMMIT');begun=false;return result('applied');
 }catch(error){diagnostics=diagnostic({stage,sqlstate:error?.code});return result(committing?'daily_budget_commit_pending':'failed',committing?'daily_budget_commit_unconfirmed':'daily_budget_install_failed');}
 finally{if(begun&&!committing)try{await client.query('ROLLBACK');begun=false;}catch{}try{client?.release(begun?Error('budget_install_unconfirmed'):undefined);}catch{}}
}
export async function runDailyBudgetInstall({env=process.env,createPool=options=>new pg.Pool(options),install=installDailyBudget}={}){
 const failed=()=>({ok:false,phase:'failed',checks:empty(),sourceSha256:null,code:'daily_budget_install_failed'});
 if(env.KITS_ADMIN_DAILY_BUDGET_INSTALL!=='reviewed_addon')return {...failed(),phase:'disabled',code:'daily_budget_install_disabled'};
 let pool,apply=false;
 try{
  const action=env.KITS_ADMIN_DAILY_BUDGET_ACTION??'preview';if(!['preview','apply'].includes(action)||!uuid(env.KITS_ADMIN_RUNTIME_OPERATION_ID)||action==='apply'&&!hash(env.KITS_ADMIN_DAILY_BUDGET_SOURCE_SHA256))throw Error('invalid_configuration');
  apply=action==='apply';const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),url=new URL(config.databaseUrl);
  if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&url.hostname!=='db.'+config.trustedProjectRef+'.supabase.co'&&!(url.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(url.username).endsWith('.'+config.trustedProjectRef)))throw Error('invalid_target');
  url.searchParams.delete('options');url.searchParams.delete('application_name');pool=createPool({...createAdminDatabasePoolConfig({...config,databaseUrl:url.href},{readOnly:!apply}),max:1,idleTimeoutMillis:1000});
  const value=await install({pool,trustedAdminActorId:config.trustedAdminActorId,runtimeOperationId:env.KITS_ADMIN_RUNTIME_OPERATION_ID,apply,expectedSourceSha256:env.KITS_ADMIN_DAILY_BUDGET_SOURCE_SHA256});
  const phase=['preview','applied','verified','blocked','failed','daily_budget_commit_pending'].includes(value?.phase)?value.phase:null,checks=Object.fromEntries(dailyBudgetCheckIds.map(id=>[id,value?.checks?.[id]===true]));
  const ok=value?.ok===true&&Object.values(checks).every(Boolean)&&hash(value?.sourceSha256)&&(apply?['applied','verified'].includes(phase):['preview','verified'].includes(phase));
  const result={ok,phase:ok?phase:apply&&(!phase||['preview','applied','verified'].includes(phase))?'daily_budget_commit_pending':phase&&!['preview','applied','verified'].includes(phase)?phase:'failed',checks,sourceSha256:hash(value?.sourceSha256)?value.sourceSha256:null};
  if(!ok){const detail=diagnostic(value?.diagnostics);if(detail)result.diagnostics=detail;result.code=result.phase==='daily_budget_commit_pending'?'daily_budget_commit_unconfirmed':['invalid_configuration','daily_budget_prerequisites_missing','daily_budget_review_mismatch','daily_budget_commit_unconfirmed','daily_budget_install_failed'].includes(value?.code)?value.code:'daily_budget_install_failed';}
  return result;
 }catch{return {...failed(),phase:apply?'daily_budget_commit_pending':'failed',code:apply?'daily_budget_commit_unconfirmed':'daily_budget_install_failed'};}
 finally{if(pool)try{await pool.end();}catch{}}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const result=await runDailyBudgetInstall();console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;}
