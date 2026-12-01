import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {validSupervisorRecord} from './autobid-windows-supervisor.mjs';

const unavailable=()=>Error('supervisor_state_unavailable');
/** Explicit nonsecret state directory only. This persistent exclusive file
 * reservation intentionally survives crashes: no PID/age-based reclamation.
 * A deployment-specific OS lease can replace it via dependency injection.
 * Windows file bytes are flushed before rename; directory fsync is unavailable
 * through Node there, so power-loss recovery still requires external review.
 */
export function createSupervisorFileState({directory}={}){
 if(typeof directory!=='string'||!path.isAbsolute(directory)||path.resolve(directory)!==directory)throw unavailable();
 const statePath=path.join(directory,'supervisor-state.json'),leasePath=path.join(directory,'supervisor.lock');
 let held=null;
 const regular=(filename,max)=>{const info=fs.lstatSync(filename);if(!info.isFile()||info.isSymbolicLink()||info.size>max)throw unavailable();return info;};
 function checkDirectory(){
  if(!fs.existsSync(directory))fs.mkdirSync(directory,{mode:0o700});
  let ancestor=directory;
  while(ancestor){const info=fs.lstatSync(ancestor);if(!info.isDirectory()||info.isSymbolicLink())throw unavailable();const parent=path.dirname(ancestor);if(parent===ancestor)break;ancestor=parent;}
  if(fs.readdirSync(directory).some(name=>!['supervisor-state.json','supervisor.lock'].includes(name)))throw unavailable();
 }
 const owned=()=>{if(!held)throw unavailable();regular(leasePath,128);if(fs.readFileSync(leasePath,'utf8')!==held.token)throw unavailable();};
 return Object.freeze({
  async acquireLease(){
   if(held)return null;
   let fd;
   try{
    checkDirectory();const token=randomUUID();fd=fs.openSync(leasePath,'wx',0o600);fs.writeFileSync(fd,token,'utf8');fs.fsyncSync(fd);held={fd,token};
    return async()=>{owned();const release=held;held=null;try{fs.closeSync(release.fd);}finally{fs.unlinkSync(leasePath);}};
   }catch(error){if(fd!==undefined&&!held)try{fs.closeSync(fd);}catch{}if(error?.code==='EEXIST')return null;throw unavailable();}
  },
  statusStore:Object.freeze({
   async read(){try{owned();try{regular(statePath,2048);}catch(error){if(error?.code==='ENOENT')return null;throw error;}const value=JSON.parse(fs.readFileSync(statePath,'utf8'));if(!validSupervisorRecord(value))throw unavailable();return Object.freeze({...value});}catch{throw unavailable();}},
   async write(value){
    let fd;
    try{
     owned();if(!validSupervisorRecord(value))throw unavailable();
     if(fs.existsSync(statePath))regular(statePath,2048);
     const target=path.join(directory,`state-${randomUUID()}.tmp`);
     // Preserve an interrupted nonsecret temp file rather than guess the
     // outcome; subsequent acquisition rejects unexpected directory contents.
     fd=fs.openSync(target,'wx',0o600);fs.writeFileSync(fd,JSON.stringify(value)+'\n','utf8');fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(target,statePath);
     if(process.platform!=='win32'){const dirfd=fs.openSync(directory,'r');try{fs.fsyncSync(dirfd);}finally{fs.closeSync(dirfd);}}
     return {ok:true};
    }catch{throw unavailable();}finally{if(fd!==undefined)try{fs.closeSync(fd);}catch{}}
   },
  }),
 });
}
