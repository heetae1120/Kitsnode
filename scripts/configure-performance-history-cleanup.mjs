import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {lstat,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {readStandaloneSourceManifest} from './provision-admin-standalone.mjs';
import {readPerformanceHistorySource,inspectPerformanceHistoryInstallation} from './install-performance-history.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
export const cleanupSource='supabase/migrations/20261201162043_autobid_performance_daily_cleanup.sql';
export const cleanupJob=Object.freeze({name:'kitsnode-performance-history-expiry-v1',schedule:'0 19 * * *',command:"/* kitsnode-performance-history-expiry-v1 */ SET statement_timeout = '5min'; SELECT kitsnode_autobid_admin.run_performance_history_cleanup();"});
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
export const cleanupCheckIds=['history_installation','administrator_disabled','execution_disabled','cron_available','cron_timezone_utc','cleanup_state_valid'];
export const cleanupDiagnosticStages=['load_source','connect','preview_checks','write_checks','enable_cron','verify_cron','lock_jobs','check_jobs','add_on_sql','schedule_job','fingerprint','record_receipt','verify_installation','commit'];
export const cleanupDiagnosticStates=['42501','0A000','42P01','42704','22023','23505','55P03','57014','40001','40P01','22012','XX000','P0001','42883','42601','55000'];
const safeDiagnostics=value=>value&&cleanupDiagnosticStages.includes(value.stage)?{stage:value.stage,sqlstate:cleanupDiagnosticStates.includes(value.sqlstate)?value.sqlstate:null}:undefined;
const empty=()=>Object.fromEntries(cleanupCheckIds.map(id=>[id,false]));
export async function readCleanupSource(){
 const filename=path.join(root,cleanupSource),info=await lstat(filename);
 if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>1048576)throw Error('invalid_source');
 return {source:cleanupSource,sql:await readFile(filename,'utf8')};
}
export async function inspectCronEngine(client){
 const row=(await client.query(`/* cleanup:engine */ SELECT EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_cron') AS installed,
 EXISTS(SELECT 1 FROM pg_available_extensions WHERE name='pg_cron') AS available,
 current_setting('shared_preload_libraries',true) AS preload,current_setting('cron.timezone',true) AS timezone,
 current_setting('cron.database_name',true) AS database,current_database() AS current_database,current_setting('cron.launch_active_jobs',true) AS launch,current_setting('cron.host',true) AS host`)).rows[0];
 const host=row?.host??'localhost',localHost=['localhost','127.0.0.1','::1',''].includes(host)||typeof host==='string'&&/^\/[A-Za-z0-9_./-]{1,255}$/.test(host);
 return {installed:row?.installed===true,available:row?.available===true&&typeof row.preload==='string'&&row.preload.split(',').some(x=>x.trim()==='pg_cron')&&(row.database??'postgres')===row.current_database&&![false,'off','false','0'].includes(row.launch)&&localHost,
  timezoneUTC:['GMT','UTC','Etc/UTC','Etc/GMT'].includes(row?.timezone),host};
}
async function fingerprint(client){
 const material=(await client.query(`/* cleanup:catalog */ SELECT jsonb_build_object(
 'table',(SELECT jsonb_build_object('owner',c.relowner,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'acl',c.relacl::text,
  'fields',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'notnull',a.attnotnull,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
  'constraints',(SELECT jsonb_agg(pg_get_constraintdef(k.oid) ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid=c.oid),
  'indexes',(SELECT jsonb_agg(pg_get_indexdef(i.indexrelid) ORDER BY i.indexrelid::regclass::text) FROM pg_index i WHERE i.indrelid=c.oid),
  'policies',(SELECT count(*) FROM pg_policy WHERE polrelid=c.oid)) FROM pg_class c WHERE c.oid=to_regclass('kitsnode_member_private.performance_cleanup_installation')),
 'function',(SELECT jsonb_build_object('definition',pg_get_functiondef(p.oid),'owner',p.proowner,'acl',p.proacl::text) FROM pg_proc p WHERE p.oid=to_regprocedure('kitsnode_autobid_admin.run_performance_history_cleanup()'))
 ) AS material`)).rows[0]?.material;
 if(!material?.table||!material?.function)throw Error('invalid_cleanup_catalog');return sha(JSON.stringify(material));
}
async function state(client,{sourceSha256,engine,lock=false}){
 const present=(await client.query(`/* cleanup:presence */ SELECT to_regclass('kitsnode_member_private.performance_cleanup_installation') IS NOT NULL AS marker,
 to_regprocedure('kitsnode_autobid_admin.run_performance_history_cleanup()') IS NOT NULL AS helper`)).rows[0];
 const receipt=present?.marker?(await client.query(`/* cleanup:receipt */ SELECT singleton,source_sha256,schema_sha256,job_id::text FROM kitsnode_member_private.performance_cleanup_installation${lock?' FOR UPDATE':''}`)).rows:[];
 let jobs=[];
 if(engine.installed){
  const visible=(await client.query("/* cleanup:visibility */ SELECT NOT row_security_active('cron.job'::regclass) AS visible")).rows[0]?.visible===true;
  if(!visible)return {valid:false,installed:false};
  jobs=(await client.query(`/* cleanup:jobs */ SELECT jobid::text,jobname,schedule,command,username,database,active,nodename,nodeport,
   username=current_user AS owned,database=current_database() AS same_database,nodeport=current_setting('port')::integer AS same_port FROM cron.job WHERE jobname=$1 OR command=$2 OR jobid=$3::bigint`,[cleanupJob.name,cleanupJob.command,receipt.length===1?receipt[0].job_id:null])).rows;
 }
 if(!present?.marker&&!present?.helper&&jobs.length===0)return {valid:true,installed:false};
 if(!present?.marker||!present?.helper||jobs.length!==1)return {valid:false,installed:false};
 const job=jobs[0],exactJob=job.jobname===null&&job.owned===true&&job.same_database===true&&job.same_port===true&&job.active===true&&job.schedule===cleanupJob.schedule&&job.command===cleanupJob.command&&job.nodename===(engine.host??'localhost');
 const shape=(await client.query(`/* cleanup:shape */ SELECT
 (SELECT count(*)=1 AND bool_and(c.relrowsecurity AND NOT c.relforcerowsecurity AND pg_has_role(current_user,c.relowner,'USAGE')) FROM pg_class c WHERE c.oid='kitsnode_member_private.performance_cleanup_installation'::regclass)
 AND (SELECT count(*)=0 FROM pg_policy WHERE polrelid='kitsnode_member_private.performance_cleanup_installation'::regclass)
 AND EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid='kitsnode_autobid_admin.run_performance_history_cleanup()'::regprocedure AND NOT p.prosecdef AND pg_has_role(current_user,p.proowner,'USAGE') AND p.proconfig=ARRAY['search_path=pg_catalog','lock_timeout=2s'])
 AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role','kitsnode_autobid_config_server','kitsnode_autobid_runtime']) r WHERE has_table_privilege(r,'kitsnode_member_private.performance_cleanup_installation','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_function_privilege(r,'kitsnode_autobid_admin.run_performance_history_cleanup()','EXECUTE')) AS ok`)).rows[0]?.ok===true;
 const valid=shape&&exactJob&&receipt.length===1&&receipt[0].singleton===true&&receipt[0].source_sha256===sourceSha256&&receipt[0].job_id===job.jobid&&hash(receipt[0].schema_sha256)&&receipt[0].schema_sha256===await fingerprint(client);
 return {valid,installed:valid};
}

/** No credentials, scheduler or SQL work on import. Preview never mutates the DB. */
export async function configurePerformanceHistoryCleanup({pool,trustedAdminActorId,runtimeOperationId,apply=false,expectedSourceSha256,
 loadSource=readCleanupSource,loadHistorySource=readPerformanceHistorySource,loadManifest=readStandaloneSourceManifest,probeCron=inspectCronEngine}={}){
 let client,begun=false,commitAttempted=false,checks=empty(),sourceSha256=null,stage='load_source',diagnostics;
 const result=(phase,code)=>({ok:['preview','applied','verified'].includes(phase),phase,checks,sourceSha256,scheduleKst:'04:00',...(code?{code}:{}),...(diagnostics?{diagnostics}:{})});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||!uuid(runtimeOperationId)||typeof apply!=='boolean'||![loadSource,loadHistorySource,loadManifest,probeCron].every(f=>typeof f==='function')||apply&&!hash(expectedSourceSha256))return result('failed','invalid_configuration');
 try{
  const [source,history,manifest]=await Promise.all([loadSource(),loadHistorySource(),loadManifest()]);
  if(source?.source!==cleanupSource||typeof source.sql!=='string'||!source.sql.trim()||Buffer.byteLength(source.sql)>1048576||typeof history?.sql!=='string'||!Array.isArray(manifest)||manifest.length!==6)throw Error('invalid_source');
  sourceSha256=sha(source.sql);if(apply&&expectedSourceSha256!==sourceSha256)return result('blocked','cleanup_review_mismatch');
  stage='connect';client=await pool.connect();
  const inspect=async(lock=false)=>{
   const base=await inspectPerformanceHistoryInstallation(client,{trustedAdminActorId,runtimeOperationId,manifest,sourceSha256:sha(history.sql),lock});
   checks.history_installation=base.installed&&Object.values(base.checks).every(Boolean);checks.administrator_disabled=base.checks.administrator_disabled;checks.execution_disabled=base.checks.execution_disabled;
   const engine=await probeCron(client);checks.cron_available=engine.available===true;checks.cron_timezone_utc=engine.timezoneUTC===true;
   const current=await state(client,{sourceSha256,engine,lock});checks.cleanup_state_valid=current.valid;return {engine,...current};
  };
  stage='preview_checks';await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;await client.query("SET LOCAL lock_timeout='2s'");await client.query("SET LOCAL statement_timeout='15s'");
  let current=await inspect();await client.query('ROLLBACK');begun=false;
  if(!Object.values(checks).every(Boolean))return result('blocked','cleanup_prerequisites_missing');
  if(current.installed)return result('verified');if(!apply)return result('preview');
  stage='write_checks';await client.query('BEGIN');begun=true;await client.query("SET LOCAL lock_timeout='2s'");await client.query("SET LOCAL statement_timeout='15s'");
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-runtime-credentials-v1',0))");
  current=await inspect(true);if(!Object.values(checks).every(Boolean)){await client.query('ROLLBACK');begun=false;return result('blocked','cleanup_prerequisites_missing');}
  if(current.installed){await client.query('ROLLBACK');begun=false;return result('verified');}
  stage='enable_cron';if(!current.engine.installed)await client.query('CREATE EXTENSION pg_cron');
  stage='verify_cron';const enabledEngine=await probeCron(client);if(!enabledEngine.installed||!enabledEngine.available||!enabledEngine.timezoneUTC)throw Error('cron_unavailable');
  // The official unnamed API always INSERTs a fresh job. Named schedule is an
  // UPSERT and would require privileged table locks to prevent overwriting.
  // We neither lock nor update cron.job: the receipt binds the returned ID,
  // and pre/post checks reject conflicting reserved names/commands/duplicates.
  stage='check_jobs';const noJob=await state(client,{sourceSha256,engine:enabledEngine,lock:true});if(!noJob.valid||noJob.installed)throw Error('job_conflict');
  stage='add_on_sql';await client.query(source.sql);
  stage='schedule_job';const jobId=(await client.query('SELECT cron.schedule($1,$2)::text AS job_id',[cleanupJob.schedule,cleanupJob.command])).rows[0]?.job_id;
  if(typeof jobId!=='string'||!/^[1-9][0-9]*$/.test(jobId))throw Error('invalid_job');
  stage='fingerprint';const schemaSha256=await fingerprint(client);
  stage='record_receipt';await client.query('INSERT INTO kitsnode_member_private.performance_cleanup_installation(singleton,source_sha256,schema_sha256,job_id) VALUES(true,$1,$2,$3)',[sourceSha256,schemaSha256,jobId]);
  stage='verify_installation';current=await inspect(true);if(!current.installed||!Object.values(checks).every(Boolean))throw Error('cleanup_changed');
  stage='commit';commitAttempted=true;await client.query('COMMIT');begun=false;return result('applied');
 }catch(error){diagnostics=safeDiagnostics({stage,sqlstate:error?.code});return result(commitAttempted?'cleanup_commit_pending':'failed',commitAttempted?'cleanup_commit_unconfirmed':'cleanup_configuration_failed');}
 finally{if(begun&&!commitAttempted)try{await client.query('ROLLBACK');begun=false;}catch{}try{client?.release(begun?Error('cleanup_transaction_unconfirmed'):undefined);}catch{}}
}

export async function runPerformanceHistoryCleanupConfiguration({env=process.env,createPool=options=>new pg.Pool(options),configure=configurePerformanceHistoryCleanup}={}){
 const disabled=()=>({ok:false,phase:'disabled',checks:empty(),sourceSha256:null,scheduleKst:'04:00',code:'cleanup_configuration_disabled'});
 if(env.KITS_ADMIN_HISTORY_CLEANUP!=='reviewed_daily_cleanup')return disabled();
 let pool,apply=false;
 try{
  const action=env.KITS_ADMIN_HISTORY_CLEANUP_ACTION??'preview';if(!['preview','apply'].includes(action)||!uuid(env.KITS_ADMIN_RUNTIME_OPERATION_ID)||action==='apply'&&!hash(env.KITS_ADMIN_HISTORY_CLEANUP_SHA256))throw Error('invalid_configuration');
  apply=action==='apply';const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),target=new URL(config.databaseUrl);
  if(!['127.0.0.1','localhost','[::1]'].includes(target.hostname)&&target.hostname!==`db.${config.trustedProjectRef}.supabase.co`&&!(target.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(target.username).endsWith(`.${config.trustedProjectRef}`)))throw Error('invalid_target');
  target.searchParams.delete('options');target.searchParams.delete('application_name');
  pool=createPool({...createAdminDatabasePoolConfig({...config,databaseUrl:target.href},{readOnly:!apply}),max:1,idleTimeoutMillis:1000});
  const value=await configure({pool,trustedAdminActorId:config.trustedAdminActorId,runtimeOperationId:env.KITS_ADMIN_RUNTIME_OPERATION_ID,apply,expectedSourceSha256:env.KITS_ADMIN_HISTORY_CLEANUP_SHA256});
  const checks=Object.fromEntries(cleanupCheckIds.map(id=>[id,value?.checks?.[id]===true])),phase=['preview','applied','verified','blocked','failed','cleanup_commit_pending'].includes(value?.phase)?value.phase:null;
  const ok=value?.ok===true&&Object.values(checks).every(Boolean)&&hash(value?.sourceSha256)&&(apply?['applied','verified'].includes(phase):['preview','verified'].includes(phase));
  const result={ok,phase:ok?phase:apply&&(!phase||['preview','applied','verified'].includes(phase))?'cleanup_commit_pending':phase&&!['preview','applied','verified'].includes(phase)?phase:'failed',checks,sourceSha256:hash(value?.sourceSha256)?value.sourceSha256:null,scheduleKst:'04:00'};
  if(!ok){const diagnostics=safeDiagnostics(value?.diagnostics);if(diagnostics)result.diagnostics=diagnostics;}
  if(!ok)result.code=result.phase==='cleanup_commit_pending'?'cleanup_commit_unconfirmed':['invalid_configuration','cleanup_prerequisites_missing','cleanup_review_mismatch','cleanup_commit_unconfirmed','cleanup_configuration_failed'].includes(value?.code)?value.code:'cleanup_configuration_failed';return result;
 }catch{return {ok:false,phase:apply?'cleanup_commit_pending':'failed',checks:empty(),sourceSha256:null,scheduleKst:'04:00',code:apply?'cleanup_commit_unconfirmed':'cleanup_configuration_failed'};}
 finally{if(pool)try{await pool.end();}catch{}}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=await runPerformanceHistoryCleanupConfiguration();console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;
}

// Reused inside a separately locked add-on deployment transaction.
export {state as inspectPerformanceCleanupInstallation};
