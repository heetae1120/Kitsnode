import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {lstat,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {readStandaloneSourceManifest} from './provision-admin-standalone.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
export const performanceHistorySource='supabase/migrations/20261201155955_autobid_performance_history.sql';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
const ids=['baseline_manifest','designated_administrator','administrator_healthy','administrator_disabled','execution_disabled','runtime_role_restricted','addon_state_valid'];
const checksEmpty=()=>Object.fromEntries(ids.map(id=>[id,false]));
const failed=()=>({ok:false,phase:'failed',checks:checksEmpty(),sourceSha256:null,code:'performance_history_install_failed'});

export async function readPerformanceHistorySource(){
 const filename=path.join(root,performanceHistorySource),info=await lstat(filename);
 if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>1048576)throw Error('invalid_source');
 const sql=await readFile(filename,'utf8');return {source:performanceHistorySource,sql};
}

// These are only the add-on's named objects. Object definitions, owners,
// policies, privileges and trigger enablement are all part of the receipt.
async function catalogFingerprint(client){
 const value=(await client.query(`/* history-addon:catalog */ SELECT jsonb_build_object(
  'tables',(SELECT jsonb_agg(jsonb_build_object('schema',n.nspname,'name',c.relname,'owner',c.relowner,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'acl',c.relacl::text,
   'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'notnull',a.attnotnull,'generated',a.attgenerated,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
   'constraints',(SELECT jsonb_agg(pg_get_constraintdef(k.oid) ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid=c.oid),
   'indexes',(SELECT jsonb_agg(pg_get_indexdef(i.indexrelid) ORDER BY i.indexrelid::regclass::text) FROM pg_index i WHERE i.indrelid=c.oid),
   'policies',(SELECT jsonb_agg(jsonb_build_object('name',p.polname,'roles',p.polroles::text,'command',p.polcmd,'permissive',p.polpermissive,'using',pg_get_expr(p.polqual,p.polrelid),'check',pg_get_expr(p.polwithcheck,p.polrelid)) ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid)) ORDER BY n.nspname,c.relname)
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE (n.nspname='kitsnode_autobid_admin' AND c.relname='performance_days') OR (n.nspname='kitsnode_member_private' AND c.relname='addon_installations')),
  'functions',(SELECT jsonb_agg(jsonb_build_object('name',p.oid::regprocedure::text,'definition',pg_get_functiondef(p.oid),'owner',p.proowner,'acl',p.proacl::text) ORDER BY p.oid::regprocedure::text) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='kitsnode_autobid_admin' AND p.proname IN('valid_performance_payload','detach_performance_history','purge_performance_history')),
  'triggers',(SELECT jsonb_agg(jsonb_build_object('name',t.tgname,'enabled',t.tgenabled,'definition',pg_get_triggerdef(t.oid)) ORDER BY t.tgname) FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgrelid='kitsnode_autobid_admin.connections'::regclass AND t.tgname IN('detach_performance_history_on_update','detach_performance_history_on_delete'))
 ) AS material`)).rows[0]?.material;
 if(!value||typeof value!=='object')throw Error('invalid_catalog');return sha(JSON.stringify(value));
}

async function catalogValid(client){
 return (await client.query(`/* history-addon:shape */ SELECT
  (SELECT count(*)=1 AND bool_and(c.relkind='r' AND c.relrowsecurity AND NOT c.relforcerowsecurity)
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='kitsnode_autobid_admin' AND c.relname='performance_days')
  AND (SELECT count(*)=3 FROM pg_policy WHERE polrelid='kitsnode_autobid_admin.performance_days'::regclass AND polname IN('config_server_select','config_server_insert','config_server_update'))
  AND (SELECT count(*)=2 AND bool_and(t.tgenabled='O' AND t.tgfoid='kitsnode_autobid_admin.detach_performance_history()'::regprocedure)
   FROM pg_trigger t WHERE t.tgrelid='kitsnode_autobid_admin.connections'::regclass AND NOT t.tgisinternal AND t.tgname IN('detach_performance_history_on_update','detach_performance_history_on_delete'))
  AND EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='kitsnode_autobid_admin' AND indexname='performance_days_scope_date')
  AND EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='kitsnode_autobid_admin' AND indexname='performance_days_expiry')
  AND (SELECT count(*)=3 AND bool_and(p.proconfig=ARRAY['search_path=pg_catalog'] AND (p.proname='detach_performance_history')=p.prosecdef)
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='kitsnode_autobid_admin' AND p.proname IN('valid_performance_payload','detach_performance_history','purge_performance_history'))
  AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) role_name WHERE
   has_table_privilege(role_name,'kitsnode_autobid_admin.performance_days','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_function_privilege(role_name,'kitsnode_autobid_admin.valid_performance_payload(jsonb)','EXECUTE')
   OR has_function_privilege(role_name,'kitsnode_autobid_admin.detach_performance_history()','EXECUTE')
   OR has_function_privilege(role_name,'kitsnode_autobid_admin.purge_performance_history(integer)','EXECUTE'))
  AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['kitsnode_autobid_runtime','kitsnode_autobid_config_server']) role_name WHERE
   NOT has_table_privilege(role_name,'kitsnode_autobid_admin.performance_days','SELECT')
   OR NOT has_table_privilege(role_name,'kitsnode_autobid_admin.performance_days','INSERT')
   OR NOT has_table_privilege(role_name,'kitsnode_autobid_admin.performance_days','UPDATE')
   OR has_table_privilege(role_name,'kitsnode_autobid_admin.performance_days','DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR NOT has_function_privilege(role_name,'kitsnode_autobid_admin.valid_performance_payload(jsonb)','EXECUTE')
   OR has_function_privilege(role_name,'kitsnode_autobid_admin.detach_performance_history()','EXECUTE')
   OR has_function_privilege(role_name,'kitsnode_autobid_admin.purge_performance_history(integer)','EXECUTE')
   OR has_table_privilege(role_name,'kitsnode_member_private.addon_installations','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS ok`)).rows[0]?.ok===true;
}

async function inspect(client,{trustedAdminActorId,runtimeOperationId,manifest,sourceSha256,lock=false}){
 const checks=checksEmpty();
 const registry=(await client.query(`/* history-addon:registry */ SELECT singleton,ready,version FROM kitsnode_member_private.protected_admin_registry_state${lock?' FOR UPDATE':''}`)).rows;
 checks.administrator_disabled=registry.length===1&&registry[0].singleton===true&&registry[0].ready===false;
 if(lock)await client.query('LOCK TABLE kitsnode_member_private.protected_admin_subjects IN SHARE MODE');
 const subjects=(await client.query(`/* history-addon:subjects */ SELECT subject_id FROM kitsnode_member_private.protected_admin_subjects${lock?' FOR SHARE':''}`)).rows;
 checks.designated_administrator=subjects.length===1&&subjects[0].subject_id?.toLowerCase()===trustedAdminActorId.toLowerCase();
 const health=`/* history-addon:health */ SELECT aud='authenticated' AND deleted_at IS NULL AND is_anonymous IS NOT TRUE AND (banned_until IS NULL OR banned_until<=clock_timestamp()) AS ok FROM auth.users WHERE id=$1::uuid`;
 checks.administrator_healthy=(await client.query(health+(lock?' FOR SHARE':''),[trustedAdminActorId])).rows[0]?.ok===true;
 const profile=(await client.query(`/* history-addon:profile */ SELECT singleton,profile,source_manifest FROM kitsnode_member_private.deployment_profile${lock?' FOR SHARE':''}`)).rows;
 const stored=profile.length===1&&profile[0].singleton===true&&profile[0].profile==='standalone_v1'?profile[0].source_manifest:null;
 checks.baseline_manifest=Boolean(stored&&typeof stored==='object'&&!Array.isArray(stored)&&Object.keys(stored).length===6&&manifest.every(x=>stored[x.source]===x.sha256));
 const gates=(await client.query(`/* history-addon:gate */ SELECT singleton,enabled FROM kitsnode_autobid_execution.gate${lock?' FOR SHARE':''}`)).rows;
 checks.execution_disabled=gates.length===1&&gates[0].singleton===true&&gates[0].enabled===false;
 const digest=sha(JSON.stringify(manifest.map(x=>[x.source,x.sha256])));
 checks.runtime_role_restricted=(await client.query(`/* history-addon:roles */ SELECT
  EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname='kitsnode_autobid_runtime' AND r.rolcanlogin AND r.rolinherit AND r.rolconnlimit=6 AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
   AND shobj_description(r.oid,'pg_authid')=$1 AND (SELECT count(*)=1 AND bool_and(parent.rolname='kitsnode_autobid_config_server' AND NOT m.admin_option) FROM pg_auth_members m JOIN pg_roles parent ON parent.oid=m.roleid WHERE m.member=r.oid))
  AND EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname='kitsnode_autobid_config_server' AND r.rolinherit AND NOT(r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication) AND NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid))
  AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['kitsnode_autobid_runtime','kitsnode_autobid_config_server']) role_name WHERE has_database_privilege(role_name,current_database(),'CREATE')
   OR EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN('public','auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') AND has_schema_privilege(role_name,n.oid,'CREATE'))
   OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('auth','kitsnode_member_private','kitsnode_autobid_execution','kitsnode_autobid_admin') AND c.relkind IN('r','p')
    AND (pg_has_role(role_name,c.relowner,'USAGE') OR has_table_privilege(role_name,c.oid,'DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR (NOT(n.nspname='kitsnode_autobid_admin' AND c.relname IN('product_targets','preferences','product_drafts','operations','request_limits','performance_days')) AND has_any_column_privilege(role_name,c.oid,'INSERT'))
     OR (NOT(n.nspname='kitsnode_autobid_admin' AND c.relname IN('product_targets','preferences','product_drafts','request_limits','performance_days')) AND has_any_column_privilege(role_name,c.oid,'UPDATE'))
     OR (NOT(n.nspname='kitsnode_autobid_admin' AND c.relname IN('connections','product_targets','preferences','product_drafts','operations','request_limits','performance_days')) AND NOT(n.nspname='kitsnode_autobid_execution' AND c.relname='gate') AND has_any_column_privilege(role_name,c.oid,'SELECT'))))) AS ok`,[`kitsnode_runtime_v1:${runtimeOperationId}:${digest}`])).rows[0]?.ok===true;
 const presence=(await client.query(`/* history-addon:presence */ SELECT to_regclass('kitsnode_member_private.addon_installations') IS NOT NULL AS marker,
  to_regclass('kitsnode_autobid_admin.performance_days') IS NOT NULL OR to_regprocedure('kitsnode_autobid_admin.valid_performance_payload(jsonb)') IS NOT NULL
  OR to_regprocedure('kitsnode_autobid_admin.detach_performance_history()') IS NOT NULL OR to_regprocedure('kitsnode_autobid_admin.purge_performance_history(integer)') IS NOT NULL AS objects`)).rows[0];
 let installed=false;
 if(presence?.marker){
  const rows=(await client.query(`/* history-addon:receipt */ SELECT source,source_sha256,schema_sha256 FROM kitsnode_member_private.addon_installations WHERE addon='performance_history_v1'${lock?' FOR SHARE':''}`)).rows;
  installed=rows.length===1&&rows[0].source===performanceHistorySource&&rows[0].source_sha256===sourceSha256&&hash(rows[0].schema_sha256)&&await catalogValid(client)&&rows[0].schema_sha256===await catalogFingerprint(client);
  checks.addon_state_valid=installed;
 }else checks.addon_state_valid=presence?.objects===false;
 if(lock)checks.administrator_healthy=(await client.query(health,[trustedAdminActorId])).rows[0]?.ok===true;
 return {checks,installed};
}

// Reuse the exact immutable history receipt check in separately reviewed add-ons.
export {inspect as inspectPerformanceHistoryInstallation};

/** Add-on deployment is opt-in. Preview is read-only, baseline manifest is never
 * rewritten, and a receipt does not enable Auth, a collector or bidding. */
export async function installPerformanceHistory({pool,trustedAdminActorId,runtimeOperationId,apply=false,expectedSourceSha256,loadManifest=readStandaloneSourceManifest,loadSource=readPerformanceHistorySource}={}){
 let client,begun=false,commitAttempted=false,checks=checksEmpty(),sourceSha256=null;
 const result=(phase,code)=>({ok:['preview','applied','verified'].includes(phase),phase,checks,sourceSha256,...(code?{code}:{})});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||!uuid(runtimeOperationId)||typeof apply!=='boolean'||![loadManifest,loadSource].every(x=>typeof x==='function')||apply&&!hash(expectedSourceSha256))return result('failed','invalid_configuration');
 try{
  const [manifest,source]=await Promise.all([loadManifest(),loadSource()]);
  if(!Array.isArray(manifest)||manifest.length!==6||new Set(manifest.map(x=>x?.source)).size!==6||!manifest.every(x=>typeof x?.source==='string'&&hash(x.sha256))||source?.source!==performanceHistorySource||typeof source.sql!=='string'||!source.sql.trim()||Buffer.byteLength(source.sql)>1048576)throw Error('invalid_source');
  sourceSha256=sha(source.sql);if(apply&&sourceSha256!==expectedSourceSha256)return result('blocked','performance_history_review_mismatch');
  client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;await client.query("SET LOCAL lock_timeout='2s'");await client.query("SET LOCAL statement_timeout='15s'");
  let state=await inspect(client,{trustedAdminActorId,runtimeOperationId,manifest,sourceSha256});checks=state.checks;
  await client.query('ROLLBACK');begun=false;
  if(!Object.values(checks).every(Boolean))return result('blocked','performance_history_prerequisites_missing');
  if(state.installed)return result('verified');if(!apply)return result('preview');
  await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');begun=true;await client.query("SET LOCAL lock_timeout='2s'");await client.query("SET LOCAL statement_timeout='15s'");
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-runtime-credentials-v1',0))");
  state=await inspect(client,{trustedAdminActorId,runtimeOperationId,manifest,sourceSha256,lock:true});checks=state.checks;
  if(!Object.values(checks).every(Boolean)){await client.query('ROLLBACK');begun=false;return result('blocked','performance_history_prerequisites_missing');}
  if(state.installed){await client.query('ROLLBACK');begun=false;return result('verified');}
  await client.query(source.sql);
  await client.query(`CREATE TABLE kitsnode_member_private.addon_installations(addon text PRIMARY KEY CHECK(addon='performance_history_v1'),source text NOT NULL,source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),schema_sha256 text NOT NULL CHECK(schema_sha256 ~ '^[a-f0-9]{64}$'),installed_at timestamptz NOT NULL DEFAULT clock_timestamp());
   ALTER TABLE kitsnode_member_private.addon_installations ENABLE ROW LEVEL SECURITY;
   REVOKE ALL ON kitsnode_member_private.addon_installations FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;`);
  if(!await catalogValid(client))throw Error('invalid_addon_catalog');
  const schemaSha256=await catalogFingerprint(client);
  await client.query("INSERT INTO kitsnode_member_private.addon_installations(addon,source,source_sha256,schema_sha256) VALUES('performance_history_v1',$1,$2,$3)",[performanceHistorySource,sourceSha256,schemaSha256]);
  // Locks remain held; check the exact receipt and all prerequisites again.
  state=await inspect(client,{trustedAdminActorId,runtimeOperationId,manifest,sourceSha256,lock:true});checks=state.checks;if(!state.installed||!Object.values(checks).every(Boolean))throw Error('addon_changed');
  commitAttempted=true;await client.query('COMMIT');begun=false;return result('applied');
 }catch{return result(commitAttempted?'install_commit_pending':'failed',commitAttempted?'performance_history_commit_unconfirmed':'performance_history_install_failed');}
 finally{if(begun&&!commitAttempted)try{await client.query('ROLLBACK');begun=false;}catch{}try{client?.release(begun?Error('addon_transaction_unconfirmed'):undefined);}catch{}}
}

export async function runPerformanceHistoryInstall({env=process.env,createPool=options=>new pg.Pool(options),install=installPerformanceHistory}={}){
 if(env.KITS_ADMIN_HISTORY_INSTALL!=='reviewed_addon')return {...failed(),phase:'disabled',code:'performance_history_install_disabled'};
 let pool,result,mutationAttempted=false;
 try{
  const action=env.KITS_ADMIN_HISTORY_ACTION??'preview';if(!['preview','apply'].includes(action)||!uuid(env.KITS_ADMIN_RUNTIME_OPERATION_ID)||action==='apply'&&!hash(env.KITS_ADMIN_HISTORY_SOURCE_SHA256))throw Error('invalid_configuration');
  const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),target=new URL(config.databaseUrl);
  const local=['127.0.0.1','localhost','[::1]'].includes(target.hostname),bound=target.hostname===`db.${config.trustedProjectRef}.supabase.co`||target.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(target.username).endsWith(`.${config.trustedProjectRef}`);
  if(!local&&!bound)throw Error('invalid_project_binding');target.searchParams.delete('options');target.searchParams.delete('application_name');
  pool=createPool({...createAdminDatabasePoolConfig({...config,databaseUrl:target.href},{readOnly:action==='preview'}),max:1,idleTimeoutMillis:1000});mutationAttempted=action==='apply';
  const value=await install({pool,trustedAdminActorId:config.trustedAdminActorId,runtimeOperationId:env.KITS_ADMIN_RUNTIME_OPERATION_ID,apply:action==='apply',expectedSourceSha256:env.KITS_ADMIN_HISTORY_SOURCE_SHA256});
  const phase=['preview','applied','verified','blocked','failed','install_commit_pending'].includes(value?.phase)?value.phase:null,checks=Object.fromEntries(ids.map(id=>[id,value?.checks?.[id]===true]));
  const ok=value?.ok===true&&Object.values(checks).every(Boolean)&&hash(value?.sourceSha256)&&(action==='preview'?['preview','verified'].includes(phase):['applied','verified'].includes(phase));
  const pending=mutationAttempted&&(!phase||['preview','applied','verified'].includes(phase)&&!ok);
  result={ok,phase:pending?'install_commit_pending':ok?phase:phase&&!['preview','applied','verified'].includes(phase)?phase:'failed',checks,sourceSha256:hash(value?.sourceSha256)?value.sourceSha256:null};
  if(!ok)result.code=pending?'performance_history_commit_unconfirmed':['invalid_configuration','performance_history_prerequisites_missing','performance_history_review_mismatch','performance_history_commit_unconfirmed','performance_history_install_failed'].includes(value?.code)?value.code:'performance_history_install_failed';
 }catch{result=mutationAttempted?{...failed(),phase:'install_commit_pending',code:'performance_history_commit_unconfirmed'}:failed();}
 finally{if(pool)try{await pool.end();}catch{if(!result||result.phase==='preview'||result.phase==='verified')result=failed();}}
 return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=await runPerformanceHistoryInstall();console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;
}
