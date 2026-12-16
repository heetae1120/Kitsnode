// Explicit local repair only. Electron must hold the ordinary application lease.
// The desktop runtime and read-only recovery never load this administrator credential.
import pg from 'pg';
import {readFile,lstat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {inspectAdminControlsReadiness} from '../keyword-api/src/autobid-admin-controls-readiness.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
// Readiness deliberately rejects an owner. Use an independent restricted
// credential and read-only pool, leaving the exact-session owner transaction intact.
export async function inspectRecoveryReadiness({databaseUrl,project,certificate={},createPool=config=>new pg.Pool(config),inspect=inspectAdminControlsReadiness}={}){
 let pool;
 try{
  const url=new URL(databaseUrl),pooler=url.hostname.endsWith('.pooler.supabase.com');
  if(typeof project!=='string'||!/^[a-z0-9-]+$/.test(project)||!['postgres:','postgresql:'].includes(url.protocol)||url.hash||!pooler&&url.hostname!==`db.${project}.supabase.co`||decodeURIComponent(url.username)!==(pooler?`kitsnode_autobid_runtime.${project}`:'kitsnode_autobid_runtime'))return false;
  pool=createPool(createAdminDatabasePoolConfig({databaseUrl:url.href,...certificate},{readOnly:true}));
  return (await inspect({pool})).ready===true;
 }catch{return false}finally{try{await pool?.end()}catch{}}
}
export async function terminateRecoverySession({pool,actorId,sessionId,operationId,trustedAdminActorId,readJournal}={}){
 if(!pool||![actorId,sessionId,operationId].every(uuid)||actorId!==trustedAdminActorId||typeof readJournal!=='function')return false;
 let db,begun=false;
 try{
  const before=await readJournal(),record=JSON.parse(before);
  if(record.version!==1||Object.keys(record).sort().join(',')!=='pending,version')return false;
  const expected={actorId,sessionId,operationId,kind:'active'},pending=record.pending;
  if(!pending||Object.keys(pending).length!==4||Object.keys(expected).some(k=>pending[k]!==expected[k]))return false;
  db=await pool.connect();await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ');begun=true;
  await db.query("SET LOCAL statement_timeout='5s';SET LOCAL lock_timeout='2s'");
  const protectedAdmin=await db.query('SELECT EXISTS(SELECT 1 FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1::uuid) AS protected',[actorId]);
  if(protectedAdmin.rows[0]?.protected!==true)throw Error();
  const target=await db.query('SELECT id,user_id FROM auth.sessions WHERE id=$1::uuid FOR UPDATE',[sessionId]);
  if(target.rowCount>1||target.rowCount===1&&target.rows[0].user_id!==actorId)throw Error();
  if(target.rowCount===1){
   const removed=await db.query('DELETE FROM auth.sessions WHERE id=$1::uuid AND user_id=$2::uuid RETURNING id',[sessionId,actorId]);
   if(removed.rowCount!==1||removed.rows[0].id!==sessionId)throw Error();
  }
  const proof=await db.query('SELECT kitsnode_autobid_admin.recovery_session_absent($1::uuid,$2::uuid) AS absent',[actorId,sessionId]);
  if(proof.rows[0]?.absent!==true||before!==await readJournal())throw Error();
  await db.query('COMMIT');begun=false;return true;
 }catch{if(begun)try{await db.query('ROLLBACK')}catch{}return false}finally{db?.release()}
}
export async function runTermination({env=process.env,args=process.argv.slice(2),createPool=config=>new pg.Pool(config)}={}){
 let pool;
 try{
  const [actorId,sessionId,operationId,journalPath]=args;
  if(args.length!==4||![actorId,sessionId,operationId].every(uuid)||actorId!==env.KITS_ADMIN_ACTOR_ID||!path.isAbsolute(journalPath))throw Error();
  const url=new URL(env.KITS_AUTOBID_DATABASE_URL),project=env.KITS_ADMIN_SUPABASE_REF;
  if(typeof project!=='string'||!/^[a-z0-9-]+$/.test(project))throw Error();
  const pooler=url.hostname.endsWith('.pooler.supabase.com');
  if(!['postgres','postgresql'].includes(url.protocol.slice(0,-1))||url.hash||(!pooler&&url.hostname!==`db.${project}.supabase.co`)||decodeURIComponent(url.username)!==(pooler?`postgres.${project}`:'postgres'))throw Error();
  const info=await lstat(journalPath);if(!info.isFile()||info.isSymbolicLink()||info.size>1024)throw Error();
  const certificate=env.KITS_ADMIN_DATABASE_CA_PATH?{databaseCertificatePath:env.KITS_ADMIN_DATABASE_CA_PATH,databaseCertificateSha256:env.KITS_ADMIN_DATABASE_CA_SHA256}:{};
  if(!await inspectRecoveryReadiness({databaseUrl:env.KITS_ADMIN_RECOVERY_RUNTIME_DATABASE_URL,project,certificate,createPool}))throw Error();
  pool=createPool(createAdminDatabasePoolConfig({databaseUrl:url.href,...certificate}));
  const absent=await terminateRecoverySession({pool,actorId,sessionId,operationId,trustedAdminActorId:env.KITS_ADMIN_ACTOR_ID,readJournal:()=>readFile(journalPath,'utf8')});
  return {absent,actorId,sessionId};
 }catch{return {absent:false}}finally{try{await pool?.end()}catch{}}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const result=await runTermination();console.log(JSON.stringify(result));process.exitCode=result.absent?0:1}
