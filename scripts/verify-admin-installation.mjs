import path from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {readStandaloneSourceManifest} from './provision-admin-standalone.mjs';

const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const ids=['database_read_only','profile_manifest','designated_administrator','administrator_disabled','execution_disabled','configuration_role_restricted','execution_unused'];
const emptyChecks=()=>Object.fromEntries(ids.map(id=>[id,false]));
const failed=(code='installation_verification_failed')=>({ok:false,phase:'failed',checks:emptyChecks(),code});

/** Post-installation evidence only. No login, Auth-session access, advertising
 * request, migration, role grant, administrator activation or scheduler. */
export async function verifyAdminInstallation({pool,trustedAdminActorId,loadManifest=readStandaloneSourceManifest}={}){
 const checks=emptyChecks();let client,begun=false,result;
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||typeof loadManifest!=='function')return failed('invalid_configuration');
 try{
  const manifest=await loadManifest();
  if(!Array.isArray(manifest)||manifest.length!==6||new Set(manifest.map(x=>x?.source)).size!==6
   ||!manifest.every(x=>typeof x?.source==='string'&&x.source.length>0&&typeof x.sha256==='string'&&/^[a-f0-9]{64}$/.test(x.sha256)))throw Error('invalid_manifest');
  client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
  await client.query("SET LOCAL lock_timeout='2s'");await client.query("SET LOCAL statement_timeout='5s'");
  checks.database_read_only=(await client.query("SELECT current_setting('transaction_read_only')='on' AS ok")).rows[0]?.ok===true;
  const profile=(await client.query('SELECT singleton,profile,source_manifest FROM kitsnode_member_private.deployment_profile')).rows;
  const stored=profile.length===1&&profile[0].singleton===true&&profile[0].profile==='standalone_v1'?profile[0].source_manifest:null;
  checks.profile_manifest=Boolean(stored&&typeof stored==='object'&&!Array.isArray(stored)&&Object.keys(stored).length===6&&manifest.every(item=>Object.hasOwn(stored,item.source)&&stored[item.source]===item.sha256));
  const registry=(await client.query(`SELECT
   (SELECT count(*)=1 AND bool_and(subject_id=$1::uuid) FROM kitsnode_member_private.protected_admin_subjects) AS registered,
   (SELECT count(*)=1 AND bool_and(singleton AND NOT ready AND version>=0) FROM kitsnode_member_private.protected_admin_registry_state) AS disabled`,[trustedAdminActorId])).rows[0];
  checks.designated_administrator=registry?.registered===true;checks.administrator_disabled=registry?.disabled===true;
  checks.execution_disabled=(await client.query('SELECT count(*)=1 AND bool_and(singleton AND NOT enabled) AS ok FROM kitsnode_autobid_execution.gate')).rows[0]?.ok===true;
  checks.configuration_role_restricted=(await client.query(`SELECT NOT r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolbypassrls
   AND NOT r.rolcreatedb AND NOT r.rolcreaterole AND NOT r.rolreplication
   AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid) AS ok
   FROM pg_catalog.pg_roles r WHERE r.rolname='kitsnode_autobid_config_server'`)).rows[0]?.ok===true;
  checks.execution_unused=(await client.query(`SELECT NOT EXISTS(SELECT 1 FROM kitsnode_autobid_execution.rules WHERE running)
   AND NOT EXISTS(SELECT 1 FROM kitsnode_autobid_execution.attempts) AS ok`)).rows[0]?.ok===true;
  await client.query('ROLLBACK');begun=false;
  const ok=Object.values(checks).every(Boolean);result={ok,phase:ok?'verified':'blocked',checks,...(!ok?{code:'installation_verification_not_ready'}:{})};
 }catch{result={ok:false,phase:'failed',checks,code:'installation_verification_failed'};}
 finally{
  if(begun)try{await client.query('ROLLBACK');}catch{}
  try{client?.release();}catch{result={ok:false,phase:'failed',checks,code:'installation_verification_failed'};}
 }
 return result;
}

export async function runAdminInstallationVerification({env=process.env,createPool=options=>new pg.Pool(options),verify=verifyAdminInstallation}={}){
 if(env.KITS_ADMIN_INSTALLATION_VERIFY!=='read_only')return {ok:false,phase:'disabled',checks:emptyChecks(),code:'installation_verification_disabled'};
 let pool,result;
 try{
  const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),target=new URL(config.databaseUrl);
  const local=['127.0.0.1','localhost','[::1]'].includes(target.hostname);
  const bound=target.hostname===`db.${config.trustedProjectRef}.supabase.co`||target.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(target.username).endsWith(`.${config.trustedProjectRef}`);
  if(!local&&!bound)throw Error('invalid_target');
  pool=createPool({...createAdminDatabasePoolConfig(config,{readOnly:true}),max:1,idleTimeoutMillis:1000});
  const value=await verify({pool,trustedAdminActorId:config.trustedAdminActorId});
  const checks=Object.fromEntries(ids.map(id=>[id,value?.checks?.[id]===true]));
  const ok=value?.ok===true&&value?.phase==='verified'&&Object.values(checks).every(Boolean);
  const phase=ok?'verified':value?.phase==='blocked'?'blocked':'failed';
  result={ok,phase,checks,...(!ok?{code:phase==='blocked'?'installation_verification_not_ready':'installation_verification_failed'}:{})};
 }catch{result=failed();}
 finally{if(pool)try{await pool.end();}catch{result=failed();}}
 return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=await runAdminInstallationVerification();console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;
}
