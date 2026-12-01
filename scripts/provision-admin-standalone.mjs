import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {lstat,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const sources=Object.freeze([
 'keyword-api/sql/autobid-standalone-bootstrap.sql',
 'supabase/migrations/20261201124325_autobid_admin_persistent_store.sql',
 'supabase/migrations/20261201125651_autobid_persistent_execution_ledger.sql',
 'supabase/migrations/20261201130302_autobid_member_retention_lifecycle.sql',
 'supabase/migrations/20261201131013_autobid_attempt_reconciliation.sql',
 'supabase/migrations/20261201144336_autobid_configuration_server_role.sql',
]);
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const ids=['new_project_empty','auth_contract','installer_capable','administrator_healthy'];
async function readSources(){
 return Promise.all(sources.map(async source=>{
  const file=path.join(root,source),info=await lstat(file);
  if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>1048576)throw Error('invalid_source');
  return {source,sql:await readFile(file,'utf8')};
 }));
}
/** Shared immutable source manifest for post-installation verification. */
export async function readStandaloneSourceManifest(){
 return (await readSources()).map(({source,sql})=>({source,sha256:createHash('sha256').update(sql).digest('hex')}));
}
async function inspect(client,administrator,{lock=false}={}){
 const empty=(await client.query(`SELECT
  NOT EXISTS(SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname=ANY($1::text[]) OR nspname LIKE 'kits_autobid_%')
  AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='kitsnode_autobid_config_server')
  AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname=ANY($2::text[]))
  AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relkind IN('r','p','v','m','f','S')
    AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e'))
  AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')) AS ok`,
  [['kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution','kitsnode_ads_private'],['kits_customer_withdraw_direct','kits_customer_withdraw_before_autobid_retention','kits_member_deletion_step']])).rows[0]?.ok===true;
 const auth=(await client.query(`SELECT count(*)=9
  AND (SELECT count(*)=3 FROM pg_catalog.pg_roles WHERE rolname IN('anon','authenticated','service_role')) AS ok FROM pg_catalog.pg_attribute a
  JOIN pg_catalog.pg_class c ON c.oid=a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='auth' AND c.relkind IN('r','p') AND a.attnum>0 AND NOT a.attisdropped AND
   ((c.relname='users' AND a.attname=ANY(ARRAY['id','aud','deleted_at','is_anonymous','banned_until','raw_app_meta_data']))
    OR(c.relname='sessions' AND a.attname=ANY(ARRAY['id','user_id','not_after'])))
   AND ((a.attname IN('id','user_id') AND a.atttypid='uuid'::regtype)
    OR(a.attname IN('deleted_at','banned_until','not_after') AND a.atttypid='timestamptz'::regtype)
    OR(a.attname='is_anonymous' AND a.atttypid='boolean'::regtype)
    OR(a.attname='raw_app_meta_data' AND a.atttypid='jsonb'::regtype)
    OR(a.attname='aud' AND a.atttypid IN('text'::regtype,'varchar'::regtype)))`)).rows[0]?.ok===true;
 const capable=(await client.query(`SELECT (r.rolsuper OR r.rolcreaterole)
  AND pg_catalog.has_database_privilege(current_user,current_database(),'CREATE')
  AND pg_catalog.has_schema_privilege(current_user,'public','CREATE')
  AND pg_catalog.has_schema_privilege(current_user,to_regnamespace('auth'),'USAGE')
  AND CASE WHEN to_regclass('auth.users') IS NULL THEN false ELSE
   pg_catalog.has_table_privilege(current_user,to_regclass('auth.users'),'SELECT')
   AND pg_catalog.has_table_privilege(current_user,to_regclass('auth.users'),'UPDATE')
   AND pg_catalog.has_table_privilege(current_user,to_regclass('auth.users'),'DELETE')
   AND pg_catalog.has_table_privilege(current_user,to_regclass('auth.users'),'TRIGGER')
   AND pg_catalog.has_table_privilege(current_user,to_regclass('auth.users'),'REFERENCES') END
  AND CASE WHEN to_regclass('auth.sessions') IS NULL THEN false ELSE
   pg_catalog.has_table_privilege(current_user,to_regclass('auth.sessions'),'SELECT')
   AND pg_catalog.has_table_privilege(current_user,to_regclass('auth.sessions'),'UPDATE')
   AND pg_catalog.has_table_privilege(current_user,to_regclass('auth.sessions'),'DELETE') END AS ok
  FROM pg_catalog.pg_roles r WHERE r.rolname=current_user`)).rows[0]?.ok===true;
 let healthy=false;
 if(auth&&capable){
  healthy=(await client.query(`SELECT id FROM auth.users WHERE id=$1::uuid AND aud='authenticated'
   AND deleted_at IS NULL AND is_anonymous IS NOT TRUE AND (banned_until IS NULL OR banned_until<=clock_timestamp())${lock?' FOR SHARE':''}`,[administrator])).rows.length===1;
 }
 return {new_project_empty:empty,auth_contract:auth,installer_capable:capable,administrator_healthy:healthy};
}

/** Explicit new-project installer. Default is a rolled-back read-only review.
 * No caller path, fixture, login, credentials, API transport or worker accepted.
 * apply=true is only used after an explicit reviewed new-project deployment. */
export async function provisionAdminStandalone({pool,trustedAdminActorId,apply=false,loadSources=readSources}={}){
 let status=Object.fromEntries(ids.map(id=>[id,false])),manifest=[],client,begun=false;
 const report=(phase,code)=>({ok:(phase==='dry_run'||phase==='applied')&&Object.values(status).every(Boolean),phase,checks:ids.map(id=>({id,ok:status[id]})),manifest,...(code?{code}:{})});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||typeof apply!=='boolean'||typeof loadSources!=='function')return report('failed','invalid_configuration');
 try{
  const loaded=await loadSources();
  if(!Array.isArray(loaded)||loaded.length!==sources.length||!loaded.every((item,index)=>item?.source===sources[index]&&typeof item.sql==='string'&&item.sql.trim()&&Buffer.byteLength(item.sql)<=1048576))throw Error('invalid_source');
  manifest=loaded.map(({source,sql})=>({source,sha256:createHash('sha256').update(sql).digest('hex')}));
  client=await pool.connect();
  // READ COMMITTED takes the prerequisite snapshot after any advisory wait.
  // A repeatable snapshot taken while waiting could miss a completed installer.
  await client.query(apply?'BEGIN ISOLATION LEVEL READ COMMITTED':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
  await client.query("SET LOCAL lock_timeout='2s'");await client.query("SET LOCAL statement_timeout='15s'");
  if(apply)await client.query("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-standalone-provision-v1',0))");
  status=await inspect(client,trustedAdminActorId,{lock:apply});
  if(!Object.values(status).every(Boolean)){await client.query('ROLLBACK');begun=false;return report('blocked','standalone_prerequisites_missing');}
  if(!apply){await client.query('ROLLBACK');begun=false;return report('dry_run');}
  // All DDL, protected subject, manifest and OFF assertions share one commit.
  // A collision/permission error rolls back even CREATE ROLE and its policies.
  for(const item of loaded)await client.query(item.sql);
  await client.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1::uuid)',[trustedAdminActorId]);
  const sourceManifest=Object.fromEntries(manifest.map(item=>[item.source,item.sha256]));
  const stored=await client.query("UPDATE kitsnode_member_private.deployment_profile SET source_manifest=$1::jsonb WHERE singleton AND profile='standalone_v1' RETURNING singleton",[JSON.stringify(sourceManifest)]);
  if(stored.rows.length!==1)throw Error('invalid_profile');
  const off=(await client.query(`SELECT
   (SELECT count(*)=1 AND bool_and(singleton AND NOT ready) FROM kitsnode_member_private.protected_admin_registry_state)
   AND (SELECT count(*)=1 AND bool_and(singleton AND NOT enabled) FROM kitsnode_autobid_execution.gate) AS ok`)).rows[0]?.ok===true;
  if(!off)throw Error('activation_forbidden');
  await client.query('COMMIT');begun=false;return report('applied');
 }catch{return report('failed','standalone_provision_failed');}
 finally{if(begun)try{await client.query('ROLLBACK');}catch{}try{client?.release();}catch{}}
}

export async function runAdminStandaloneProvision({env=process.env,createPool=options=>new pg.Pool(options)}={}){
 if(env.KITS_ADMIN_STANDALONE_ENABLED!=='new_project')return {ok:false,phase:'disabled',checks:[],manifest:[],code:'standalone_provision_disabled'};
 let pool,result;
 try{
  const applyValue=env.KITS_ADMIN_STANDALONE_APPLY;
  if(applyValue!==undefined&&applyValue!==''&&applyValue!=='reviewed_new_project')throw Error('invalid_apply');
  const apply=applyValue==='reviewed_new_project';
  const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'});
  const target=new URL(config.databaseUrl),local=['127.0.0.1','localhost','[::1]'].includes(target.hostname);
  // Installation is deliberately narrower than the generic server connector:
  // require an ordinary hosted Supabase endpoint tied to the configured ref.
  const projectBound=target.hostname===`db.${config.trustedProjectRef}.supabase.co`
   ||target.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(target.username).endsWith(`.${config.trustedProjectRef}`);
  if(!local&&!projectBound)throw Error('project_binding_required');
  pool=createPool({...createAdminDatabasePoolConfig(config,{readOnly:!apply}),max:1,idleTimeoutMillis:1000});
  result=await provisionAdminStandalone({pool,trustedAdminActorId:config.trustedAdminActorId,apply});
 }catch{result={ok:false,phase:'failed',checks:[],manifest:[],code:'standalone_provision_failed'};}
 finally{if(pool)try{await pool.end();}catch{result={ok:false,phase:'failed',checks:[],manifest:[],code:'standalone_provision_failed'};}}
 return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=await runAdminStandaloneProvision();console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;
}
