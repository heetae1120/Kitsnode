import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {readConnectionAuthorizationSource,inspectConnectionAuthorizationInstallation} from './install-connection-authorization.mjs';
const file=new URL('../supabase/migrations/20261203033651_autobid_registered_product_overview.sql',import.meta.url);
const signature='kitsnode_autobid_admin.registered_product_overview(uuid,uuid,bigint,uuid)';
const sha=x=>createHash('sha256').update(x).digest('hex');
export async function updateRegisteredOverview({pool,apply=false,expectedSourceSha256}={}){
 const sql=await readFile(file,'utf8'),sourceSha256=sha(sql),original=await readConnectionAuthorizationSource();
 if(apply&&expectedSourceSha256!==sourceSha256)return {ok:false,phase:'review_mismatch',sourceSha256};
 const db=await pool.connect();let begun=false;
 try{
  await db.query(apply?'BEGIN':'BEGIN READ ONLY');begun=true;
  await db.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'");
  if(!(await inspectConnectionAuthorizationInstallation(db,{sourceSha256:sha(original.sql),sql:original.sql})).installed)throw Error('baseline_changed');
  const existing=(await db.query('SELECT prosrc FROM pg_proc WHERE oid=to_regprocedure($1)',[signature])).rows[0];
  const body=sql.match(/AS \$\$([\s\S]*?)\$\$;/)[1].trim();
  if(existing&&existing.prosrc.trim()!==body)throw Error('helper_changed');
  if(apply){
   if(!existing)await db.query(sql);
   const verified=(await db.query("SELECT p.prosrc,p.prosecdef,p.proconfig,NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND a.grantee<>(SELECT oid FROM pg_roles WHERE rolname='kitsnode_autobid_config_server')) AS private,has_function_privilege('kitsnode_autobid_config_server',p.oid,'EXECUTE') AS callable FROM pg_proc p WHERE p.oid=to_regprocedure($1)",[signature])).rows[0];
   if(!verified||verified.prosrc.trim()!==body||!verified.prosecdef||!verified.private||!verified.callable||JSON.stringify(verified.proconfig)!==JSON.stringify(['search_path=pg_catalog','lock_timeout=2s','statement_timeout=5s']))throw Error('verification_failed');
   if(!(await inspectConnectionAuthorizationInstallation(db,{sourceSha256:sha(original.sql),sql:original.sql})).installed)throw Error('baseline_changed');
   await db.query('COMMIT');begun=false;
  }
  return {ok:true,phase:apply?'applied':'preview',sourceSha256,alreadyInstalled:!!existing};
 }finally{if(begun)await db.query('ROLLBACK');db.release();}
}
async function run(){
 let pool;
 try{
  const config=readAdminServerConfig({...process.env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),target=new URL(config.databaseUrl);
  if(target.hostname!=='db.'+config.trustedProjectRef+'.supabase.co'&&!(target.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(target.username).endsWith('.'+config.trustedProjectRef)))throw Error('invalid_target');
  const apply=process.env.KITS_REGISTERED_OVERVIEW_APPLY==='reviewed';
  pool=new pg.Pool({...createAdminDatabasePoolConfig(config,{readOnly:!apply}),max:1});
  const result=await updateRegisteredOverview({pool,apply,expectedSourceSha256:process.env.KITS_REGISTERED_OVERVIEW_SHA256});
  console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;
 }catch{console.log(JSON.stringify({ok:false,phase:'failed',code:'registered_overview_update_failed'}));process.exitCode=1;}
 finally{await pool?.end();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await run();
