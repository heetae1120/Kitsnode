import {randomBytes,randomUUID,createHash,createHmac,pbkdf2Sync} from 'node:crypto';
import {readStandaloneSourceManifest} from '../../scripts/provision-admin-standalone.mjs';
import {readExecutionWorkerSource,inspectExecutionWorkerInstallation} from '../../scripts/install-execution-worker.mjs';
const role='kitsnode_autobid_worker',group='kitsnode_autobid_execution_worker';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(x);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function scramVerifier(password){
 const salt=randomBytes(16),iterations=4096;
 const salted=pbkdf2Sync(password,salt,iterations,32,'sha256');
 const clientKey=createHmac('sha256',salted).update('Client Key').digest();
 const storedKey=createHash('sha256').update(clientKey).digest('base64');
 const serverKey=createHmac('sha256',salted).update('Server Key').digest('base64');
 return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey}:${serverKey}`;
}
function connectionForWorker(source,project,password){
 if(typeof project!=='string'||!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(project)||typeof source!=='string')throw Error('invalid_configuration');
 const url=new URL(source),local=['localhost','127.0.0.1','[::1]'].includes(url.hostname),pooler=url.hostname.endsWith('.pooler.supabase.com');
 if(!['postgres:','postgresql:'].includes(url.protocol)||!url.hostname||url.hash
  ||!local&&url.hostname!==`db.${project}.supabase.co`&&!(pooler&&decodeURIComponent(url.username).endsWith(`.${project}`)))throw Error('invalid_configuration');
 if(url.searchParams.getAll('sslmode').some(value=>value!=='verify-full'))throw Error('invalid_configuration');
 url.username=pooler?`${role}.${project}`:role;url.password=password;
 // Preserve the selected endpoint/database only, never installer session/role
 // options. The public CA pin remains in the separate trusted server settings.
 url.search='';if(!local)url.searchParams.set('sslmode','verify-full');
 return url.href;
}

export async function createWorkerCredentials({pool,trustedProjectRef,trustedAdminActorId,sourceConnectionUrl,expectedSourceSha256,storeSecret}={}){
 const operationId=randomUUID();let db,begun=false,commitAttempted=false,receipt,stageAttempted=false;
 const result=(ok,phase,code)=>({ok,phase,operationId,roleName:role,...(code?{code}:{})});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||!hash(expectedSourceSha256)||typeof storeSecret!=='function')return result(false,'failed','invalid_configuration');
 try{
  connectionForWorker(sourceConnectionUrl,trustedProjectRef,'validation');const source=await readExecutionWorkerSource(),sourceSha=createHash('sha256').update(source.sql).digest('hex');
  if(sourceSha!==expectedSourceSha256)return result(false,'blocked','worker_review_mismatch');
  const manifest=Object.fromEntries((await readStandaloneSourceManifest()).map(x=>[x.source,x.sha256]));
  db=await pool.connect();await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s'");await db.query("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-runtime-credentials-v1',0))");
  const profile=(await db.query('SELECT profile,source_manifest FROM kitsnode_member_private.deployment_profile WHERE singleton FOR SHARE')).rows;
  const installed=await inspectExecutionWorkerInstallation(db,{sourceSha256:sourceSha,lock:true});
  const registry=(await db.query('SELECT singleton,ready FROM kitsnode_member_private.protected_admin_registry_state FOR SHARE')).rows;
  await db.query('LOCK TABLE kitsnode_member_private.protected_admin_subjects IN SHARE MODE');
  const subjects=(await db.query('SELECT subject_id FROM kitsnode_member_private.protected_admin_subjects FOR SHARE')).rows;
  const gate=(await db.query('SELECT singleton,enabled FROM kitsnode_autobid_execution.gate FOR SHARE')).rows;
  const absent=(await db.query('SELECT NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=$1) AS absent',[role])).rows[0]?.absent===true;
  if(profile.length!==1||profile[0].profile!=='standalone_v1'||JSON.stringify(Object.entries(profile[0].source_manifest||{}).sort())!==JSON.stringify(Object.entries(manifest).sort())||!installed.valid||!installed.installed||registry.length!==1||registry[0].singleton!==true||registry[0].ready!==false||subjects.length!==1||subjects[0].subject_id!==trustedAdminActorId||gate.length!==1||gate[0].singleton!==true||gate[0].enabled!==false||!absent){await db.query('ROLLBACK');begun=false;return result(false,'blocked','worker_prerequisites_missing');}
  const password=randomBytes(48).toString('base64url');if(!/^[A-Za-z0-9_-]{64}$/.test(password))throw Error('invalid_password');
  await db.query(`CREATE ROLE ${role} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 6 PASSWORD '${scramVerifier(password)}'`);
  await db.query(`GRANT ${group} TO ${role}`);await db.query(`COMMENT ON ROLE ${role} IS 'kitsnode_worker_v1:${operationId}:${sourceSha}'`);
  if(!(await inspectExecutionWorkerInstallation(db,{sourceSha256:sourceSha})).installed)throw Error('worker_group_changed');
  stageAttempted=true;receipt=await storeSecret({operationId,roleName:role,databaseUrl:connectionForWorker(sourceConnectionUrl,trustedProjectRef,password)});
  if(typeof receipt?.commit!=='function'||typeof receipt?.rollback!=='function')throw Error('invalid_vault_receipt');
  commitAttempted=true;await db.query('COMMIT');begun=false;await receipt.commit();return result(true,'created');
 }catch{
  if(commitAttempted)return result(false,'credential_commit_pending','worker_commit_unconfirmed');
  let rolledBack=!begun;if(begun)try{await db.query('ROLLBACK');begun=false;rolledBack=true;}catch{}
  if(rolledBack&&receipt&&typeof receipt.rollback==='function')try{await receipt.rollback();}catch{return result(false,'credential_cleanup_pending','worker_vault_cleanup_failed');}
  if(!rolledBack||stageAttempted&&!receipt)return result(false,'credential_commit_pending','worker_stage_unconfirmed');return result(false,'failed','worker_credential_creation_failed');
 }finally{try{db?.release(begun?Error('worker_transaction_unconfirmed'):undefined);}catch{}}
}
