'use strict';
// Main-process only. Caller must hold an OS-backed exclusive process lease
// (Electron requestSingleInstanceLock in the configured runtime) for this dir.
// The journal contains operation/session identifiers only, never credentials.
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const valid=r=>exact(r,['operationId','kind','actorId','sessionId'])&&uuid(r.operationId)&&['login','refresh','active'].includes(r.kind)&&((r.kind!=='active'&&r.actorId===null&&r.sessionId===null)||(uuid(r.actorId)&&uuid(r.sessionId)));
function createFileSessionJournal({directory,acquireLease}={}){
 if(typeof directory!=='string'||!path.isAbsolute(directory)||typeof acquireLease!=='function')throw Error('invalid_configuration');
 const release=acquireLease();if(typeof release!=='function')throw Error('journal_locked');
 let closed=false,failed=false,pending=null;
 const filename=path.join(directory,'session-journal.json');
 const available=()=>{if(closed||failed)throw Error('journal_unavailable')};
 const write=record=>{
  available();const temporary=path.join(directory,`session-journal-${randomUUID()}.tmp`);let fd;
  try{
   fd=fs.openSync(temporary,'wx',0o600);fs.writeFileSync(fd,JSON.stringify({version:1,pending:record})+'\n','utf8');fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
   fs.renameSync(temporary,filename);
   // Windows does not support directory fsync through Node. File data is flushed
   // before atomic replacement; OS/storage power-loss guarantees still apply.
   if(process.platform!=='win32'){const dirfd=fs.openSync(directory,'r');try{fs.fsyncSync(dirfd)}finally{fs.closeSync(dirfd)}}
   pending=record;
  }catch{failed=true;throw Error('journal_unavailable')}
  finally{if(fd!==undefined)try{fs.closeSync(fd)}catch{}try{fs.unlinkSync(temporary)}catch{}}
 };
 try{
  fs.mkdirSync(directory,{recursive:true,mode:0o700});const info=fs.lstatSync(directory);if(!info.isDirectory()||info.isSymbolicLink())throw Error('journal_unavailable');
  try{
   const info=fs.lstatSync(filename);if(!info.isFile()||info.isSymbolicLink()||info.size>1024)throw Error('journal_unavailable');
   const value=JSON.parse(fs.readFileSync(filename,'utf8'));
   if(!exact(value,['version','pending'])||value.version!==1||(value.pending!==null&&!valid(value.pending)))throw Error('journal_unavailable');
   pending=value.pending;
  }catch(error){if(error.code!=='ENOENT')throw error;write(null)}
 }catch{closed=true;try{release()}catch{}throw Error('journal_unavailable')}
 return Object.freeze({
  read(){available();return pending?{...pending}:null},
  begin(input){available();if(!exact(input,['kind','actorId','sessionId'])||!['login','refresh'].includes(input.kind)||(pending&&!(input.kind==='refresh'&&uuid(input.actorId)&&pending.actorId===input.actorId&&pending.sessionId===input.sessionId)))throw Error('journal_unavailable');const record={operationId:randomUUID(),kind:input.kind,actorId:input.actorId,sessionId:input.sessionId};if(!valid(record))throw Error('invalid_journal_record');write(record);return record.operationId},
  identify(operationId,identity){available();if(!pending||pending.operationId!==operationId||!exact(identity,['actorId','sessionId'])||!uuid(identity.actorId)||!uuid(identity.sessionId))throw Error('journal_unavailable');if(pending.actorId!==null&&(pending.actorId!==identity.actorId||pending.sessionId!==identity.sessionId))throw Error('journal_unavailable');write({...pending,...identity,kind:'active'});return true},
  clear(operationId){available();if(!pending||pending.operationId!==operationId)throw Error('journal_unavailable');write(null);return true},
  close(){if(closed)return;closed=true;release()},
 });
}
module.exports={createFileSessionJournal};
