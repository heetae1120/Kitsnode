import pg from 'pg';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {inspectAdminControlsReadiness} from '../keyword-api/src/autobid-admin-controls-readiness.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
export async function confirmSessionAbsent({pool,actorId,sessionId,trustedAdminActorId}={}){
 if(!pool||typeof pool.connect!=='function'||!uuid(actorId)||!uuid(sessionId)||actorId!==trustedAdminActorId)return false;
 let client;try{client=await pool.connect();await client.query('BEGIN READ ONLY');await client.query("SET LOCAL statement_timeout='5s'");
  const result=await client.query('SELECT kitsnode_autobid_admin.recovery_session_absent($1::uuid,$2::uuid) AS absent',[actorId,sessionId]);
  await client.query('COMMIT');return result.rows?.length===1&&result.rows[0].absent===true;
 }catch{try{await client?.query('ROLLBACK')}catch{}return false}finally{client?.release()}
}
export async function runSessionAbsence({env=process.env,args=process.argv.slice(2),createPool=options=>new pg.Pool(options)}={}){
 let pool;const [actorId,sessionId]=args;try{
  if(args.length!==2||!uuid(actorId)||!uuid(sessionId)||actorId!==env.KITS_ADMIN_ACTOR_ID)throw Error();
  const url=new URL(env.KITS_AUTOBID_DATABASE_URL),project=env.KITS_ADMIN_SUPABASE_REF;if(typeof project!=='string'||!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(project))throw Error();
  const expectedUser=url.hostname.endsWith('.pooler.supabase.com')?'kitsnode_autobid_runtime.'+project:'kitsnode_autobid_runtime';if(decodeURIComponent(url.username)!==expectedUser)throw Error();
  const config={databaseUrl:url.href,...(env.KITS_ADMIN_DATABASE_CA_PATH?{databaseCertificatePath:env.KITS_ADMIN_DATABASE_CA_PATH,databaseCertificateSha256:env.KITS_ADMIN_DATABASE_CA_SHA256}:{})};
  pool=createPool(createAdminDatabasePoolConfig(config,{readOnly:true}));
  if((await inspectAdminControlsReadiness({pool})).ready!==true)throw Error();
  const absent=await confirmSessionAbsent({pool,actorId,sessionId,trustedAdminActorId:env.KITS_ADMIN_ACTOR_ID});
  return {absent,actorId,sessionId};
 }catch{return {absent:false}}finally{try{await pool?.end()}catch{}}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const result=await runSessionAbsence();process.stdout.write(JSON.stringify(result)+'\n');process.exitCode=result.absent?0:1}
