'use strict';
const path=require('node:path'),{spawn}=require('node:child_process');
const {createConfiguredRecoverySession}=require('./configured-main.cjs');
const {recoverSessionJournal}=require('./session-recovery.cjs');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
function createRecoveryProof({nodeExecutable,env=process.env,spawnChild=spawn,terminate=false,journalPath,scriptsDirectory=path.join(__dirname,'..','scripts')}={}){
 if(typeof nodeExecutable!=='string'||!path.isAbsolute(nodeExecutable)||path.basename(nodeExecutable).toLowerCase()!=='node.exe')throw Error('invalid_recovery_configuration');
 return ({actorId,sessionId,operationId})=>new Promise(resolve=>{
  if(!uuid(actorId)||!uuid(sessionId)){resolve(false);return}
  if(terminate&&(!uuid(operationId)||typeof journalPath!=='string'||!path.isAbsolute(journalPath)||!env.KITS_ADMIN_RECOVERY_DATABASE_URL)){resolve(false);return}
  const childEnv=Object.fromEntries(Object.entries(env).filter(([name])=>!name.startsWith('KITS_NAVER_')&&!name.startsWith('KITS_AUTOBID_')&&!name.startsWith('KITS_ADMIN_')&&!['NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','PGPASSWORD','PGOPTIONS','DATABASE_URL','ELECTRON_RUN_AS_NODE'].includes(name)));
  for(const name of ['KITS_AUTOBID_DATABASE_URL','KITS_ADMIN_DATABASE_CA_PATH','KITS_ADMIN_DATABASE_CA_SHA256','KITS_ADMIN_ACTOR_ID','KITS_ADMIN_SUPABASE_REF'])if(typeof env[name]==='string')childEnv[name]=env[name];
  if(terminate){childEnv.KITS_ADMIN_RECOVERY_RUNTIME_DATABASE_URL=env.KITS_AUTOBID_DATABASE_URL;childEnv.KITS_AUTOBID_DATABASE_URL=env.KITS_ADMIN_RECOVERY_DATABASE_URL;}
  let child,timer,settled=false,output='',overflow=false;
  const done=value=>{if(settled)return;settled=true;clearTimeout(timer);resolve(value===true)};
  try{
   child=spawnChild(nodeExecutable,[path.join(scriptsDirectory,terminate?'terminate-admin-recovery-session.mjs':'confirm-admin-session-absent.mjs'),actorId,sessionId,...(terminate?[operationId,journalPath]:[])],{env:childEnv,windowsHide:true,stdio:['ignore','pipe','pipe']});
   timer=setTimeout(()=>{try{child.kill()}catch{}done(false)},15000);
   child.stdout.on('data',chunk=>{if(Buffer.byteLength(output)+chunk.length>1024){overflow=true;try{child.kill()}catch{}}else output+=chunk.toString('utf8')});
   child.stderr.on('data',()=>{});child.on('error',()=>done(false));
   child.on('close',code=>{try{const value=JSON.parse(output);done(!overflow&&code===0&&Object.keys(value).length===3&&value.absent===true&&value.actorId===actorId&&value.sessionId===sessionId)}catch{done(false)}});
  }catch{done(false)}
 });
}
async function runSessionRecovery({app,env=process.env,write=message=>process.stdout.write(message+'\n')}={}){
 let configured,result={ok:false,phase:'unavailable'};
 try{
  if(!['inspect','resolve','terminate'].includes(env.KITS_ADMIN_SESSION_RECOVERY))throw Error('invalid_recovery_configuration');
  configured=createConfiguredRecoverySession({app,configPath:env.KITS_ADMIN_CONFIG});
  if(!configured)throw Error('invalid_recovery_configuration');
  const terminate=env.KITS_ADMIN_SESSION_RECOVERY==='terminate';
  const nodeExecutable=env.KITS_ADMIN_RECOVERY_NODE;
  // The installed ASAR has no sibling scripts. Its verified bundled Node
  // lives at <release>/runtime/node/node.exe, beside the release app tree.
  const scriptsDirectory=app.isPackaged&&typeof nodeExecutable==='string'
   ?path.resolve(path.dirname(nodeExecutable),'..','..','app','scripts')
   :undefined;
  result=await recoverSessionJournal({journal:configured.journal,trustedAdminActorId:configured.trustedAdminActorId,operationId:env.KITS_ADMIN_RECOVERY_OPERATION_ID,resolve:env.KITS_ADMIN_SESSION_RECOVERY!=='inspect',proveAbsent:createRecoveryProof({nodeExecutable,scriptsDirectory,env}),terminatePrevious:terminate,...(terminate?{terminateSession:createRecoveryProof({nodeExecutable,scriptsDirectory,env,terminate:true,journalPath:path.join(app.getPath('userData'),'auth-state','session-journal.json')})}:{})});
 }catch(error){if(error?.message==='administrator_instance_locked')result={ok:false,phase:'application_running'}}
 finally{try{configured?.journal.close()}catch{}}
 write(JSON.stringify(result));app.exit(result.ok?0:1);return result;
}
module.exports={createRecoveryProof,runSessionRecovery};
