import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {lstat,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {installConnectionAuthorization} from './install-connection-authorization.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const sha=x=>createHash('sha256').update(x).digest('hex');
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
export const keywordOperationsSources=Object.freeze([
 'supabase/migrations/20261204021355_autobid_advertising_profiles.sql',
 'supabase/migrations/20261204021657_autobid_campaign_budget_intents.sql',
 'supabase/migrations/20261204023528_autobid_cross_exclusion_plans.sql',
 'supabase/migrations/20261204023703_autobid_rank_observation_source.sql',
 'supabase/migrations/20261204030306_autobid_profile_start_guard.sql',
 'supabase/migrations/20261204030938_autobid_group_advertising_intents.sql',
 'supabase/migrations/20261204075802_autobid_campaign_advertising_intents.sql',
 'supabase/migrations/20261204162847_autobid_scheduled_advertising_control.sql',
]);
const prerequisites=Object.freeze([
 'supabase/migrations/20261201164202_autobid_daily_reported_budget.sql',
 'supabase/migrations/20261201171741_autobid_execution_control.sql',
 'supabase/migrations/20261201171840_autobid_exact_session_recovery.sql',
 'supabase/migrations/20261201172800_autobid_execution_control_budget_latch.sql',
 'supabase/migrations/20261202012206_autobid_independent_budget_day_latch.sql',
 'supabase/migrations/20261202005139_autobid_rule_preparation.sql',
 'supabase/migrations/20261202012142_autobid_execution_worker.sql',
]);
const receipt='kitsnode_member_private.keyword_operations_installation';
const role='kitsnode_autobid_config_server',worker='kitsnode_autobid_execution_worker';
const configFunctions=new Set(['advertising_profiles','campaign_budget_intent','cross_exclusion_group_state','cross_exclusion_data','cross_exclusion_record_start','rank_observation_source','group_advertising_action','campaign_advertising_action','reported_daily_budget','execution_control','recovery_session_absent','rule_preparation']);
export const keywordOperationsCheckIds=Object.freeze(['recognized_baseline','execution_prerequisites','execution_disabled','addon_state_valid','private_rpc_acl']);
const empty=()=>Object.fromEntries(keywordOperationsCheckIds.map(x=>[x,false]));
async function readSource(source){const file=path.join(root,source),s=await lstat(file);if(!s.isFile()||s.isSymbolicLink()||s.size<1||s.size>1048576)throw Error('invalid_source');return {source,sql:await readFile(file,'utf8')};}
export async function readKeywordOperationsSources(){return Promise.all(keywordOperationsSources.map(readSource));}
function functions(sql){return [...sql.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(kitsnode_autobid_admin\.[a-z_]+)\s*\(([\s\S]*?)\)\s+RETURNS\s+([\s\S]*?)\bAS\s+\$\$([\s\S]*?)\$\$\s*;/gi)].map(m=>({name:m[1],body:m[4].replaceAll('\r\n','\n').trim(),definer:/SECURITY\s+DEFINER/i.test(m[3]),config:[...m[3].matchAll(/\bSET\s+(\w+)\s*=\s*('[^']*'|[\w]+)/gi)].map(x=>x[1]+'='+x[2].replaceAll("'",''))}));}
function objects(sources){const sql=sources.map(x=>x.sql).join('\n');return {tables:[...sql.matchAll(/CREATE\s+TABLE\s+(kitsnode_autobid_admin\.[a-z_]+)/gi)].map(m=>m[1]),functions:[...new Map(functions(sql).map(f=>[f.name,f])).values()],triggers:[...sql.matchAll(/CREATE\s+TRIGGER\s+([a-z_]+)[\s\S]*?\bON\s+(kitsnode_[a-z_]+\.[a-z_]+)\s+FOR\s+EACH\s+ROW/gi)].map(m=>({name:m[1],table:m[2]}))};}
function reviewManifest(sources,count){if(!Array.isArray(sources)||sources.length!==count||sources.some((s,i)=>s.source!==keywordOperationsSources[i]||typeof s.sql!=='string'||!s.sql.trim()||Buffer.byteLength(s.sql)>1048576))throw Error('invalid_source');const manifest=sources.map(s=>({source:s.source,sha256:sha(s.sql)}));return {sourceSha256:sha(JSON.stringify(manifest.map(s=>[s.source,s.sha256]))),sources:manifest};}
export function keywordOperationsReviewManifest(sources){return reviewManifest(sources,keywordOperationsSources.length);}
async function matchFunctions(db,expected,{acl=false}={}){
 const names=expected.map(x=>x.name.split('.')[1]);
 const rows=(await db.query(`SELECT n.nspname||'.'||p.proname AS name,p.proname,p.prosrc,p.prosecdef,p.proconfig,pg_has_role(current_user,p.proowner,'USAGE') AS owned,
 (SELECT coalesce(jsonb_agg(r.rolname ORDER BY r.rolname),'[]'::jsonb) FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a LEFT JOIN pg_roles r ON r.oid=a.grantee WHERE a.grantee<>p.proowner) AS grantees
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='kitsnode_autobid_admin' AND p.proname=ANY($1::text[]) ORDER BY p.proname`,[names])).rows;
 if(rows.length!==expected.length)return false;
 return expected.every(e=>{const found=rows.filter(r=>r.name===e.name);if(found.length!==1)return false;const f=found[0],allowed=configFunctions.has(f.proname)?[role]:['rank_observation_worker','worker_action'].includes(f.proname)?[worker]:[];return f.owned&&f.prosrc.replaceAll('\r\n','\n').trim()===e.body&&f.prosecdef===e.definer&&JSON.stringify(f.proconfig??[])===JSON.stringify(e.config)&&(!acl||JSON.stringify(f.grantees)===JSON.stringify(allowed));});
}
async function privateAcl(db,o){
 const rows=(await db.query(`SELECT n.nspname||'.'||c.relname AS name,c.relkind='r' AND c.relrowsecurity AND NOT c.relforcerowsecurity AND pg_has_role(current_user,c.relowner,'USAGE')
 AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=c.oid)
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner)
 AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role','kitsnode_autobid_config_server','kitsnode_autobid_runtime','kitsnode_autobid_execution_worker']) r WHERE has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(r,c.oid,'SELECT,INSERT,UPDATE')) AS ok
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname||'.'||c.relname=ANY($1::text[])`,[[...o.tables,receipt]])).rows;
 return rows.length===o.tables.length+1&&rows.every(r=>r.ok===true)&&await matchFunctions(db,o.functions,{acl:true});
}
async function fingerprint(db,o){
 const material=(await db.query(`SELECT jsonb_build_object(
 'tables',(SELECT jsonb_agg(jsonb_build_object('name',n.nspname||'.'||c.relname,'owner',c.relowner,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'acl',c.relacl::text,
 'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'required',a.attnotnull,'generated',a.attgenerated,'identity',a.attidentity,'collation',a.attcollation,'acl',a.attacl::text,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
 'constraints',(SELECT jsonb_agg(jsonb_build_object('name',conname,'validated',convalidated,'definition',pg_get_constraintdef(oid)) ORDER BY conname) FROM pg_constraint WHERE conrelid=c.oid),
 'indexes',(SELECT jsonb_agg(jsonb_build_object('definition',pg_get_indexdef(indexrelid),'valid',indisvalid) ORDER BY indexrelid::regclass::text) FROM pg_index WHERE indrelid=c.oid),
 'policies',(SELECT jsonb_agg(jsonb_build_object('name',polname,'cmd',polcmd,'roles',polroles::text,'using',pg_get_expr(polqual,polrelid),'check',pg_get_expr(polwithcheck,polrelid)) ORDER BY polname) FROM pg_policy WHERE polrelid=c.oid),
 'triggers',(SELECT jsonb_agg(jsonb_build_object('name',tgname,'enabled',tgenabled,'definition',pg_get_triggerdef(oid)) ORDER BY tgname) FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal)) ORDER BY n.nspname,c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname||'.'||c.relname=ANY($1::text[])),
 'functions',(SELECT jsonb_agg(jsonb_build_object('name',p.oid::regprocedure::text,'definition',pg_get_functiondef(p.oid),'owner',p.proowner,'acl',p.proacl::text) ORDER BY p.oid::regprocedure::text) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname||'.'||p.proname=ANY($2::text[])),
 'externalTriggers',(SELECT jsonb_agg(jsonb_build_object('name',t.tgname,'table',t.tgrelid::regclass::text,'enabled',t.tgenabled,'definition',pg_get_triggerdef(t.oid)) ORDER BY t.tgrelid::regclass::text,t.tgname) FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname=ANY($3::text[]) AND t.tgrelid::regclass::text=ANY($4::text[]))) AS material`,[[...o.tables,receipt],o.functions.map(x=>x.name),o.triggers.map(x=>x.name),o.triggers.map(x=>x.table)])).rows[0]?.material;
 return sha(JSON.stringify(material));
}
async function inspect(db,o,digest,lock=false){
 const p=(await db.query(`SELECT to_regclass($1) IS NOT NULL AS receipt,(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname||'.'||c.relname=ANY($2::text[]))+(SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname||'.'||p.proname=ANY($3::text[]))+(SELECT count(*) FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname=ANY($4::text[]) AND t.tgrelid::regclass::text=ANY($5::text[])) AS objects`,[receipt,o.tables,o.functions.filter(x=>x.name!=='kitsnode_autobid_admin.execution_control').map(x=>x.name),o.triggers.map(x=>x.name),o.triggers.map(x=>x.table)])).rows[0];
 if(!p.receipt&&Number(p.objects)===0)return {valid:true,installed:false,acl:true};
 if(!p.receipt)return {valid:false,installed:false,acl:false};
 const rows=(await db.query(`SELECT singleton,source_sha256,schema_sha256 FROM ${receipt}${lock?' FOR UPDATE':''}`)).rows;
 const acl=await privateAcl(db,o),valid=acl&&rows.length===1&&rows[0].singleton===true&&rows[0].source_sha256===digest&&rows[0].schema_sha256===await fingerprint(db,o);
 return {valid,installed:valid,acl};
}
// Read-only catalog digest for owner maintenance and isolated historical seeds.
// A digest does not authorize installation: inspect still verifies receipt/ACL.
export async function fingerprintKeywordOperationsCatalog(db,sources){
 if(![6,7,keywordOperationsSources.length].includes(sources?.length))throw Error('invalid_source');
 reviewManifest(sources,sources.length);return fingerprint(db,objects(sources));
}
/** Owner-only, read-only verification of the exact current receipt/catalog.
 * No prerequisite installer recursion and no predecessor acceptance. */
export async function inspectCurrentKeywordOperationsInstallation(db){
 try{if(typeof db?.query!=='function')throw Error('invalid_database');const sources=await readKeywordOperationsSources(),review=keywordOperationsReviewManifest(sources);return {...await inspect(db,objects(sources),review.sourceSha256),sourceSha256:review.sourceSha256};}
 catch{return {valid:false,installed:false,acl:false};}
}
async function inspectWithPredecessor(db,o,digest,predecessors,lock){
 const current=await inspect(db,o,digest,lock);if(current.valid)return {...current,upgrading:false};
 for(const previous of predecessors){
 const prior=await inspect(db,previous.objects,previous.digest,lock);if(!prior.installed)continue;
 // Unreceipted campaign objects may not be overwritten or blessed. Existing
 // table triggers are checked in the predecessor fingerprint before the DDL.
 const delta=previous.delta;
 const present=(await db.query(`SELECT
 (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname||'.'||c.relname=ANY($1::text[]))+
 (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname||'.'||p.proname=ANY($2::text[]))+
 (SELECT count(*) FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname=ANY($3::text[]) AND t.tgrelid::regclass::text=ANY($4::text[])) AS objects`,[delta.tables,delta.functions.map(x=>x.name),delta.triggers.map(x=>x.name),delta.triggers.map(x=>x.table)])).rows[0];
 if(Number(present?.objects)===0)return {valid:true,installed:false,acl:true,upgrading:true,upgradeFromSha256:previous.digest,sourceCount:previous.count};
 }
 return current;
}
/** Owner-only addon installer. It never receives advertiser keys or starts a worker. */
export async function installKeywordOperations({pool,trustedAdminActorId,runtimeOperationId,apply=false,expectedSourceSha256,loadSources=readKeywordOperationsSources}={}){
 let db,begun=false,committing=false,sourceSha256=null,sourcesReport=[],upgradeFromSha256=null;const checks=empty();
 const result=(phase,code)=>({ok:['preview','applied','verified'].includes(phase),phase,sourceSha256,sources:sourcesReport,checks,...(upgradeFromSha256?{upgradeFromSha256}:{}),...(code?{code}:{})});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||!uuid(runtimeOperationId)||typeof apply!=='boolean'||typeof loadSources!=='function'||apply&&!hash(expectedSourceSha256))return result('failed','invalid_configuration');
 try{
  const [sources,deps]=await Promise.all([loadSources(),Promise.all(prerequisites.map(readSource))]);const review=keywordOperationsReviewManifest(sources);sourceSha256=review.sourceSha256;sourcesReport=review.sources;
  const o=objects(sources),priorObjects=objects(sources.slice(0,6)),delta=objects(sources.slice(6,7)),replacement=objects(sources.slice(7));
  if(priorObjects.tables.length!==11||priorObjects.functions.length!==15||priorObjects.triggers.length!==4||delta.tables.length!==1||delta.functions.length!==3||delta.triggers.length!==4||replacement.tables.length||replacement.triggers.length||replacement.functions.length!==2||functions(sources[7].sql).length!==2||!['kitsnode_autobid_admin.execution_control','kitsnode_autobid_admin.group_advertising_action'].every(name=>replacement.functions.some(f=>f.name===name)))throw Error('invalid_source_objects');
  const predecessors=[7,6].map(count=>({count,objects:objects(sources.slice(0,count)),delta:objects(sources.slice(count,7)),digest:reviewManifest(sources.slice(0,count),count).sourceSha256}));
  if(apply&&expectedSourceSha256!==sourceSha256)return result('blocked','keyword_operations_review_mismatch');
  db=await pool.connect();
  const check=async(lock=false)=>{
   if(lock){await db.query("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-runtime-credentials-v1',0))");await db.query('SELECT singleton FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton FOR SHARE');await db.query('LOCK TABLE kitsnode_member_private.protected_admin_subjects IN SHARE MODE');await db.query('SELECT singleton FROM kitsnode_autobid_execution.gate WHERE singleton FOR SHARE');await db.query('LOCK TABLE kitsnode_autobid_execution.rules,kitsnode_autobid_execution.attempts IN SHARE MODE');}
   // Reuse the existing strict standalone/owner/runtime/receipt verification in
   // this transaction. The nested checker cannot begin, roll back or release it.
   // Its read-only predicate is supplied here: our caller chose the transaction.
   const proxy={connect:async()=>({query:(sql,args)=>/^(BEGIN|ROLLBACK)/.test(sql)?Promise.resolve({rows:[]}):sql==="SELECT current_setting('transaction_read_only')='on' AS ok"?Promise.resolve({rows:[{ok:true}]}):db.query(sql,args),release(){}})};
   checks.recognized_baseline=(await installConnectionAuthorization({pool:proxy,trustedAdminActorId,runtimeOperationId})).phase==='verified';
   const state=await inspectWithPredecessor(db,o,sourceSha256,predecessors,lock);checks.addon_state_valid=state.valid;checks.private_rpc_acl=state.acl;if(state.upgrading)upgradeFromSha256=state.upgradeFromSha256;
   const expected=new Map();for(const d of deps)for(const f of functions(d.sql))expected.set(f.name,f);
   // Only an exact current eight-source receipt may use the replacement
   // prerequisite. Fresh/historical installs still require the original body.
   if(state.installed)for(const f of o.functions)if(expected.has(f.name))expected.set(f.name,f);
   checks.execution_prerequisites=await matchFunctions(db,[...expected.values()],{acl:true})&&(await db.query(`SELECT EXISTS(SELECT 1 FROM pg_roles r WHERE rolname=$1 AND NOT(rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication) AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid))
   AND NOT has_database_privilege($1,current_database(),'CREATE') AND NOT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname IN('auth','public','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') AND has_schema_privilege($1,oid,'CREATE'))
   AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') AND c.relkind IN('r','p') AND (pg_has_role($1,c.relowner,'USAGE') OR has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege($1,c.oid,'SELECT,INSERT,UPDATE')))
   AND NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') AND has_schema_privilege($1,n.oid,'USAGE') AND has_function_privilege($1,p.oid,'EXECUTE') AND NOT(n.nspname='kitsnode_autobid_admin' AND p.proname IN('worker_action','rank_observation_worker'))) AS ok`,[worker])).rows[0]?.ok===true;
   checks.execution_disabled=(await db.query("SELECT (SELECT count(*)=1 AND bool_and(NOT enabled) FROM kitsnode_autobid_execution.gate) AND NOT EXISTS(SELECT 1 FROM kitsnode_autobid_execution.rules WHERE running) AND NOT EXISTS(SELECT 1 FROM kitsnode_autobid_execution.attempts WHERE state IN('claimed','sending','consumed','unconfirmed')) AS ok")).rows[0]?.ok===true;
   return state;
  };
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s'");let state=await check();await db.query('ROLLBACK');begun=false;
  if(!Object.values(checks).every(Boolean))return result('blocked','keyword_operations_prerequisites_or_drift');if(state.installed)return result('verified');if(!apply)return result('preview');
  await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s'");state=await check(true);
  if(!Object.values(checks).every(Boolean))return result('blocked','keyword_operations_prerequisites_or_drift');if(state.installed)return result('verified');
  for(const source of state.upgrading?sources.slice(state.sourceCount):sources)await db.query(source.sql);
  if(!state.upgrading)await db.query(`CREATE TABLE ${receipt}(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),schema_sha256 text NOT NULL CHECK(schema_sha256 ~ '^[a-f0-9]{64}$'),installed_at timestamptz NOT NULL DEFAULT clock_timestamp()); ALTER TABLE ${receipt} ENABLE ROW LEVEL SECURITY; REVOKE ALL ON ${receipt} FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server,kitsnode_autobid_runtime,kitsnode_autobid_execution_worker;`);
  if(!await privateAcl(db,o))throw Error('invalid_private_acl');
  const triggers=(await db.query('SELECT count(*)::int AS n FROM pg_trigger WHERE NOT tgisinternal AND tgenabled=\'O\' AND tgname=ANY($1::text[]) AND tgrelid::regclass::text=ANY($2::text[])',[o.triggers.map(x=>x.name),o.triggers.map(x=>x.table)])).rows[0]?.n;
  if(triggers!==o.triggers.length)throw Error('invalid_triggers');
  await db.query(state.upgrading?`UPDATE ${receipt} SET source_sha256=$1,schema_sha256=$2 WHERE singleton`:`INSERT INTO ${receipt}(singleton,source_sha256,schema_sha256) VALUES(true,$1,$2)`,[sourceSha256,await fingerprint(db,o)]);
  state=await check(true);if(!state.installed||!Object.values(checks).every(Boolean))throw Error('verification_failed');
  committing=true;await db.query('COMMIT');begun=false;return result('applied');
 }catch{return result(committing?'keyword_operations_commit_pending':'failed',committing?'keyword_operations_commit_unconfirmed':'keyword_operations_install_failed');}
 finally{if(begun&&!committing)try{await db.query('ROLLBACK');begun=false;}catch{}try{db?.release(begun?Error('keyword_operations_install_unconfirmed'):undefined);}catch{}}
}
export async function runKeywordOperationsInstall({env=process.env,createPool=options=>new pg.Pool(options),install=installKeywordOperations}={}){
 let pool;try{
  const action=env.KITS_ADMIN_KEYWORD_OPERATIONS_ACTION??'preview';if(!['preview','apply'].includes(action)||!uuid(env.KITS_ADMIN_RUNTIME_OPERATION_ID)||action==='apply'&&(env.KITS_ADMIN_KEYWORD_OPERATIONS_INSTALL!=='reviewed_addon'||!hash(env.KITS_ADMIN_KEYWORD_OPERATIONS_SOURCE_SHA256)))throw Error('invalid_configuration');
  const apply=action==='apply';const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),url=new URL(config.databaseUrl);
  if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&url.hostname!=='db.'+config.trustedProjectRef+'.supabase.co'&&!(url.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(url.username).endsWith('.'+config.trustedProjectRef)))throw Error('invalid_target');
  url.searchParams.delete('options');url.searchParams.delete('application_name');pool=createPool({...createAdminDatabasePoolConfig({...config,databaseUrl:url.href},{readOnly:!apply}),max:1,idleTimeoutMillis:1000});
  const r=await install({pool,trustedAdminActorId:config.trustedAdminActorId,runtimeOperationId:env.KITS_ADMIN_RUNTIME_OPERATION_ID,apply,expectedSourceSha256:env.KITS_ADMIN_KEYWORD_OPERATIONS_SOURCE_SHA256});
  const checks=Object.fromEntries(keywordOperationsCheckIds.map(x=>[x,r?.checks?.[x]===true]));
  const phases=['preview','applied','verified','blocked','failed','keyword_operations_commit_pending'],phase=phases.includes(r?.phase)?r.phase:apply?'keyword_operations_commit_pending':'failed';
  const sources=Array.isArray(r?.sources)&&r.sources.length===keywordOperationsSources.length&&r.sources.every((s,i)=>s.source===keywordOperationsSources[i]&&hash(s.sha256))?r.sources.map(s=>({source:s.source,sha256:s.sha256})):[];
  const ok=r?.ok===true&&Object.values(checks).every(Boolean)&&hash(r?.sourceSha256)&&sources.length===keywordOperationsSources.length&&(apply?['applied','verified']:['preview','verified']).includes(phase);
  const codes=['invalid_configuration','keyword_operations_prerequisites_or_drift','keyword_operations_review_mismatch','keyword_operations_commit_unconfirmed','keyword_operations_install_failed'];
  return {ok,phase:!ok&&['preview','applied','verified'].includes(phase)?apply?'keyword_operations_commit_pending':'failed':phase,checks,sourceSha256:hash(r?.sourceSha256)?r.sourceSha256:null,sources,...(hash(r?.upgradeFromSha256)?{upgradeFromSha256:r.upgradeFromSha256}:{}),...(!ok?{code:codes.includes(r?.code)?r.code:'keyword_operations_install_failed'}:{})};
 }catch{return {ok:false,phase:'failed',code:'keyword_operations_install_failed',checks:empty(),sourceSha256:null,sources:[]};}finally{try{await pool?.end();}catch{}}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const result=await runKeywordOperationsInstall();console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;}
