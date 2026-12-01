import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';

const script=fileURLToPath(new URL('../../scripts/runtime-secret-vault-windows.ps1',import.meta.url));
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
const failure=()=>Object.assign(Error('runtime_secret_vault_failed'),{code:'runtime_secret_vault_failed'});

/** Main/server-only Windows staging bridge. Constructing performs no I/O.
 * A pending DPAPI secret is durably staged before the caller's DB COMMIT.
 * commit() is called only after confirmed COMMIT; rollback() only after a
 * confirmed pre-COMMIT DB rollback. The bridge never guesses either outcome.
 * Unknown child outcomes retain whatever pending/active secret was written.
 */
export function createWindowsRuntimeSecretVault({directory,powershellPath=path.join(process.env.USERPROFILE||'','.cache','codex-runtimes','codex-primary-runtime','dependencies','native','powershell','pwsh.exe'),spawnProcess=spawn,timeoutMs=15000}={}){
 if(process.platform!=='win32'||typeof directory!=='string'||!path.isAbsolute(directory)||path.resolve(directory)!==directory||typeof powershellPath!=='string'||!path.isAbsolute(powershellPath)||typeof spawnProcess!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw failure();
 const invoke=(action,operationId,input)=>new Promise((resolve,reject)=>{
  let child,timer,settled=false,stdout='',overflow=false;
  const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);stdout='';if(error)reject(failure());else resolve(value);};
  const args=['-NoProfile','-NonInteractive','-File',script,'-Directory',directory,'-Action',action];
  if(action!=='Stage')args.push('-OperationId',operationId);
  const env={...process.env};
  for(const name of Object.keys(env))if(name.startsWith('KITS_NAVER_')||['NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','KITS_AUTOBID_DATABASE_URL','DATABASE_URL','PGPASSWORD'].includes(name))delete env[name];
  try{
   child=spawnProcess(powershellPath,args,{env,windowsHide:true,stdio:['pipe','pipe','pipe']});
   timer=setTimeout(()=>{try{child.kill();}catch{}finish(true);},timeoutMs);
   child.on('error',()=>finish(true));child.stdin.on('error',()=>{try{child.kill();}catch{}finish(true);});
   child.stderr.on('data',()=>{});
   child.stdout.on('data',chunk=>{if(overflow)return;const text=chunk.toString('utf8');if(Buffer.byteLength(stdout)+Buffer.byteLength(text)>16384){overflow=true;stdout='';return;}stdout+=text;});
   child.on('close',code=>{
    if(settled)return;
    try{
     if(code!==0||overflow)throw failure();
     const receipt=JSON.parse(stdout),expected=action==='Stage'?'pending':action==='Commit'?'active':'rolled_back';
     if(!receipt||typeof receipt!=='object'||Array.isArray(receipt)||Object.keys(receipt).length!==3||!['ok','phase','operationId'].every(key=>Object.hasOwn(receipt,key))||receipt.ok!==true||receipt.phase!==expected||receipt.operationId!==operationId)throw failure();
     finish(false,Object.freeze({ok:true,phase:expected,operationId}));
    }catch{finish(true);}
   });
   child.stdin.end(input??'');
  }catch{try{child?.kill();}catch{}finish(true);}
 });
 return Object.freeze({
  async storeSecret(value){
   if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==3||!['operationId','roleName','databaseUrl'].every(key=>Object.hasOwn(value,key))||!uuid(value.operationId)||value.roleName!=='kitsnode_autobid_runtime'||typeof value.databaseUrl!=='string'||value.databaseUrl.length<1||value.databaseUrl.length>8192)throw failure();
   const {operationId,roleName,databaseUrl}=value;
   await invoke('Stage',operationId,JSON.stringify({operationId,roleName,databaseUrl}));
   return Object.freeze({commit:()=>invoke('Commit',operationId),rollback:()=>invoke('Rollback',operationId)});
  },
 });
}
