'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
async function directory(target){
 const absolute=path.resolve(target),root=path.parse(absolute).root;let cursor=root;
 for(const part of absolute.slice(root.length).split(path.sep).filter(Boolean)){
  cursor=path.join(cursor,part);let s;try{s=await fs.lstat(cursor);}catch(e){if(e.code!=='ENOENT')throw e;await fs.mkdir(cursor,{mode:0o700});s=await fs.lstat(cursor);}
  if(!s.isDirectory()||s.isSymbolicLink()||!same(await fs.realpath(cursor),cursor))throw Error('unsafe_schedule_path');
 }
 return absolute;
}
/** Intent/step journal only. It stores no credentials and confers no server
 * authority. Every restored record still needs fresh authenticated checks. */
function createAdvertisingScheduleJournal({root,validate,now=Date.now}={}){
 if(typeof root!=='string'||!path.isAbsolute(root)||path.resolve(root)===path.parse(path.resolve(root)).root||typeof validate!=='function')throw TypeError('invalid_schedule_journal');
 const pending=new Set();
 async function actorFolder(actorId){if(!uuid(actorId))throw Error('invalid_actor');await directory(root);return directory(path.join(root,actorId));}
 async function folder(actorId,connectionId){if(!uuid(connectionId))throw Error('invalid_connection');return directory(path.join(await actorFolder(actorId),'업체-'+connectionId,'실행기록','광고일정'));}
 async function target(actorId,connectionId,armId){if(!uuid(armId))throw Error('invalid_arm');const dir=await folder(actorId,connectionId),file=path.join(dir,armId+'.json');try{const s=await fs.lstat(file);if(!s.isFile()||s.isSymbolicLink()||!same(await fs.realpath(file),file))throw Error('unsafe_schedule_file');}catch(e){if(e.code!=='ENOENT')throw e;}return file;}
 async function read(file,actorId,connectionId){const handle=await fs.open(file,'r');try{const s=await handle.stat();if(!s.isFile()||s.size>32768)throw Error('invalid_schedule_file');const value=JSON.parse(await handle.readFile('utf8'));if(!validate(value)||value.actorId!==actorId||value.scope.connectionId!==connectionId||path.basename(file)!==value.armId+'.json')throw Error('invalid_schedule_record');return value;}finally{await handle.close();}}
 return Object.freeze({
  async load(actorId){const actors=await actorFolder(actorId),companies=(await fs.readdir(actors)).filter(n=>n.startsWith('업체-'));if(companies.length>100)throw Error('schedule_capacity');const records=[];for(const company of companies){const connectionId=company.slice(3);if(!uuid(connectionId))throw Error('invalid_schedule_company');const dir=await folder(actorId,connectionId),names=await fs.readdir(dir);if(records.length+names.length>1001)throw Error('schedule_capacity');for(const name of names){if(name==='이력'){await directory(path.join(dir,name));continue;}if(!/^[0-9a-f-]{36}\.json$/i.test(name)){if(/\.tmp$/.test(name))throw Error('interrupted_schedule_write');throw Error('unexpected_schedule_file');}const armId=name.slice(0,-5),file=await target(actorId,connectionId,armId);records.push(await read(file,actorId,connectionId));}}return records;},
  async save(submitted,{expectedPreviousSessionId,recoveredEnd}={}){
   if(expectedPreviousSessionId!==undefined&&!uuid(expectedPreviousSessionId))throw Error('invalid_session_rebind');
   if(recoveredEnd!==undefined&&recoveredEnd!==true)throw Error('invalid_recovered_end');
   const record=structuredClone(submitted);if(!validate(record))throw Error('invalid_schedule_record');const key=record.actorId+':'+record.armId;if(pending.has(key))throw Error('schedule_write_busy');pending.add(key);let temporary,handle;
   try{const file=await target(record.actorId,record.scope.connectionId,record.armId);let old=null;try{old=await read(file,record.actorId,record.scope.connectionId);}catch(e){if(e.code!=='ENOENT')throw e;}
    const rebind=expectedPreviousSessionId!==undefined;
    if(recoveredEnd){
     const t=now(),d=new Date(t+32400000),date=d.toISOString().slice(0,10),w=old?.windows?.[0],midnight=Date.parse(date+'T00:00:00Z')-32400000;
     const immutable=old&&Object.keys(old).filter(k=>!['sessionId','phase','reason','updatedAtMs'].includes(k));
     if(!rebind||!old||old.sessionId!==expectedPreviousSessionId||!((old.phase==='disarmed'&&old.reason==='control_changed')||(old.phase==='hold'&&old.reason==='control_unavailable'))||old.pendingOperationId!==null||record.phase!=='off_confirmed'||record.reason!==null||record.pendingOperationId!==null||old.schedule.mode!=='dated'||old.schedule.endAction!=='stop_ad'||old.windows.length!==1||date!==old.schedule.endDate||date<old.schedule.startDate||w.day!==(d.getUTCDay()+6)%7||t<midnight+w.endMinute*60000||!Number.isSafeInteger(t)||record.updatedAtMs>t||t-record.updatedAtMs>30000||Object.keys(record).length!==Object.keys(old).length||immutable.some(k=>JSON.stringify(old[k])!==JSON.stringify(record[k])))throw Error('schedule_record_conflict');
    }
    if(rebind&&!recoveredEnd&&(!old||old.sessionId!==expectedPreviousSessionId||old.pendingOperationId||old.phase==='disarmed'||old.phase.endsWith('_sending')||old.phase==='hold'&&!['session_changed','profile_unavailable','control_unavailable','group_unavailable','campaign_unavailable','unavailable'].includes(old.reason)||record.pendingOperationId!==null||record.reason!==null||!['running','stopped','off_confirmed'].includes(record.phase)||!['ruleId','ruleVersion','controlVersion','settingsFingerprint'].every(k=>old[k]===record[k])||JSON.stringify(old.windows)!==JSON.stringify(record.windows)||JSON.stringify(old.schedule)!==JSON.stringify(record.schedule)))throw Error('schedule_record_conflict');
    if(old&&(record.updatedAtMs<old.updatedAtMs||['actorId',...(rebind?[]:['sessionId']),'armId','profileId','profileRevision','profileFingerprint','armedAtMs'].some(k=>record[k]!==old[k])||JSON.stringify(record.scope)!==JSON.stringify(old.scope)))throw Error('schedule_record_conflict');
    const bytes=JSON.stringify(record,null,2)+'\n';temporary=file+'.'+randomUUID()+'.tmp';handle=await fs.open(temporary,'wx',0o600);await handle.writeFile(bytes);await handle.sync();await handle.close();handle=null;await target(record.actorId,record.scope.connectionId,record.armId);await fs.rename(temporary,file);temporary=null;
    // Keep the durable no-replay state first. A failed history write must stop
    // the host before any remote mutation, rather than erase that intent.
    const day=new Date(record.updatedAtMs+32400000).toISOString().slice(0,10),history=await directory(path.join(path.dirname(file),'이력',day));handle=await fs.open(path.join(history,record.updatedAtMs+'-'+randomUUID()+'.json'),'wx',0o600);await handle.writeFile(bytes);await handle.sync();await handle.close();handle=null;return {ok:true};
   }finally{await handle?.close();if(temporary)await fs.unlink(temporary).catch(()=>{});pending.delete(key);}
  }
 });
}
module.exports={createAdvertisingScheduleJournal,directory};
