import path from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {createWorkerCredentials} from '../keyword-api/src/autobid-worker-credentials.mjs';
import {createWindowsWorkerSecretVault} from '../keyword-api/src/autobid-worker-secret-vault.mjs';

const roleName='kitsnode_autobid_worker';
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
const report=(phase,code,operationId=null)=>({ok:phase==='created',phase,operationId,roleName,...(code?{code}:{})});
function safeResult(value){
 const operationId=uuid(value?.operationId)?value.operationId:null;
 if(value?.roleName!==roleName||operationId===null)return report('credential_commit_pending','worker_commit_unconfirmed',operationId);
 if(value.phase==='created'&&value.ok===true)return report('created',undefined,operationId);
 if(value.phase==='blocked'&&value.ok===false)return report('blocked','worker_prerequisites_missing',operationId);
 if(value.phase==='failed'&&value.ok===false)return report('failed',value.code==='invalid_configuration'?'invalid_configuration':'worker_credential_creation_failed',operationId);
 if(value.phase==='credential_cleanup_pending')return report('credential_cleanup_pending','worker_vault_cleanup_failed',operationId);
 return report('credential_commit_pending',value.code==='worker_stage_unconfirmed'?'worker_stage_unconfirmed':'worker_commit_unconfirmed',operationId);
}

/** Explicit initial issuance only. Import/default invocation performs no I/O.
 * No rotation/retry, server start, login, activation or advertising request. */
export async function issueWorkerCredentials({env=process.env,createPool=options=>new pg.Pool(options),createVault=createWindowsWorkerSecretVault,createCredentials=createWorkerCredentials}={}){
 if(env.KITS_ADMIN_WORKER_CREDENTIALS_ENABLED!=='initial_worker')return report('disabled','worker_credentials_disabled');
 let pool,result,attempted=false;
 try{
  const directory=env.KITS_ADMIN_WORKER_VAULT_DIRECTORY;
  if(typeof directory!=='string'||!path.isAbsolute(directory)||path.resolve(directory)!==directory)throw Error('invalid_configuration');
  const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'});
  const endpoint=new URL(config.databaseUrl),local=['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname);
  const bound=endpoint.hostname===`db.${config.trustedProjectRef}.supabase.co`||endpoint.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(endpoint.username).endsWith(`.${config.trustedProjectRef}`);
  if(!local&&!bound)throw Error('invalid_configuration');
  // Installer URL session options cannot silently switch the issuing role.
  const connection=new URL(config.databaseUrl);connection.searchParams.delete('options');connection.searchParams.delete('application_name');
  const vault=createVault({directory,...(env.KITS_ADMIN_WORKER_PWSH_PATH?{powershellPath:env.KITS_ADMIN_WORKER_PWSH_PATH}:{})});
  if(typeof vault?.storeSecret!=='function')throw Error('invalid_configuration');
  pool=createPool({...createAdminDatabasePoolConfig({...config,databaseUrl:connection.href}),max:1,idleTimeoutMillis:1000});
  attempted=true;
  result=safeResult(await createCredentials({pool,trustedProjectRef:config.trustedProjectRef,sourceConnectionUrl:config.databaseUrl,storeSecret:vault.storeSecret,trustedAdminActorId:config.trustedAdminActorId,expectedSourceSha256:env.KITS_ADMIN_WORKER_SOURCE_SHA256}));
 }catch{result=attempted?report('credential_commit_pending','worker_commit_unconfirmed'):report('failed','invalid_configuration');}
 finally{
  // Closing the installer pool cannot undo or reinterpret a confirmed/pending
  // issuance. In particular it must never trigger another issuance attempt.
  if(pool)try{await pool.end();}catch{}
 }
 return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=await issueWorkerCredentials();console.log(JSON.stringify(result));process.exitCode=result.phase==='disabled'||result.ok?0:1;
}
