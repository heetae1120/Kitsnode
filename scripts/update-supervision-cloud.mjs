import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {readManagedConnectionSource,inspectManagedConnectionInstallation} from './install-managed-connection.mjs';
const source=new URL('../supabase/migrations/20261208013308_autobid_supervision_cloud.sql',import.meta.url);
const signatures=['kitsnode_autobid_admin.supervision_documents(uuid,uuid,bigint,jsonb)'];
const sha=x=>createHash('sha256').update(x).digest('hex');
export async function updateSupervisionCloud({pool,apply=false,expectedSourceSha256}={}){
 const sql=await readFile(source,'utf8'),sourceSha256=sha(sql),original=await readManagedConnectionSource(),bodies=[...sql.matchAll(/AS \$\$([\s\S]*?)\$\$;/g)].map(x=>x[1].trim());
 if(apply&&sourceSha256!==expectedSourceSha256)return {ok:false,phase:'review_mismatch',sourceSha256};
 const db=await pool.connect();let begun=false;
 try{
  await db.query(apply?'BEGIN':'BEGIN READ ONLY');begun=true;await db.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'");
  if(!(await inspectManagedConnectionInstallation(db,{sourceSha256:sha(original.sql),sql:original.sql})).installed)throw Error('baseline_changed');
  let alreadyInstalled=true;
  for(let i=0;i<signatures.length;i++){
   const existing=(await db.query('SELECT prosrc FROM pg_proc WHERE oid=to_regprocedure($1)',[signatures[i]])).rows[0];
   if(existing&&existing.prosrc.trim()!==bodies[i])throw Error('helper_changed');
   if(!existing)alreadyInstalled=false;
  }
  if(!alreadyInstalled&&(await db.query("SELECT to_regclass('kitsnode_autobid_admin.supervision_documents') AS name")).rows[0].name)throw Error('partial_installation');
  if(apply){
   if(!alreadyInstalled)await db.query(sql);
   for(let i=0;i<signatures.length;i++){
    const row=(await db.query("SELECT p.prosrc,p.prosecdef,p.proconfig,NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND a.grantee<>(SELECT oid FROM pg_roles WHERE rolname='kitsnode_autobid_config_server')) AS private,has_function_privilege('kitsnode_autobid_config_server',p.oid,'EXECUTE') AS callable FROM pg_proc p WHERE p.oid=to_regprocedure($1)",[signatures[i]])).rows[0];
    if(!row||row.prosrc.trim()!==bodies[i]||!row.prosecdef||!row.private||!row.callable||JSON.stringify(row.proconfig)!==JSON.stringify(['search_path=pg_catalog','lock_timeout=2s','statement_timeout=10s']))throw Error('verification_failed');
   }
   const table=(await db.query("SELECT relrowsecurity,NOT EXISTS(SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner) AS private FROM pg_class c WHERE oid='kitsnode_autobid_admin.supervision_documents'::regclass")).rows[0];if(!table?.relrowsecurity||!table.private)throw Error('table_permissions_changed');
   if(!(await inspectManagedConnectionInstallation(db,{sourceSha256:sha(original.sql),sql:original.sql})).installed)throw Error('baseline_changed');
   await db.query('COMMIT');begun=false;
  }
  return {ok:true,phase:apply?'applied':'preview',sourceSha256,alreadyInstalled};
 }finally{if(begun)await db.query('ROLLBACK');db.release();}
}
async function run(){let pool;try{
 const config=readAdminServerConfig({...process.env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),target=new URL(config.databaseUrl);
 if(target.hostname!=='db.'+config.trustedProjectRef+'.supabase.co'&&!(target.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(target.username).endsWith('.'+config.trustedProjectRef)))throw Error('invalid_target');
 const apply=process.env.KITS_SUPERVISION_CLOUD_APPLY==='reviewed';pool=new pg.Pool({...createAdminDatabasePoolConfig(config,{readOnly:!apply}),max:1});
 const result=await updateSupervisionCloud({pool,apply,expectedSourceSha256:process.env.KITS_SUPERVISION_CLOUD_SHA256});console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;
}catch{console.log(JSON.stringify({ok:false,phase:'failed',code:'supervision_cloud_update_failed'}));process.exitCode=1;}finally{await pool?.end();}}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await run();
