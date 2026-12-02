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
import {readDailyBudgetSource,inspectDailyBudgetInstallation} from './install-daily-budget.mjs';
import {readAdminControlSources,inspectAdminControlInstallation} from './install-admin-controls.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),sha=x=>createHash('sha256').update(x).digest('hex');
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const names=['rule_preparation','clear_rule_preparations','purge_rule_preparations'];
export const rulePreparationSource='supabase/migrations/20261202005139_autobid_rule_preparation.sql';
export const preparationCleanupJob=Object.freeze({name:'kitsnode-rule-preparation-cleanup-v1',schedule:'20 19 * * *',command:"/* kitsnode-rule-preparation-cleanup-v1 */ SET statement_timeout='5min'; DO $cleanup$ DECLARE removed integer; BEGIN FOR batch IN 1..100 LOOP removed:=kitsnode_autobid_admin.purge_rule_preparations(1000); EXIT WHEN removed<1000; END LOOP; END $cleanup$;"});
export const rulePreparationCheckIds=['history_installation','cleanup_installation','budget_installation','controls_installation','administrator_disabled','execution_disabled','cron_ready','preparation_state_valid'];
const empty=()=>Object.fromEntries(rulePreparationCheckIds.map(id=>[id,false]));
export async function readRulePreparationSource(){const file=path.join(root,rulePreparationSource),info=await lstat(file);if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>1048576)throw Error('invalid_source');return {source:rulePreparationSource,sql:await readFile(file,'utf8')};}
async function fingerprint(db){
 const material=(await db.query(`SELECT jsonb_build_object(
 'tables',(SELECT jsonb_agg(jsonb_build_object('name',n.nspname||'.'||c.relname,'owner',c.relowner,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'acl',c.relacl::text,
 'fields',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'required',a.attnotnull,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
 'constraints',(SELECT jsonb_agg(pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint WHERE conrelid=c.oid),
 'indexes',(SELECT jsonb_agg(pg_get_indexdef(indexrelid) ORDER BY indexrelid::regclass::text) FROM pg_index WHERE indrelid=c.oid),
 'policies',(SELECT jsonb_agg(jsonb_build_object('name',polname,'cmd',polcmd,'roles',polroles::text,'qual',pg_get_expr(polqual,polrelid),'check',pg_get_expr(polwithcheck,polrelid)) ORDER BY polname) FROM pg_policy WHERE polrelid=c.oid)) ORDER BY n.nspname,c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE (n.nspname='kitsnode_autobid_execution' AND c.relname='rule_preparations') OR (n.nspname='kitsnode_member_private' AND c.relname='rule_preparation_installation')),
 'functions',(SELECT jsonb_agg(jsonb_build_object('name',p.proname,'definition',pg_get_functiondef(p.oid),'owner',p.proowner,'acl',p.proacl::text) ORDER BY p.proname) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='kitsnode_autobid_admin' AND p.proname=ANY($1::text[])),
 'trigger',(SELECT jsonb_build_object('definition',pg_get_triggerdef(t.oid),'enabled',t.tgenabled) FROM pg_trigger t WHERE t.tgrelid='kitsnode_autobid_admin.connections'::regclass AND t.tgname='clear_rule_preparations_on_change')) AS material`,[names])).rows[0]?.material;
 if(material?.tables?.length!==2||material?.functions?.length!==3||!material.trigger)throw Error('invalid_preparation_catalog');return sha(JSON.stringify(material));
}
async function state(db,{sourceSha256,engine,lock=false}){
 const presence=(await db.query("SELECT to_regclass('kitsnode_member_private.rule_preparation_installation') IS NOT NULL AS receipt,to_regclass('kitsnode_autobid_execution.rule_preparations') IS NOT NULL OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='kitsnode_autobid_admin' AND p.proname=ANY($1::text[])) OR EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='kitsnode_autobid_admin.connections'::regclass AND tgname='clear_rule_preparations_on_change') AS objects",[names])).rows[0];
 const receipts=presence.receipt?(await db.query('SELECT singleton,source_sha256,schema_sha256,job_id::text FROM kitsnode_member_private.rule_preparation_installation'+(lock?' FOR UPDATE':''))).rows:[];
 if(!engine.installed||(await db.query("SELECT NOT row_security_active('cron.job'::regclass) AS visible")).rows[0]?.visible!==true)return {valid:false,installed:false};
 const jobs=(await db.query('SELECT jobid::text,jobname,schedule,command,active,nodename,username=current_user AS owned,database=current_database() AS same_database,nodeport=current_setting(\'port\')::integer AS same_port FROM cron.job WHERE jobname=$1 OR command=$2 OR jobid=$3::bigint',[preparationCleanupJob.name,preparationCleanupJob.command,receipts.length===1?receipts[0].job_id:null])).rows;
 if(!presence.receipt&&!presence.objects&&!jobs.length)return {valid:true,installed:false};
 if(!presence.receipt||!presence.objects||receipts.length!==1||jobs.length!==1)return {valid:false,installed:false};
 const r=receipts[0],j=jobs[0];
 const exact=r.singleton===true&&r.source_sha256===sourceSha256&&hash(r.schema_sha256)&&r.job_id===j.jobid&&j.jobname===null&&j.schedule===preparationCleanupJob.schedule&&j.command===preparationCleanupJob.command&&j.active&&j.owned&&j.same_database&&j.same_port&&j.nodename===(engine.host??'localhost');
 const shape=(await db.query(`SELECT (SELECT count(*)=2 AND bool_and(c.relrowsecurity AND NOT c.relforcerowsecurity AND pg_has_role(current_user,c.relowner,'USAGE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner) AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=c.oid)) FROM pg_class c WHERE c.oid IN('kitsnode_autobid_execution.rule_preparations'::regclass,'kitsnode_member_private.rule_preparation_installation'::regclass))
 AND (SELECT count(*)=3 AND bool_and(pg_has_role(current_user,p.proowner,'USAGE') AND p.proconfig @> ARRAY['search_path=pg_catalog'] AND p.prosecdef=(p.proname<>'purge_rule_preparations') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND NOT(p.proname='rule_preparation' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='kitsnode_autobid_config_server')))) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='kitsnode_autobid_admin' AND p.proname=ANY($1::text[]))
 AND has_function_privilege('kitsnode_autobid_config_server','kitsnode_autobid_admin.rule_preparation(uuid,uuid,bigint,uuid,text,text,jsonb,jsonb)','EXECUTE')
 AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role','kitsnode_autobid_config_server','kitsnode_autobid_runtime']) r WHERE has_table_privilege(r,'kitsnode_autobid_execution.rule_preparations','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(r,'kitsnode_autobid_execution.rule_preparations','SELECT,INSERT,UPDATE') OR has_table_privilege(r,'kitsnode_member_private.rule_preparation_installation','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(r,'kitsnode_member_private.rule_preparation_installation','SELECT,INSERT,UPDATE'))
 AND EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='kitsnode_autobid_admin.connections'::regclass AND tgname='clear_rule_preparations_on_change' AND tgenabled='O' AND tgfoid='kitsnode_autobid_admin.clear_rule_preparations()'::regprocedure)
 AND EXISTS(SELECT 1 FROM pg_index WHERE indexrelid=to_regclass('kitsnode_autobid_execution.rule_preparations_expiry') AND indisvalid AND indisready) AS ok`,[names])).rows[0]?.ok===true;
 const valid=exact&&shape&&r.schema_sha256===await fingerprint(db);return {valid,installed:valid};
}
export {state as inspectRulePreparationInstallation};
export async function installRulePreparation({pool,trustedAdminActorId,runtimeOperationId,apply=false,expectedSourceSha256,loadSource=readRulePreparationSource,probeCron=inspectCronEngine}={}){
 let db,begun=false,committing=false,sourceSha256=null;const checks=empty(),result=(phase,code)=>({ok:['preview','applied','verified'].includes(phase),phase,checks,sourceSha256,...(code?{code}:{})});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||!uuid(runtimeOperationId)||typeof apply!=='boolean'||typeof loadSource!=='function'||typeof probeCron!=='function'||apply&&!hash(expectedSourceSha256))return result('failed','invalid_configuration');
 try{
  const [source,history,cleanup,budget,controls,manifest]=await Promise.all([loadSource(),readPerformanceHistorySource(),readCleanupSource(),readDailyBudgetSource(),readAdminControlSources(),readStandaloneSourceManifest()]);
  if(source?.source!==rulePreparationSource||typeof source.sql!=='string'||!source.sql.trim()||Buffer.byteLength(source.sql)>1048576)throw Error('invalid_source');sourceSha256=sha(source.sql);
  if(apply&&sourceSha256!==expectedSourceSha256)return result('blocked','rule_preparation_review_mismatch');db=await pool.connect();
  const check=async(lock=false)=>{
   const base=await inspectPerformanceHistoryInstallation(db,{trustedAdminActorId,runtimeOperationId,manifest,sourceSha256:sha(history.sql),lock});checks.history_installation=base.installed&&Object.values(base.checks).every(Boolean);checks.administrator_disabled=base.checks.administrator_disabled;checks.execution_disabled=base.checks.execution_disabled;
   const engine=await probeCron(db),oldCleanup=await inspectPerformanceCleanupInstallation(db,{sourceSha256:sha(cleanup.sql),engine,lock}),oldBudget=await inspectDailyBudgetInstallation(db,{sourceSha256:sha(budget.sql),engine,lock}),oldControls=await inspectAdminControlInstallation(db,{names:['canonical_control_json','execution_control','recovery_session_absent'],sourceSha256:sha(JSON.stringify(controls.map(s=>[s.source,sha(s.sql)]))),lock});
   checks.cleanup_installation=oldCleanup.valid&&oldCleanup.installed;checks.budget_installation=oldBudget.valid&&oldBudget.installed;checks.controls_installation=oldControls.valid&&oldControls.installed;checks.cron_ready=engine.installed&&engine.available&&engine.timezoneUTC;
   const current=await state(db,{sourceSha256,engine,lock});checks.preparation_state_valid=current.valid;return {engine,...current};
  };
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s'");let current=await check();await db.query('ROLLBACK');begun=false;
  if(!Object.values(checks).every(Boolean))return result('blocked','rule_preparation_prerequisites_missing');if(current.installed)return result('verified');if(!apply)return result('preview');
  await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s'");await db.query("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-runtime-credentials-v1',0))");current=await check(true);
  if(!Object.values(checks).every(Boolean))return result('blocked','rule_preparation_prerequisites_missing');if(current.installed)return result('verified');await db.query(source.sql);
  await db.query("CREATE TABLE kitsnode_member_private.rule_preparation_installation(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),schema_sha256 text NOT NULL CHECK(schema_sha256 ~ '^[a-f0-9]{64}$'),job_id bigint NOT NULL CHECK(job_id>0),installed_at timestamptz NOT NULL DEFAULT clock_timestamp()); ALTER TABLE kitsnode_member_private.rule_preparation_installation ENABLE ROW LEVEL SECURITY; REVOKE ALL ON kitsnode_member_private.rule_preparation_installation FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;");
  const jobId=(await db.query('SELECT cron.schedule($1,$2)::text AS id',[preparationCleanupJob.schedule,preparationCleanupJob.command])).rows[0]?.id;if(typeof jobId!=='string'||!/^[1-9][0-9]*$/.test(jobId))throw Error('invalid_job');
  const digest=await fingerprint(db);await db.query('INSERT INTO kitsnode_member_private.rule_preparation_installation(singleton,source_sha256,schema_sha256,job_id) VALUES(true,$1,$2,$3)',[sourceSha256,digest,jobId]);current=await check(true);if(!current.installed||!Object.values(checks).every(Boolean))throw Error('verification_failed');
  committing=true;await db.query('COMMIT');begun=false;return result('applied');
 }catch{return result(committing?'rule_preparation_commit_pending':'failed',committing?'rule_preparation_commit_unconfirmed':'rule_preparation_install_failed');}
 finally{if(begun&&!committing)try{await db.query('ROLLBACK');begun=false;}catch{}try{db?.release(begun?Error('preparation_install_unconfirmed'):undefined);}catch{}}
}
export async function runRulePreparationInstall({env=process.env,createPool=options=>new pg.Pool(options),install=installRulePreparation}={}){
 const failed=()=>({ok:false,phase:'failed',checks:empty(),sourceSha256:null,code:'rule_preparation_install_failed'});let pool,apply=false;
 if(env.KITS_ADMIN_RULE_PREPARATION_INSTALL!=='reviewed_addon')return {...failed(),phase:'disabled'};
 try{
  const action=env.KITS_ADMIN_RULE_PREPARATION_ACTION??'preview';if(!['preview','apply'].includes(action)||!uuid(env.KITS_ADMIN_RUNTIME_OPERATION_ID)||action==='apply'&&!hash(env.KITS_ADMIN_RULE_PREPARATION_SOURCE_SHA256))throw Error('invalid_configuration');apply=action==='apply';
  const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),url=new URL(config.databaseUrl);if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&url.hostname!=='db.'+config.trustedProjectRef+'.supabase.co'&&!(url.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(url.username).endsWith('.'+config.trustedProjectRef)))throw Error('invalid_target');url.searchParams.delete('options');url.searchParams.delete('application_name');
  pool=createPool({...createAdminDatabasePoolConfig({...config,databaseUrl:url.href},{readOnly:!apply}),max:1,idleTimeoutMillis:1000});const value=await install({pool,trustedAdminActorId:config.trustedAdminActorId,runtimeOperationId:env.KITS_ADMIN_RUNTIME_OPERATION_ID,apply,expectedSourceSha256:env.KITS_ADMIN_RULE_PREPARATION_SOURCE_SHA256});
  const checks=Object.fromEntries(rulePreparationCheckIds.map(id=>[id,value?.checks?.[id]===true])),phase=['preview','applied','verified','blocked','failed','rule_preparation_commit_pending'].includes(value?.phase)?value.phase:'failed';const ok=value?.ok===true&&Object.values(checks).every(Boolean)&&hash(value.sourceSha256)&&(apply?['applied','verified']:['preview','verified']).includes(phase);
  return {ok,phase:!ok&&apply&&['preview','applied','verified'].includes(phase)?'rule_preparation_commit_pending':phase,checks,sourceSha256:hash(value?.sourceSha256)?value.sourceSha256:null,...(!ok?{code:['invalid_configuration','rule_preparation_review_mismatch','rule_preparation_prerequisites_missing','rule_preparation_commit_unconfirmed'].includes(value?.code)?value.code:'rule_preparation_install_failed'}:{})};
 }catch{return {...failed(),phase:apply?'rule_preparation_commit_pending':'failed'};}finally{try{await pool?.end();}catch{}}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const result=await runRulePreparationInstall();console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;}
