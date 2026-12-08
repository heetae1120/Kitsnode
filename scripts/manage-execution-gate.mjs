import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {inspectExecutionWorkerReadiness} from '../keyword-api/src/autobid-worker-readiness.mjs';
import {inspectReviewedRankSource} from '../keyword-api/src/autobid-observed-source-readiness.mjs';
import {readFile} from 'node:fs/promises';
import {readExecutionWorkerConfig} from '../keyword-api/src/autobid-worker-server.mjs';
import {readStandaloneSourceManifest} from './provision-admin-standalone.mjs';
import {readPerformanceHistorySource,inspectPerformanceHistoryInstallation} from './install-performance-history.mjs';
import {readCleanupSource,inspectCronEngine,inspectPerformanceCleanupInstallation} from './configure-performance-history-cleanup.mjs';
import {readDailyBudgetSource,inspectDailyBudgetInstallation} from './install-daily-budget.mjs';
import {readAdminControlSources,inspectAdminControlInstallation} from './install-admin-controls.mjs';
import {readRulePreparationSource,inspectRulePreparationInstallation} from './install-rule-preparation.mjs';
import {readExecutionWorkerSource,inspectExecutionWorkerInstallation} from './install-execution-worker.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x);
const xid=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,9})$/.test(x)&&BigInt(x)<=4294967295n;
const stamp=x=>Number.isSafeInteger(x)&&x>=0;
export const executionGateCheckIds=Object.freeze(['owner_connection','gate_identity','administrator_ready','designated_administrator','administrator_healthy','baseline_manifest','history_installation','cleanup_installation','budget_installation','controls_installation','preparation_installation','worker_installation','runtime_role_restricted','worker_role_restricted','worker_readiness','no_unresolved_attempts','rules_stopped']);
const empty=()=>Object.fromEntries(executionGateCheckIds.map(key=>[key,false]));
const failure=()=>({ok:false,phase:'failed',action:'enable',checks:empty(),gateEnabled:null,gateVersion:null,reviewedAtMs:null,reviewDigest:null,code:'gate_management_failed'});

export async function readExecutionGateSources(){
 const [manifest,history,cleanup,budget,controls,preparation,worker]=await Promise.all([readStandaloneSourceManifest(),readPerformanceHistorySource(),readCleanupSource(),readDailyBudgetSource(),readAdminControlSources(),readRulePreparationSource(),readExecutionWorkerSource()]);
 const rankSource={source:'supabase/migrations/20261204023703_autobid_rank_observation_source.sql',sql:await readFile(new URL('../supabase/migrations/20261204023703_autobid_rank_observation_source.sql',import.meta.url),'utf8')};
 return {manifest,history,cleanup,budget,controls,preparation,worker,rankSource};
}
function sourceDigest(sources){
 if(!Array.isArray(sources?.manifest)||sources.manifest.length!==6||sources.manifest.some(item=>typeof item.source!=='string'||!hash(item.sha256))||new Set(sources.manifest.map(x=>x.source)).size!==6||!Array.isArray(sources.controls)||sources.controls.length!==4)throw Error('invalid_source');
 const addons=[sources.history,sources.cleanup,sources.budget,...sources.controls,sources.preparation,sources.worker,...(sources.rankSource?[sources.rankSource]:[])];
 if(addons.some(item=>typeof item?.source!=='string'||typeof item.sql!=='string'||!item.sql.trim()||Buffer.byteLength(item.sql)>1048576))throw Error('invalid_source');
 return sha(JSON.stringify([...sources.manifest.map(x=>[x.source,x.sha256]),...addons.map(x=>[x.source,sha(x.sql)])]));
}
// Programmatic owner-pool checker retained for isolated tests and callers with
// explicit SET permission. The CLI uses an independent worker login below;
// neither checker invokes a worker RPC or constructs a scheduler.
async function inspectWorker(pool,operationId){
 return inspectExecutionWorkerReadiness({operationId,pool:{connect:async()=>{
  const db=await pool.connect();let roleFailure;
  return {query:async(...args)=>{
   const result=await db.query(...args);
   if(args[0]==='BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')try{await db.query('SET LOCAL ROLE kitsnode_autobid_worker');}catch(error){roleFailure=error;try{await db.query('ROLLBACK');}catch{}throw error;}
   return result;
  },release:error=>db.release(roleFailure??error)};
 }}});
}
async function inspectPrerequisites(db,{sources,trustedAdminActorId,runtimeOperationId,workerOperationId,lock,probeCron}){
 const history=await inspectPerformanceHistoryInstallation(db,{trustedAdminActorId,runtimeOperationId,manifest:sources.manifest,sourceSha256:sha(sources.history.sql),lock});
 const engine=await probeCron(db);
 const cleanup=await inspectPerformanceCleanupInstallation(db,{sourceSha256:sha(sources.cleanup.sql),engine,lock});
 const budget=await inspectDailyBudgetInstallation(db,{sourceSha256:sha(sources.budget.sql),engine,lock});
 const controls=await inspectAdminControlInstallation(db,{names:['canonical_control_json','execution_control','recovery_session_absent'],sourceSha256:sha(JSON.stringify(sources.controls.map(x=>[x.source,sha(x.sql)]))),lock});
 const preparation=await inspectRulePreparationInstallation(db,{sourceSha256:sha(sources.preparation.sql),engine,lock});
 const worker=await inspectExecutionWorkerInstallation(db,{sourceSha256:sha(sources.worker.sql),lock});
 const rankSource=await inspectReviewedRankSource(db);
 const login=(await db.query(`/* gate-management:worker-role */ SELECT EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname='kitsnode_autobid_worker' AND r.rolcanlogin AND r.rolinherit AND r.rolconnlimit=6 AND r.rolconfig IS NULL
  AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication) AND shobj_description(r.oid,'pg_authid')=$1
  AND (SELECT count(*)=1 AND bool_and(p.rolname='kitsnode_autobid_execution_worker' AND NOT m.admin_option) FROM pg_auth_members m JOIN pg_roles p ON p.oid=m.roleid WHERE m.member=r.oid))
  AND NOT has_database_privilege('kitsnode_autobid_worker',current_database(),'CREATE')
  AND NOT EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN('public','auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') AND has_schema_privilege('kitsnode_autobid_worker',n.oid,'CREATE'))
  AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') AND c.relkind IN('r','p') AND (pg_has_role('kitsnode_autobid_worker',c.relowner,'USAGE') OR has_table_privilege('kitsnode_autobid_worker',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege('kitsnode_autobid_worker',c.oid,'SELECT,INSERT,UPDATE')))
  AND NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') AND has_schema_privilege('kitsnode_autobid_worker',n.oid,'USAGE') AND has_function_privilege('kitsnode_autobid_worker',p.oid,'EXECUTE') AND NOT(n.nspname='kitsnode_autobid_admin' AND (p.proname='worker_action' OR $2::boolean AND p.proname='rank_observation_worker'))) AS ok`,[`kitsnode_worker_v1:${workerOperationId}:${sha(sources.worker.sql)}`,rankSource.valid&&rankSource.available])).rows[0]?.ok===true&&rankSource.valid;
 return {baseline_manifest:history.checks.baseline_manifest,designated_administrator:history.checks.designated_administrator,administrator_healthy:history.checks.administrator_healthy,
  runtime_role_restricted:history.checks.runtime_role_restricted,history_installation:history.installed&&history.checks.addon_state_valid,
  cleanup_installation:engine.installed&&engine.available&&engine.timezoneUTC&&cleanup.valid&&cleanup.installed,budget_installation:budget.valid&&budget.installed,
  controls_installation:controls.valid&&controls.installed,preparation_installation:preparation.valid&&preparation.installed,worker_installation:worker.valid&&worker.installed,worker_role_restricted:login};
}

/** Owner-only maintenance. Default preview reads without changing any row.
 * Disabling never clears approvals, rules or unknown attempts. Enabling
 * requires every rule stopped; individual starts are a separate action. */
export async function manageExecutionGate({pool,trustedAdminActorId,runtimeOperationId,workerOperationId,action='enable',apply=false,expectedGateVersion,approvedReviewDigest,reviewedAtMs,now=Date.now,loadSources=readExecutionGateSources,inspect=inspectPrerequisites,checkWorker=inspectWorker,probeCron=inspectCronEngine}={}){
 let db,begun=false,committing=false,gateEnabled=null,gateVersion=null,reviewDigest=null,reviewTime=null;const checks=empty();
 const result=(phase,code)=>({ok:['preview','enabled','disabled'].includes(phase),phase,action,checks,gateEnabled,gateVersion,reviewedAtMs:reviewTime,reviewDigest,...(code?{code}:{})});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||!['enable','disable'].includes(action)||typeof apply!=='boolean'||typeof now!=='function'||typeof loadSources!=='function'||typeof inspect!=='function'||typeof checkWorker!=='function'||action==='enable'&&(!uuid(runtimeOperationId)||!uuid(workerOperationId))||apply&&(!xid(expectedGateVersion)||!hash(approvedReviewDigest)||!stamp(reviewedAtMs)))return result('failed','invalid_configuration');
 try{
  const start=now();if(!stamp(start))throw Error('invalid_clock');reviewTime=apply?reviewedAtMs:start;
  if(start<reviewTime||start-reviewTime>120000)return result('blocked','gate_review_expired');
  const sources=action==='enable'?await loadSources():null,sourceSha=action==='enable'?sourceDigest(sources):null;
  if(action==='enable')checks.worker_readiness=(await checkWorker(pool,workerOperationId))?.ready===true;
  db=await pool.connect();await db.query(apply?'BEGIN ISOLATION LEVEL READ COMMITTED':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
  await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s'");
  if(apply)await db.query("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-runtime-credentials-v1',0))");
  checks.owner_connection=(await db.query(`/* gate-management:owner */ SELECT pg_has_role(current_user,c.relowner,'USAGE') AND pg_has_role(current_user,c.relowner,'MEMBER') AND has_table_privilege(current_user,c.oid,'SELECT,UPDATE')
   AND current_user NOT IN('kitsnode_autobid_config_server','kitsnode_autobid_runtime','kitsnode_autobid_execution_worker','kitsnode_autobid_worker','anon','authenticated','service_role') AS ok
   FROM pg_class c WHERE c.oid='kitsnode_autobid_execution.gate'::regclass`)).rows[0]?.ok===true;
  if(!checks.owner_connection){await db.query('ROLLBACK');begun=false;return result('blocked','owner_connection_required');}
  // Match worker lock order: registry/subjects before gate. A disabled gate
  // is still writable if the administrator is suspended or a receipt broke.
  const registries=action==='enable'?(await db.query('SELECT singleton,ready,version::text FROM kitsnode_member_private.protected_admin_registry_state'+(apply?' FOR UPDATE':''))).rows:[];
  if(action==='enable')checks.administrator_ready=registries.length===1&&registries[0].singleton===true&&registries[0].ready===true;
  if(apply&&action==='enable')await db.query('LOCK TABLE kitsnode_member_private.protected_admin_subjects IN SHARE MODE');
  const gates=(await db.query('SELECT singleton,enabled,xmin::text AS version FROM kitsnode_autobid_execution.gate'+(apply?' FOR UPDATE':''))).rows;
  checks.gate_identity=gates.length===1&&gates[0].singleton===true&&typeof gates[0].enabled==='boolean'&&xid(gates[0].version);
  if(!checks.gate_identity){await db.query('ROLLBACK');begun=false;return result('blocked','gate_prerequisites_missing');}
  gateEnabled=gates[0].enabled;gateVersion=gates[0].version;
  let runningRules=0;
  if(action==='enable'){
   Object.assign(checks,await inspect(db,{sources,trustedAdminActorId,runtimeOperationId,workerOperationId,lock:apply,probeCron}));
   checks.no_unresolved_attempts=(await db.query("SELECT NOT EXISTS(SELECT 1 FROM kitsnode_autobid_execution.attempts WHERE state IN('claimed','sending','consumed','paused','unconfirmed')) AS ok")).rows[0]?.ok===true;
   runningRules=Number((await db.query('SELECT count(*)::text AS n FROM kitsnode_autobid_execution.rules WHERE running')).rows[0]?.n);
   if(!Number.isSafeInteger(runningRules)||runningRules<0)throw Error('invalid_rules');
   checks.rules_stopped=runningRules===0;
  }
  reviewDigest=sha(JSON.stringify({version:1,action,gateVersion,gateEnabled,reviewedAtMs:reviewTime,sourceSha,administrator:trustedAdminActorId,runtimeOperationId:action==='enable'?runtimeOperationId:null,workerOperationId:action==='enable'?workerOperationId:null,registryVersion:registries[0]?.version??null,runningRules,checks}));
  const ready=action==='disable'?checks.owner_connection&&checks.gate_identity:Object.values(checks).every(Boolean);
  const finish=now();if(!stamp(finish)||finish<start||finish<reviewTime||finish-reviewTime>120000){await db.query('ROLLBACK');begun=false;return result('blocked','gate_review_expired');}
  if(!ready||apply&&(gateVersion!==expectedGateVersion||reviewDigest!==approvedReviewDigest)){await db.query('ROLLBACK');begun=false;return result('blocked',ready?'gate_review_mismatch':'gate_prerequisites_missing');}
  if(!apply){await db.query('ROLLBACK');begun=false;return result('preview');}
  const updated=await db.query('UPDATE kitsnode_autobid_execution.gate SET enabled=$1 WHERE singleton AND xmin::text=$2 RETURNING enabled,xmin::text AS version',[action==='enable',expectedGateVersion]);
  if(updated.rows.length!==1||updated.rows[0].enabled!==(action==='enable')||!xid(updated.rows[0].version)||updated.rows[0].version===expectedGateVersion)throw Error('gate_changed');
  committing=true;await db.query('COMMIT');begun=false;gateEnabled=updated.rows[0].enabled;gateVersion=updated.rows[0].version;return result(action==='enable'?'enabled':'disabled');
 }catch{return result(committing?'gate_commit_pending':'failed',committing?'gate_commit_unconfirmed':'gate_management_failed');}
 finally{if(begun&&!committing)try{await db.query('ROLLBACK');begun=false;}catch{}try{db?.release(begun?Error('gate_transaction_unconfirmed'):undefined);}catch{}}
}

export async function runExecutionGateManagement({env=process.env,createPool=options=>new pg.Pool(options),manage=manageExecutionGate}={}){
 if(env.KITS_ADMIN_GATE_MANAGEMENT!=='reviewed_gate')return {...failure(),phase:'disabled',code:'gate_management_disabled'};
 let pool,workerPool,attempted=false;
 try{
  const action=env.KITS_ADMIN_GATE_ACTION??'enable',apply=env.KITS_ADMIN_GATE_APPLY==='reviewed_change';
  if(!['enable','disable'].includes(action)||env.KITS_ADMIN_GATE_APPLY!==undefined&&!apply)throw Error('invalid_configuration');
  const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),url=new URL(config.databaseUrl);
  if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&url.hostname!==`db.${config.trustedProjectRef}.supabase.co`&&!(url.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(url.username).endsWith(`.${config.trustedProjectRef}`)))throw Error('invalid_configuration');
  url.searchParams.delete('options');url.searchParams.delete('application_name');
  let checkWorker;
  if(action==='enable'){
   // Authenticate the already-issued RPC-only worker independently. Hosted
   // owners need not have SET ROLE membership; no permission fallback occurs.
   const worker=readExecutionWorkerConfig({KITS_ADMIN_EXECUTION_WORKER:'approved_rules',KITS_AUTOBID_WORKER_DATABASE_URL:env.KITS_AUTOBID_WORKER_DATABASE_URL,KITS_ADMIN_WORKER_OPERATION_ID:env.KITS_ADMIN_WORKER_OPERATION_ID,KITS_ADMIN_WORKER_ESTIMATE_POLICY:env.KITS_ADMIN_WORKER_ESTIMATE_POLICY??'naver_average_position_bid_v1',KITS_ADMIN_RANK_OBSERVATIONS:env.KITS_ADMIN_RANK_OBSERVATIONS,KITS_ADMIN_ADVERTISING_PROFILES:env.KITS_ADMIN_ADVERTISING_PROFILES,KITS_ADMIN_RULE_PREPARATION:env.KITS_ADMIN_RULE_PREPARATION,KITS_ADMIN_EXECUTION_CONTROL:'reviewed_rules',KITS_ADMIN_DAILY_BUDGET:'reported_stop'},config);
   workerPool=createPool({...createAdminDatabasePoolConfig({...config,databaseUrl:worker.databaseUrl},{readOnly:true}),max:1,idleTimeoutMillis:1000});
   checkWorker=()=>inspectExecutionWorkerReadiness({pool:workerPool,operationId:worker.operationId,observedRankEnabled:worker.estimatePolicy==='observed_keyword_rank_pc_v1'});
  }
  pool=createPool({...createAdminDatabasePoolConfig({...config,databaseUrl:url.href},{readOnly:!apply}),max:1,idleTimeoutMillis:1000});attempted=apply;
  const value=await manage({pool,trustedAdminActorId:config.trustedAdminActorId,runtimeOperationId:env.KITS_ADMIN_RUNTIME_OPERATION_ID,workerOperationId:env.KITS_ADMIN_WORKER_OPERATION_ID,...(checkWorker?{checkWorker}:{}),action,apply,expectedGateVersion:env.KITS_ADMIN_GATE_VERSION,approvedReviewDigest:env.KITS_ADMIN_GATE_DIGEST,reviewedAtMs:env.KITS_ADMIN_GATE_REVIEWED_AT===undefined?undefined:Number(env.KITS_ADMIN_GATE_REVIEWED_AT)});
  const phases=['preview','enabled','disabled','blocked','failed','gate_commit_pending'],phase=phases.includes(value?.phase)?value.phase:'failed';
  const checks=Object.fromEntries(executionGateCheckIds.map(id=>[id,value?.checks?.[id]===true]));
  const ok=value?.ok===true&&phase===(apply?(action==='enable'?'enabled':'disabled'):'preview')&&(action==='disable'?checks.owner_connection&&checks.gate_identity:Object.values(checks).every(Boolean))&&xid(value?.gateVersion)&&stamp(value?.reviewedAtMs)&&hash(value?.reviewDigest)&&typeof value?.gateEnabled==='boolean'&&(!apply||value.gateEnabled===(action==='enable'));
  return {ok,phase:!ok&&attempted&&['preview','enabled','disabled'].includes(phase)?'gate_commit_pending':phase,action,checks,gateEnabled:typeof value?.gateEnabled==='boolean'?value.gateEnabled:null,gateVersion:xid(value?.gateVersion)?value.gateVersion:null,reviewedAtMs:stamp(value?.reviewedAtMs)?value.reviewedAtMs:null,reviewDigest:hash(value?.reviewDigest)?value.reviewDigest:null,...(!ok?{code:['invalid_configuration','owner_connection_required','gate_review_expired','gate_review_mismatch','gate_prerequisites_missing','gate_commit_unconfirmed'].includes(value?.code)?value.code:'gate_management_failed'}:{})};
 }catch{return {...failure(),phase:attempted?'gate_commit_pending':'failed',code:attempted?'gate_commit_unconfirmed':'gate_management_failed'};}finally{try{await pool?.end();}catch{}try{await workerPool?.end();}catch{}}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const result=await runExecutionGateManagement();console.log(JSON.stringify(result));process.exitCode=result.ok||result.phase==='disabled'?0:1;}
