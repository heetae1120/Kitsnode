import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {lstat,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {inspectAdminReadiness} from '../keyword-api/src/autobid-admin-readiness.mjs';
import {readManagedConnectionSource,inspectManagedConnectionInstallation} from './install-managed-connection.mjs';
import {readStandaloneSourceManifest} from './provision-admin-standalone.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),sha=x=>createHash('sha256').update(x).digest('hex');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x),hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const signature='kitsnode_autobid_admin.authorize_managed_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid)';
export const connectionAuthorizationSource='supabase/migrations/20261202163832_autobid_connection_authorization.sql';
export const connectionAuthorizationCheckIds=Object.freeze(['baseline_manifest','baseline_catalog','designated_administrator','owner_authority','runtime_role_restricted','execution_disabled','managed_connection_installed','addon_state_valid']);
const empty=()=>Object.fromEntries(connectionAuthorizationCheckIds.map(x=>[x,false]));
export async function readConnectionAuthorizationSource(){const file=path.join(root,connectionAuthorizationSource),s=await lstat(file);if(!s.isFile()||s.isSymbolicLink()||s.size<1||s.size>1048576)throw Error('invalid_source');return {source:connectionAuthorizationSource,sql:await readFile(file,'utf8')};}
async function fingerprint(db){
 const material=(await db.query(`SELECT jsonb_build_object(
 'function',(SELECT jsonb_build_object('definition',pg_get_functiondef(p.oid),'owner',p.proowner,'acl',p.proacl::text) FROM pg_proc p WHERE p.oid=to_regprocedure($1)),
 'receipt',(SELECT jsonb_build_object('owner',c.relowner,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'acl',c.relacl::text,
 'fields',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'required',a.attnotnull,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
 'constraints',(SELECT jsonb_agg(pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint WHERE conrelid=c.oid),
 'indexes',(SELECT jsonb_agg(pg_get_indexdef(indexrelid) ORDER BY indexrelid::regclass::text) FROM pg_index WHERE indrelid=c.oid),
 'policies',(SELECT jsonb_agg(jsonb_build_object('name',polname,'cmd',polcmd,'roles',polroles::text,'using',pg_get_expr(polqual,polrelid),'check',pg_get_expr(polwithcheck,polrelid)) ORDER BY polname) FROM pg_policy WHERE polrelid=c.oid)) FROM pg_class c WHERE c.oid=to_regclass('kitsnode_member_private.connection_authorization_installation'))) AS material`,[signature])).rows[0]?.material;
 if(!material?.function||!material.receipt)throw Error('invalid_catalog');return sha(JSON.stringify(material));
}
export async function inspectConnectionAuthorizationInstallation(db,{sourceSha256,sql,lock=false}={}){
 const presence=(await db.query("SELECT to_regclass('kitsnode_member_private.connection_authorization_installation') IS NOT NULL AS receipt, EXISTS(SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='kitsnode_autobid_admin' AND p.proname='authorize_managed_connection') AS helper")).rows[0];
 if(!presence?.receipt&&!presence?.helper)return {valid:true,installed:false};
 if(!presence.receipt||!presence.helper)return {valid:false,installed:false};
 const rows=(await db.query('SELECT singleton,source_sha256,schema_sha256 FROM kitsnode_member_private.connection_authorization_installation'+(lock?' FOR UPDATE':''))).rows;
 if(rows.length!==1||rows[0].singleton!==true||rows[0].source_sha256!==sourceSha256||!hash(rows[0].schema_sha256))return {valid:false,installed:false};
 const expectedBody=sql.match(/AS \$\$([\s\S]*?)\$\$;/)?.[1]?.replaceAll('\r\n','\n').trim();
 const f=(await db.query(`SELECT p.prosrc,p.prosecdef,p.proconfig,pg_has_role(current_user,p.proowner,'USAGE') AS owned,
 (SELECT count(*)=1 FROM pg_proc q JOIN pg_namespace n ON n.oid=q.pronamespace WHERE n.nspname='kitsnode_autobid_admin' AND q.proname='authorize_managed_connection') AS single,
 NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND a.grantee<>(SELECT oid FROM pg_roles WHERE rolname='kitsnode_autobid_config_server')) AS acl,
 has_function_privilege('kitsnode_autobid_config_server',p.oid,'EXECUTE') AS callable FROM pg_proc p WHERE p.oid=to_regprocedure($1)`,[signature])).rows[0];
 const privateReceipt=(await db.query(`SELECT c.relrowsecurity AND NOT c.relforcerowsecurity AND pg_has_role(current_user,c.relowner,'USAGE')
 AND NOT EXISTS(SELECT FROM pg_policy WHERE polrelid=c.oid)
 AND NOT EXISTS(SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner)
 AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role','kitsnode_autobid_config_server','kitsnode_autobid_runtime']) r WHERE has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(r,c.oid,'SELECT,INSERT,UPDATE')) AS ok
 FROM pg_class c WHERE c.oid=to_regclass('kitsnode_member_private.connection_authorization_installation')`)).rows[0]?.ok===true;
 const valid=Boolean(expectedBody&&f?.prosrc?.replaceAll('\r\n','\n').trim()===expectedBody&&f.prosecdef&&f.owned&&f.single&&f.acl&&f.callable&&JSON.stringify(f.proconfig)===JSON.stringify(['search_path=pg_catalog','lock_timeout=2s','statement_timeout=10s'])&&privateReceipt&&rows[0].schema_sha256===await fingerprint(db));return {valid,installed:valid};
}
async function baseline(db,trustedAdminActorId){
 // Supabase's owner can inspect catalogs without having SET permission on the
 // runtime group (PG16+ membership and SET options are independent). Evaluate
 // the existing metadata privilege predicates for the fixed narrow role.
 // No caller-controlled SQL/role, SET ROLE or additional grant is involved.
 // Preserve the owner's transaction, snapshot and registry/gate locks.
 return inspectAdminReadiness({pool:{connect:async()=>({query:(sql,args)=>/^(BEGIN|ROLLBACK)/.test(sql)?Promise.resolve({rows:[]}):db.query(sql.replace(/\bcurrent_user\b/g,"'kitsnode_autobid_config_server'"),args),release(){}})},trustedAdminActorId});
}
export async function installConnectionAuthorization({pool,trustedAdminActorId,runtimeOperationId,apply=false,expectedSourceSha256,loadSource=readConnectionAuthorizationSource}={}){
 const checks=empty();let db,begun=false,committing=false,sourceSha256=null;
 const result=(phase,code)=>({ok:['preview','applied','verified'].includes(phase),phase,checks,sourceSha256,...(code?{code}:{})});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||!uuid(runtimeOperationId)||typeof apply!=='boolean'||typeof loadSource!=='function'||apply&&!hash(expectedSourceSha256))return result('failed','invalid_configuration');
 try{
  const [source,manifest]=await Promise.all([loadSource(),readStandaloneSourceManifest()]);
  if(source?.source!==connectionAuthorizationSource||typeof source.sql!=='string'||!source.sql.trim()||Buffer.byteLength(source.sql)>1048576||manifest.length!==6)throw Error('invalid_source');sourceSha256=sha(source.sql);
  if(apply&&sourceSha256!==expectedSourceSha256)return result('blocked','connection_authorization_review_mismatch');
  db=await pool.connect();
  const check=async(lock=false)=>{
   checks.owner_authority=(await db.query("SELECT pg_has_role(current_user,relowner,'USAGE') AND has_schema_privilege(current_user,'kitsnode_autobid_admin','CREATE') AND has_schema_privilege(current_user,'kitsnode_member_private','CREATE') AS ok FROM pg_class WHERE oid='kitsnode_autobid_admin.connections'::regclass")).rows[0]?.ok===true;
   if(!checks.owner_authority)return {valid:false,installed:false};
   if(lock){await db.query('SELECT singleton FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton FOR SHARE');await db.query('LOCK TABLE kitsnode_member_private.protected_admin_subjects IN SHARE MODE');await db.query('SELECT singleton FROM kitsnode_autobid_execution.gate WHERE singleton FOR SHARE');}
   const profile=(await db.query('SELECT singleton,profile,source_manifest FROM kitsnode_member_private.deployment_profile'+(lock?' FOR SHARE':''))).rows,stored=profile.length===1&&profile[0].singleton===true&&profile[0].profile==='standalone_v1'?profile[0].source_manifest:null;
   checks.baseline_manifest=Boolean(stored&&Object.keys(stored).length===6&&manifest.every(x=>stored[x.source]===x.sha256));
   const subjects=(await db.query('SELECT subject_id FROM kitsnode_member_private.protected_admin_subjects'+(lock?' FOR SHARE':''))).rows;checks.designated_administrator=subjects.length===1&&subjects[0].subject_id===trustedAdminActorId;
   const ready=await baseline(db,trustedAdminActorId);checks.baseline_catalog=ready.checks.length===6&&ready.checks.every(x=>x.ok===true||lock&&x.id==='database_read_only');checks.execution_disabled=ready.checks.find(x=>x.id==='execution_disabled')?.ok===true;
   const marker='kitsnode_runtime_v1:'+runtimeOperationId+':'+sha(JSON.stringify(manifest.map(x=>[x.source,x.sha256])));
   checks.runtime_role_restricted=(await db.query(`SELECT
    EXISTS(SELECT FROM pg_roles r WHERE r.rolname='kitsnode_autobid_runtime' AND r.rolcanlogin AND r.rolinherit AND r.rolconnlimit=6 AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication) AND shobj_description(r.oid,'pg_authid')=$1
     AND (SELECT count(*)=1 AND bool_and(parent.rolname='kitsnode_autobid_config_server' AND NOT m.admin_option) FROM pg_auth_members m JOIN pg_roles parent ON parent.oid=m.roleid WHERE m.member=r.oid))
    AND EXISTS(SELECT FROM pg_roles r WHERE r.rolname='kitsnode_autobid_config_server' AND r.rolinherit AND NOT(r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication) AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid))
    AND NOT EXISTS(SELECT FROM unnest(ARRAY['kitsnode_autobid_runtime','kitsnode_autobid_config_server']) r WHERE has_table_privilege(r,'kitsnode_autobid_admin.connections','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') OR has_any_column_privilege(r,'kitsnode_autobid_admin.connections','INSERT,UPDATE') OR has_database_privilege(r,current_database(),'CREATE') OR EXISTS(SELECT FROM pg_namespace n WHERE n.nspname IN('public','auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') AND has_schema_privilege(r,n.oid,'CREATE'))) AS ok`,[marker])).rows[0]?.ok===true;
   const original=await readManagedConnectionSource();checks.managed_connection_installed=(await inspectManagedConnectionInstallation(db,{sourceSha256:sha(original.sql),sql:original.sql,lock})).installed===true;
   const current=await inspectConnectionAuthorizationInstallation(db,{sourceSha256,sql:source.sql,lock});checks.addon_state_valid=current.valid;return current;
  };
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s'");let current=await check();await db.query('ROLLBACK');begun=false;
  if(!Object.values(checks).every(Boolean))return result('blocked','connection_authorization_prerequisites_missing');if(current.installed)return result('verified');if(!apply)return result('preview');
  await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s'");await db.query("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-runtime-credentials-v1',0))");current=await check(true);
  if(!Object.values(checks).every(Boolean))return result('blocked','connection_authorization_prerequisites_missing');if(current.installed)return result('verified');
  await db.query(source.sql);
  await db.query("CREATE TABLE kitsnode_member_private.connection_authorization_installation(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),schema_sha256 text NOT NULL CHECK(schema_sha256 ~ '^[a-f0-9]{64}$'),installed_at timestamptz NOT NULL DEFAULT clock_timestamp()); ALTER TABLE kitsnode_member_private.connection_authorization_installation ENABLE ROW LEVEL SECURITY; REVOKE ALL ON kitsnode_member_private.connection_authorization_installation FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server,kitsnode_autobid_runtime;");
  await db.query('INSERT INTO kitsnode_member_private.connection_authorization_installation(singleton,source_sha256,schema_sha256) VALUES(true,$1,$2)',[sourceSha256,await fingerprint(db)]);
  current=await check(true);if(!current.installed||!Object.values(checks).every(Boolean))throw Error('verification_failed');
  committing=true;await db.query('COMMIT');begun=false;return result('applied');
 }catch{return result(committing?'connection_authorization_commit_pending':'failed',committing?'connection_authorization_commit_unconfirmed':'connection_authorization_install_failed');}
 finally{if(begun&&!committing)try{await db?.query('ROLLBACK');begun=false;}catch{}try{db?.release(begun?Error('connection_authorization_install_unconfirmed'):undefined);}catch{}}
}
export async function runConnectionAuthorizationInstall({env=process.env,createPool=options=>new pg.Pool(options),install=installConnectionAuthorization}={}){
 const failed=()=>({ok:false,phase:'failed',checks:empty(),sourceSha256:null,code:'connection_authorization_install_failed'});let pool;
 if(env.KITS_ADMIN_CONNECTION_AUTHORIZATION_INSTALL!=='reviewed_addon')return {...failed(),phase:'disabled'};
 try{
  const action=env.KITS_ADMIN_CONNECTION_AUTHORIZATION_ACTION??'preview';if(!['preview','apply'].includes(action)||!uuid(env.KITS_ADMIN_RUNTIME_OPERATION_ID)||action==='apply'&&!hash(env.KITS_ADMIN_CONNECTION_AUTHORIZATION_SOURCE_SHA256))throw Error('invalid_configuration');
  const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),url=new URL(config.databaseUrl);
  if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&url.hostname!=='db.'+config.trustedProjectRef+'.supabase.co'&&!(url.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(url.username).endsWith('.'+config.trustedProjectRef)))throw Error('invalid_target');
  url.searchParams.delete('options');url.searchParams.delete('application_name');pool=createPool({...createAdminDatabasePoolConfig({...config,databaseUrl:url.href},{readOnly:action!=='apply'}),max:1,idleTimeoutMillis:1000});
  const value=await install({pool,trustedAdminActorId:config.trustedAdminActorId,runtimeOperationId:env.KITS_ADMIN_RUNTIME_OPERATION_ID,apply:action==='apply',expectedSourceSha256:env.KITS_ADMIN_CONNECTION_AUTHORIZATION_SOURCE_SHA256});
  const checks=Object.fromEntries(connectionAuthorizationCheckIds.map(x=>[x,value?.checks?.[x]===true])),phase=['preview','applied','verified','blocked','failed','connection_authorization_commit_pending'].includes(value?.phase)?value.phase:'failed';
  const ok=value?.ok===true&&Object.values(checks).every(Boolean)&&hash(value.sourceSha256)&&(action==='apply'?['applied','verified']:['preview','verified']).includes(phase);
  return {ok,phase,checks,sourceSha256:hash(value?.sourceSha256)?value.sourceSha256:null,...(!ok?{code:['connection_authorization_review_mismatch','connection_authorization_prerequisites_missing','connection_authorization_commit_unconfirmed'].includes(value?.code)?value.code:'connection_authorization_install_failed'}:{})};
 }catch{return failed();}finally{try{await pool?.end();}catch{}}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const result=await runConnectionAuthorizationInstall();console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;}
