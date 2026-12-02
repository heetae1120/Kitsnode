import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {readStandaloneSourceManifest} from './provision-admin-standalone.mjs';
import {readPerformanceHistorySource,inspectPerformanceHistoryInstallation} from './install-performance-history.mjs';

const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const version=value=>typeof value==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(value)&&BigInt(value)<9223372036854775807n;
const ids=['installed_manifest','designated_administrator','administrator_healthy','runtime_role_verified','execution_disabled','registry_disabled'];
const empty=()=>Object.fromEntries(ids.map(id=>[id,false]));
const safeFailure=()=>({ok:false,phase:'failed',checks:empty(),registryVersion:null,manifestDigest:null,code:'registry_activation_failed'});

async function runtimeRoleValid(client,operationId,digest,{manifest,trustedAdminActorId,lock=false}){
 // History is the only add-on granting direct runtime table access. Permit its
 // SELECT/INSERT/UPDATE only after its immutable source and full installation
 // receipt (including ACLs, policies and triggers) have been verified. A table
 // name alone, partial deployment or extra grant is never sufficient.
 const presence=(await client.query("/* registry:history-presence */ SELECT to_regclass('kitsnode_autobid_admin.performance_days') IS NOT NULL OR to_regclass('kitsnode_member_private.addon_installations') IS NOT NULL AS present")).rows[0];
 if(typeof presence?.present!=='boolean')return false;
 let historyVerified=false;
 if(presence.present){
  const source=await readPerformanceHistorySource();
  const history=await inspectPerformanceHistoryInstallation(client,{trustedAdminActorId,runtimeOperationId:operationId,manifest,sourceSha256:createHash('sha256').update(source.sql).digest('hex'),lock});
  if(!history.installed||!Object.values(history.checks).every(Boolean))return false;
  historyVerified=true;
 }
 const marker=`kitsnode_runtime_v1:${operationId}:${digest}`;
 return (await client.query(`SELECT
  EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname='kitsnode_autobid_runtime' AND r.rolcanlogin AND r.rolinherit AND r.rolconnlimit=6
   AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
   AND pg_catalog.shobj_description(r.oid,'pg_authid')=$1
   AND (SELECT count(*)=1 AND bool_and(parent.rolname='kitsnode_autobid_config_server' AND NOT m.admin_option)
    FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles parent ON parent.oid=m.roleid WHERE m.member=r.oid))
  AND EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname='kitsnode_autobid_config_server' AND NOT r.rolcanlogin AND r.rolinherit
   AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
   AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid))
  AND NOT EXISTS(SELECT 1 FROM (SELECT rolname AS role_name FROM pg_catalog.pg_roles WHERE rolname IN('kitsnode_autobid_runtime','kitsnode_autobid_config_server')) candidates
   WHERE pg_catalog.has_database_privilege(role_name,current_database(),'CREATE')
   OR EXISTS(SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname IN('public','auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') AND pg_catalog.has_schema_privilege(role_name,n.oid,'CREATE'))
   OR EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN('auth','kitsnode_member_private','kitsnode_autobid_execution','kitsnode_autobid_admin') AND c.relkind IN('r','p')
     AND (pg_catalog.pg_has_role(role_name,c.relowner,'USAGE') OR pg_catalog.has_table_privilege(role_name,c.oid,'DELETE')
      OR pg_catalog.has_table_privilege(role_name,c.oid,'TRUNCATE') OR pg_catalog.has_table_privilege(role_name,c.oid,'REFERENCES') OR pg_catalog.has_table_privilege(role_name,c.oid,'TRIGGER')
      OR ((n.nspname<>'kitsnode_autobid_admin' OR c.relname NOT IN('product_targets','preferences','product_drafts','operations','request_limits')) AND NOT($2 AND n.nspname='kitsnode_autobid_admin' AND c.relname='performance_days') AND pg_catalog.has_any_column_privilege(role_name,c.oid,'INSERT'))
      OR ((n.nspname<>'kitsnode_autobid_admin' OR c.relname NOT IN('product_targets','preferences','product_drafts','request_limits')) AND NOT($2 AND n.nspname='kitsnode_autobid_admin' AND c.relname='performance_days') AND pg_catalog.has_any_column_privilege(role_name,c.oid,'UPDATE'))
      OR ((n.nspname<>'kitsnode_autobid_admin' OR c.relname NOT IN('connections','product_targets','preferences','product_drafts','operations','request_limits'))
       AND (n.nspname<>'kitsnode_autobid_execution' OR c.relname<>'gate') AND NOT($2 AND n.nspname='kitsnode_autobid_admin' AND c.relname='performance_days') AND pg_catalog.has_any_column_privilege(role_name,c.oid,'SELECT'))))
   OR EXISTS(SELECT 1 FROM unnest(ARRAY['kitsnode_autobid_admin.retain_connection(uuid,text)','kitsnode_autobid_admin.prepare_member_retention(uuid)','kitsnode_autobid_admin.purge_expired_retention()','public.kits_customer_withdraw_direct(uuid,uuid[])','public.kits_customer_withdraw_before_autobid_retention(uuid,uuid[])']) signature
    WHERE coalesce(pg_catalog.has_function_privilege(role_name,to_regprocedure(signature),'EXECUTE'),false))) AS ok`,[marker,historyVerified])).rows[0]?.ok===true;
}

/** Reviewed administrator activation only. Preview is always read-only. The
 * caller supplies the active local vault operation; no password/Auth session,
 * membership edit, metadata mutation, ad request or execution activation. */
export async function manageAdminRegistry({pool,trustedAdminActorId,runtimeOperationId,activate=false,expectedRegistryVersion,approvedManifestDigest,loadManifest=readStandaloneSourceManifest}={}){
 const checks=empty();let registryVersion=null,manifestDigest=null,client,begun=false,commitAttempted=false;
 const result=(phase,code)=>({ok:phase==='preview'||phase==='activated',phase,checks,registryVersion,manifestDigest,...(code?{code}:{})});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||!uuid(runtimeOperationId)||typeof activate!=='boolean'||typeof loadManifest!=='function'
  ||activate&&(!version(expectedRegistryVersion)||!hash(approvedManifestDigest)))return result('failed','invalid_configuration');
 try{
  const manifest=await loadManifest();
  if(!Array.isArray(manifest)||manifest.length!==6||new Set(manifest.map(x=>x?.source)).size!==6||!manifest.every(x=>typeof x?.source==='string'&&x.source&&hash(x.sha256)))throw Error('invalid_manifest');
  manifestDigest=createHash('sha256').update(JSON.stringify(manifest.map(x=>[x.source,x.sha256]))).digest('hex');
  client=await pool.connect();await client.query(activate?'BEGIN ISOLATION LEVEL READ COMMITTED':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
  await client.query("SET LOCAL lock_timeout='2s'");await client.query("SET LOCAL statement_timeout='15s'");
  if(activate)await client.query("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-runtime-credentials-v1',0))");
  const registry=(await client.query(`SELECT singleton,ready,version FROM kitsnode_member_private.protected_admin_registry_state${activate?' FOR UPDATE':''}`)).rows;
  if(registry.length===1&&registry[0].singleton===true&&version(String(registry[0].version))){registryVersion=String(registry[0].version);checks.registry_disabled=registry[0].ready===false;}
  if(activate)await client.query('LOCK TABLE kitsnode_member_private.protected_admin_subjects IN SHARE MODE');
  const subjects=(await client.query(`SELECT subject_id FROM kitsnode_member_private.protected_admin_subjects ORDER BY subject_id${activate?' FOR SHARE':''}`)).rows;
  checks.designated_administrator=subjects.length===1&&subjects[0].subject_id?.toLowerCase()===trustedAdminActorId.toLowerCase();
  const healthQuery=`SELECT aud='authenticated' AND deleted_at IS NULL AND is_anonymous IS NOT TRUE AND (banned_until IS NULL OR banned_until<=clock_timestamp()) AS healthy FROM auth.users WHERE id=$1::uuid`;
  checks.administrator_healthy=(await client.query(healthQuery+(activate?' FOR SHARE':''),[trustedAdminActorId])).rows[0]?.healthy===true;
  const profile=(await client.query(`SELECT singleton,profile,source_manifest FROM kitsnode_member_private.deployment_profile${activate?' FOR SHARE':''}`)).rows;
  const stored=profile.length===1&&profile[0].singleton===true&&profile[0].profile==='standalone_v1'?profile[0].source_manifest:null;
  checks.installed_manifest=Boolean(stored&&typeof stored==='object'&&!Array.isArray(stored)&&Object.keys(stored).length===6&&manifest.every(x=>stored[x.source]===x.sha256));
  const gate=(await client.query(`SELECT singleton,enabled FROM kitsnode_autobid_execution.gate${activate?' FOR SHARE':''}`)).rows;
  checks.execution_disabled=gate.length===1&&gate[0].singleton===true&&gate[0].enabled===false;
  checks.runtime_role_verified=await runtimeRoleValid(client,runtimeOperationId,manifestDigest,{manifest,trustedAdminActorId,lock:activate});
  // Re-read after all potential lock waits. Auth and registry locks remain held
  // until the commit; concurrent bans/deletion cannot be ignored.
  if(activate)checks.administrator_healthy=(await client.query(healthQuery,[trustedAdminActorId])).rows[0]?.healthy===true;
  const approved=!activate||registryVersion===expectedRegistryVersion&&manifestDigest===approvedManifestDigest;
  if(!Object.values(checks).every(Boolean)||!approved){await client.query('ROLLBACK');begun=false;return result('blocked',approved?'registry_prerequisites_missing':'registry_review_mismatch');}
  if(!activate){await client.query('ROLLBACK');begun=false;return result('preview');}
  const updated=await client.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton AND NOT ready AND version=$1::bigint RETURNING version',[expectedRegistryVersion]);
  if(updated.rows.length!==1)throw Error('registry_changed');
  registryVersion=String(updated.rows[0].version);
  commitAttempted=true;await client.query('COMMIT');begun=false;return result('activated');
 }catch{return result(commitAttempted?'activation_commit_pending':'failed',commitAttempted?'registry_commit_unconfirmed':'registry_activation_failed');}
 finally{
  if(begun&&!commitAttempted)try{await client.query('ROLLBACK');begun=false;}catch{}
  try{client?.release(begun?Error('registry_transaction_unconfirmed'):undefined);}catch{}
 }
}

export async function runAdminRegistryManagement({env=process.env,createPool=options=>new pg.Pool(options),manage=manageAdminRegistry}={}){
 if(env.KITS_ADMIN_REGISTRY_ENABLED!=='reviewed_registry')return {...safeFailure(),phase:'disabled',code:'registry_management_disabled'};
 let pool,result,mutationAttempted=false;
 try{
  const action=env.KITS_ADMIN_REGISTRY_ACTION??'preview';if(!['preview','activate'].includes(action))throw Error('invalid_action');
  const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),endpoint=new URL(config.databaseUrl);
  const local=['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname),bound=endpoint.hostname===`db.${config.trustedProjectRef}.supabase.co`||endpoint.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(endpoint.username).endsWith(`.${config.trustedProjectRef}`);
  if(!local&&!bound||!uuid(env.KITS_ADMIN_RUNTIME_OPERATION_ID)||action==='activate'&&(!version(env.KITS_ADMIN_REGISTRY_EXPECTED_VERSION)||!hash(env.KITS_ADMIN_REGISTRY_MANIFEST_DIGEST)))throw Error('invalid_configuration');
  endpoint.searchParams.delete('options');endpoint.searchParams.delete('application_name');
  pool=createPool({...createAdminDatabasePoolConfig({...config,databaseUrl:endpoint.href},{readOnly:action==='preview'}),max:1,idleTimeoutMillis:1000});
  mutationAttempted=action==='activate';
  const value=await manage({pool,trustedAdminActorId:config.trustedAdminActorId,runtimeOperationId:env.KITS_ADMIN_RUNTIME_OPERATION_ID,activate:action==='activate',expectedRegistryVersion:env.KITS_ADMIN_REGISTRY_EXPECTED_VERSION,approvedManifestDigest:env.KITS_ADMIN_REGISTRY_MANIFEST_DIGEST});
  const checks=Object.fromEntries(ids.map(id=>[id,value?.checks?.[id]===true]));
  const allowed=['preview','activated','blocked','failed','activation_commit_pending'];const phase=allowed.includes(value?.phase)?value.phase:'failed';
  const ok=value?.ok===true&&(action==='preview'&&phase==='preview'||action==='activate'&&phase==='activated')&&Object.values(checks).every(Boolean);
  const unknownMutation=mutationAttempted&&(!allowed.includes(value?.phase)||['preview','activated'].includes(phase)&&!ok);
  result={ok,phase:unknownMutation?'activation_commit_pending':ok?phase:phase==='preview'||phase==='activated'?'failed':phase,checks,registryVersion:version(value?.registryVersion)?value.registryVersion:null,manifestDigest:hash(value?.manifestDigest)?value.manifestDigest:null};
  if(!ok){const codes=['invalid_configuration','registry_prerequisites_missing','registry_review_mismatch','registry_commit_unconfirmed','registry_activation_failed'];result.code=unknownMutation?'registry_commit_unconfirmed':codes.includes(value?.code)?value.code:'registry_activation_failed';}
 }catch{result=mutationAttempted?{...safeFailure(),phase:'activation_commit_pending',code:'registry_commit_unconfirmed'}:safeFailure();}
 finally{if(pool)try{await pool.end();}catch{if(!result||result.phase==='preview')result=safeFailure();}}
 return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=await runAdminRegistryManagement();console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;
}
