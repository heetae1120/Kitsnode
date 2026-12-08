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
const root=fileURLToPath(new URL('../',import.meta.url));
export const adminControlSources=Object.freeze(['supabase/migrations/20261201171741_autobid_execution_control.sql','supabase/migrations/20261201171840_autobid_exact_session_recovery.sql','supabase/migrations/20261201172800_autobid_execution_control_budget_latch.sql','supabase/migrations/20261202012206_autobid_independent_budget_day_latch.sql']);
const sha=x=>createHash('sha256').update(x).digest('hex');
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
export const adminControlCheckIds=['history_installation','cleanup_installation','budget_installation','administrator_disabled','execution_disabled','controls_state_valid'];
const empty=()=>Object.fromEntries(adminControlCheckIds.map(id=>[id,false]));
export async function readAdminControlSources(){
 return Promise.all(adminControlSources.map(async source=>{const file=path.join(root,source),info=await lstat(file);if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>1048576)throw Error('invalid_source');return {source,sql:await readFile(file,'utf8')};}));
}
function namesFor(sources){
 const names=sources.flatMap(s=>[...s.sql.matchAll(/CREATE(?: OR REPLACE)? FUNCTION kitsnode_autobid_admin\.([a-z_]+)\(/g)].map(m=>m[1]));
 if(names.length<3||!names.includes('recovery_session_absent'))throw Error('invalid_source');return [...new Set(names)].sort();
}
async function fingerprint(db,names){
 const rows=(await db.query(`SELECT p.proname,pg_get_functiondef(p.oid) AS definition,p.proowner,p.proacl::text AS acl,p.prosecdef,p.proconfig,l.lanname,
  p.proowner=(SELECT relowner FROM pg_class WHERE oid='kitsnode_autobid_execution.rules'::regclass) AS owned,
  NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND a.grantee<>(SELECT oid FROM pg_roles WHERE rolname='kitsnode_autobid_config_server')) AS private,
  has_function_privilege('kitsnode_autobid_config_server',p.oid,'EXECUTE') AS executable
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname='kitsnode_autobid_admin' AND p.proname=ANY($1::text[]) ORDER BY p.proname`,[names])).rows;
 if(rows.length!==names.length||rows.some(r=>!r.owned||!r.private||r.executable!==(r.proname!=='canonical_control_json')||r.prosecdef!==(r.proname!=='canonical_control_json')||r.lanname!==(r.proname==='execution_control'?'plpgsql':'sql')||!r.proconfig?.includes('search_path=pg_catalog')))throw Error('invalid_controls_catalog');
 // The operations add-on replaces only the reviewed execution_control body.
 // Preserve this older receipt byte-for-byte: project that exact body back to
 // its original definition for comparison, retaining every actual catalog ACL,
 // owner, configuration and receipt field. Never adopt or rewrite a receipt.
 const execution=rows.find(r=>r.proname==='execution_control');
 const scheduled=await readFile(path.join(root,'supabase/migrations/20261204162847_autobid_scheduled_advertising_control.sql'),'utf8');
 const body=sql=>[...sql.matchAll(/CREATE(?: OR REPLACE)? FUNCTION kitsnode_autobid_admin\.execution_control\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/g)].at(-1)?.[1];
 const reviewed=body(scheduled);
 const actual=(await db.query("SELECT prosrc FROM pg_proc WHERE oid='kitsnode_autobid_admin.execution_control(uuid,uuid,bigint,uuid,text,text,uuid,jsonb)'::regprocedure")).rows[0]?.prosrc;
 if(!reviewed||typeof actual!=='string')throw Error('invalid_controls_source');
 if(actual===reviewed){
  const {inspectCurrentKeywordOperationsInstallation}=await import('./install-keyword-operations.mjs');
  const current=await inspectCurrentKeywordOperationsInstallation(db);
  if(current?.valid!==true||current.installed!==true||current.acl!==true)throw Error('unverified_scheduled_controls');
  const original=body((await readAdminControlSources()).at(-1).sql);
  if(!original||!execution.definition.includes(actual))throw Error('invalid_controls_projection');
  execution.definition=execution.definition.replace(actual,()=>original);
 }
 const receipt=(await db.query(`SELECT c.relrowsecurity AND NOT c.relforcerowsecurity AND c.relowner=(SELECT relowner FROM pg_class WHERE oid='kitsnode_autobid_execution.rules'::regclass)
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner)
 AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=c.oid) AS ok,
 (SELECT jsonb_agg(jsonb_build_object('name',attname,'type',format_type(atttypid,atttypmod),'required',attnotnull) ORDER BY attnum) FROM pg_attribute WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped) AS fields,
 (SELECT jsonb_agg(pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint WHERE conrelid=c.oid) AS constraints
 FROM pg_class c WHERE c.oid='kitsnode_member_private.admin_controls_installation'::regclass`)).rows[0];
 if(receipt?.ok!==true)throw Error('invalid_controls_receipt');
 return sha(JSON.stringify({rows,receipt}));
}
async function inspect(db,{names,sourceSha256,previousSourceSha256s=[],lock=false}){
 const presence=(await db.query("SELECT to_regclass('kitsnode_member_private.admin_controls_installation') IS NOT NULL AS receipt,(SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='kitsnode_autobid_admin' AND p.proname=ANY($1::text[])) AS functions",[names])).rows[0];
 if(!presence.receipt&&presence.functions===0)return {valid:true,installed:false};
 if(!presence.receipt||presence.functions!==names.length)return {valid:false,installed:false};
 const receipts=(await db.query('SELECT singleton,source_sha256,schema_sha256 FROM kitsnode_member_private.admin_controls_installation'+(lock?' FOR UPDATE':''))).rows;
 if(receipts.length!==1||receipts[0].singleton!==true||![sourceSha256,...previousSourceSha256s].includes(receipts[0].source_sha256))return {valid:false,installed:false};
 const valid=receipts[0].schema_sha256===await fingerprint(db,names);return {valid,installed:valid&&receipts[0].source_sha256===sourceSha256,upgrading:valid&&receipts[0].source_sha256!==sourceSha256,upgradeFromSha256:receipts[0].source_sha256};
}
export {inspect as inspectAdminControlInstallation};
export async function installAdminControls({pool,trustedAdminActorId,runtimeOperationId,apply=false,expectedSourceSha256,loadSources=readAdminControlSources,probeCron=inspectCronEngine}={}){
 let db,begun=false,committing=false,sourceSha256=null;const checks=empty();
 const result=(phase,code)=>({ok:['preview','applied','verified'].includes(phase),phase,checks,sourceSha256,...(code?{code}:{})});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||!uuid(runtimeOperationId)||typeof apply!=='boolean'||typeof loadSources!=='function'||typeof probeCron!=='function'||apply&&!hash(expectedSourceSha256))return result('failed','invalid_configuration');
 try{
  const [sources,history,cleanup,budget,manifest]=await Promise.all([loadSources(),readPerformanceHistorySource(),readCleanupSource(),readDailyBudgetSource(),readStandaloneSourceManifest()]);
  if(!Array.isArray(sources)||![2,3,4].includes(sources.length)||sources.some((s,i)=>s.source!==adminControlSources[i]||typeof s.sql!=='string'||!s.sql.trim()||Buffer.byteLength(s.sql)>1048576))throw Error('invalid_source');
  const names=namesFor(sources);sourceSha256=sha(JSON.stringify(sources.map(s=>[s.source,sha(s.sql)])));
  const previousSources=Object.fromEntries(Array.from({length:sources.length-2},(_,i)=>i+2).map(count=>[sha(JSON.stringify(sources.slice(0,count).map(s=>[s.source,sha(s.sql)]))),count]));
  const previousSourceSha256s=Object.keys(previousSources);
  if(apply&&expectedSourceSha256!==sourceSha256)return result('blocked','admin_controls_review_mismatch');
  db=await pool.connect();
  const check=async(lock=false)=>{
   const base=await inspectPerformanceHistoryInstallation(db,{trustedAdminActorId,runtimeOperationId,manifest,sourceSha256:sha(history.sql),lock});
   checks.history_installation=base.installed&&Object.values(base.checks).every(Boolean);checks.administrator_disabled=base.checks.administrator_disabled;checks.execution_disabled=base.checks.execution_disabled;
   const engine=await probeCron(db),prior=await inspectPerformanceCleanupInstallation(db,{sourceSha256:sha(cleanup.sql),engine,lock}),daily=await inspectDailyBudgetInstallation(db,{sourceSha256:sha(budget.sql),engine,lock});
   checks.cleanup_installation=engine.installed&&engine.available&&engine.timezoneUTC&&prior.valid&&prior.installed;checks.budget_installation=daily.valid&&daily.installed;
   const current=await inspect(db,{names,sourceSha256,previousSourceSha256s,lock});checks.controls_state_valid=current.valid;return current;
  };
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s'");let state=await check();await db.query('ROLLBACK');begun=false;
  if(!Object.values(checks).every(Boolean))return result('blocked','admin_controls_prerequisites_missing');if(state.installed)return result('verified');if(!apply)return result('preview');
  await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s'");await db.query("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-runtime-credentials-v1',0))");
  state=await check(true);if(!Object.values(checks).every(Boolean))return result('blocked','admin_controls_prerequisites_missing');if(state.installed)return result('verified');
  for(const source of state.upgrading?sources.slice(previousSources[state.upgradeFromSha256]):sources)await db.query(source.sql);
  if(!state.upgrading)await db.query("CREATE TABLE kitsnode_member_private.admin_controls_installation(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),schema_sha256 text NOT NULL CHECK(schema_sha256 ~ '^[a-f0-9]{64}$'),installed_at timestamptz NOT NULL DEFAULT clock_timestamp()); ALTER TABLE kitsnode_member_private.admin_controls_installation ENABLE ROW LEVEL SECURITY; REVOKE ALL ON kitsnode_member_private.admin_controls_installation FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;");
  const digest=await fingerprint(db,names);await db.query(state.upgrading?'UPDATE kitsnode_member_private.admin_controls_installation SET source_sha256=$1,schema_sha256=$2 WHERE singleton':'INSERT INTO kitsnode_member_private.admin_controls_installation(singleton,source_sha256,schema_sha256) VALUES(true,$1,$2)',[sourceSha256,digest]);
  state=await check(true);if(!state.installed||!Object.values(checks).every(Boolean))throw Error('verification_failed');
  committing=true;await db.query('COMMIT');begun=false;return result('applied');
 }catch{return result(committing?'admin_controls_commit_pending':'failed',committing?'admin_controls_commit_unconfirmed':'admin_controls_install_failed');}
 finally{if(begun&&!committing)try{await db.query('ROLLBACK');begun=false;}catch{}try{db?.release(begun?Error('controls_install_unconfirmed'):undefined);}catch{}}
}
export async function runAdminControlInstall({env=process.env,createPool=options=>new pg.Pool(options),install=installAdminControls}={}){
 const failed=()=>({ok:false,phase:'failed',checks:empty(),sourceSha256:null,code:'admin_controls_install_failed'});let pool,apply=false;
 if(env.KITS_ADMIN_CONTROLS_INSTALL!=='reviewed_addon')return {...failed(),phase:'disabled'};
 try{
  const action=env.KITS_ADMIN_CONTROLS_ACTION??'preview';if(!['preview','apply'].includes(action)||!uuid(env.KITS_ADMIN_RUNTIME_OPERATION_ID)||action==='apply'&&!hash(env.KITS_ADMIN_CONTROLS_SOURCE_SHA256))throw Error('invalid_configuration');
  apply=action==='apply';const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),url=new URL(config.databaseUrl);
  if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&url.hostname!=='db.'+config.trustedProjectRef+'.supabase.co'&&!(url.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(url.username).endsWith('.'+config.trustedProjectRef)))throw Error('invalid_target');
  url.searchParams.delete('options');url.searchParams.delete('application_name');pool=createPool({...createAdminDatabasePoolConfig({...config,databaseUrl:url.href},{readOnly:!apply}),max:1,idleTimeoutMillis:1000});
  const value=await install({pool,trustedAdminActorId:config.trustedAdminActorId,runtimeOperationId:env.KITS_ADMIN_RUNTIME_OPERATION_ID,apply,expectedSourceSha256:env.KITS_ADMIN_CONTROLS_SOURCE_SHA256});
  const checks=Object.fromEntries(adminControlCheckIds.map(id=>[id,value?.checks?.[id]===true])),phase=['preview','applied','verified','blocked','failed','admin_controls_commit_pending'].includes(value?.phase)?value.phase:'failed';
  const ok=value?.ok===true&&Object.values(checks).every(Boolean)&&hash(value.sourceSha256)&&(apply?['applied','verified']:['preview','verified']).includes(phase);
  return {ok,phase:!ok&&apply&&['preview','applied','verified'].includes(phase)?'admin_controls_commit_pending':phase,checks,sourceSha256:hash(value?.sourceSha256)?value.sourceSha256:null,...(!ok?{code:['invalid_configuration','admin_controls_review_mismatch','admin_controls_prerequisites_missing','admin_controls_commit_unconfirmed'].includes(value?.code)?value.code:'admin_controls_install_failed'}:{})};
 }catch{return {...failed(),phase:apply?'admin_controls_commit_pending':'failed'};}finally{try{await pool?.end();}catch{}}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const result=await runAdminControlInstall();console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;}
