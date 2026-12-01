import path from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';

/** Explicit owner maintenance only. Database time determines expiry. Each
 * invocation removes at most 1000 expired rows and returns counts, never data. */
export async function purgePerformanceHistory({pool,apply=false}={}){
 if(typeof pool?.connect!=='function'||typeof apply!=='boolean')return {ok:false,phase:'blocked'};
 let db,begun=false,committing=false;
 try{
  db=await pool.connect();await db.query(apply?'BEGIN':'BEGIN READ ONLY');begun=true;
  await db.query("SET LOCAL statement_timeout='15s'");await db.query("SET LOCAL lock_timeout='2s'");
  const capable=(await db.query("SELECT pg_has_role(current_user,c.relowner,'USAGE') AND has_function_privilege(current_user,'kitsnode_autobid_admin.purge_performance_history(integer)','EXECUTE') AS ok FROM pg_class c WHERE c.oid='kitsnode_autobid_admin.performance_days'::regclass")).rows[0]?.ok===true;
  if(!capable){await db.query('ROLLBACK');begun=false;return {ok:false,phase:'blocked'};}
  if(!apply){
   const due=Number((await db.query('SELECT count(*) AS due FROM (SELECT id FROM kitsnode_autobid_admin.performance_days WHERE expires_at<=clock_timestamp() LIMIT 1001) bounded')).rows[0]?.due);
   if(!Number.isInteger(due)||due<0||due>1001)throw Error('invalid_count');
   await db.query('ROLLBACK');begun=false;return {ok:true,phase:'preview',due:Math.min(due,1000),more:due>1000};
  }
  const removed=(await db.query('SELECT kitsnode_autobid_admin.purge_performance_history(1000) AS removed')).rows[0]?.removed;
  if(!Number.isInteger(removed)||removed<0||removed>1000)throw Error('invalid_count');
  committing=true;await db.query('COMMIT');begun=false;committing=false;
  return {ok:true,phase:'purged',removed,morePossible:removed===1000};
 }catch{return {ok:false,phase:committing?'commit_pending':'failed'};}
 finally{if(begun&&!committing)try{await db.query('ROLLBACK');begun=false;}catch{}try{db?.release(begun?Error('history_cleanup_unconfirmed'):undefined);}catch{}}
}

export async function runPerformanceHistoryMaintenance({env=process.env,createPool=options=>new pg.Pool(options)}={}){
 if(env.KITS_ADMIN_HISTORY_MAINTENANCE!=='preview'&&env.KITS_ADMIN_HISTORY_MAINTENANCE!=='purge_expired')return {ok:false,phase:'disabled'};
 let pool;
 try{
  const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),target=new URL(config.databaseUrl);
  if(!['127.0.0.1','localhost','[::1]'].includes(target.hostname)&&target.hostname!==`db.${config.trustedProjectRef}.supabase.co`&&!(target.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(target.username).endsWith(`.${config.trustedProjectRef}`)))return {ok:false,phase:'blocked'};
  const apply=env.KITS_ADMIN_HISTORY_MAINTENANCE==='purge_expired';
  pool=createPool({...createAdminDatabasePoolConfig(config,{readOnly:!apply}),max:1});
  return await purgePerformanceHistory({pool,apply});
 }catch{return {ok:false,phase:'failed'};}finally{if(pool)try{await pool.end();}catch{}}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=await runPerformanceHistoryMaintenance();console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;
}
