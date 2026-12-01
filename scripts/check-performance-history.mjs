import path from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {inspectPerformanceHistory} from '../keyword-api/src/autobid-performance-history-readiness.mjs';
export async function checkPerformanceHistory({env=process.env,createPool=options=>new pg.Pool(options)}={}){
 if(env.KITS_ADMIN_HISTORY_CHECK!=='read_only')return {ready:false,checks:{},code:'disabled'};
 let pool;
 try{
  const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'});
  pool=createPool({...createAdminDatabasePoolConfig(config,{readOnly:true}),max:1,idleTimeoutMillis:1000});
  return await inspectPerformanceHistory({pool});
 }catch{return {ready:false,checks:{},code:'history_check_failed'};}
 finally{if(pool)try{await pool.end();}catch{}}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=await checkPerformanceHistory();console.log(JSON.stringify(result));process.exitCode=result.ready?0:1;
}
