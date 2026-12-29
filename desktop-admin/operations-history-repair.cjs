'use strict';
// Deterministic recovery only; never controls advertising or edits schedules.
const fs=require('node:fs/promises'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const body=x=>Buffer.from(JSON.stringify(x,null,2)+'\n');
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(x);
async function safeDirectory(folder){
 const absolute=path.resolve(folder),parsed=path.parse(absolute);let cursor=parsed.root;
 for(const part of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)){
  cursor=path.join(cursor,part);const stat=await fs.lstat(cursor);
  if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('unsafe_path');
 }
}
async function readBounded(file,max=32000000){
 const stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>max)throw Error('invalid_history_file');
 const handle=await fs.open(file,'r');try{
  const buffer=Buffer.alloc(Math.min(stat.size+1,max+1));let used=0;
  while(used<buffer.length){const {bytesRead}=await handle.read(buffer,used,buffer.length-used,null);if(!bytesRead)break;used+=bytesRead;}
  if(used!==stat.size)throw Error('history_changed');return buffer.subarray(0,used);
 }finally{await handle.close();}
}
async function exactFile(file,bytes){
 try{const h=await fs.open(file,'wx',0o600);try{await h.writeFile(bytes);await h.sync();}finally{await h.close();}}
 catch(error){if(error.code!=='EEXIST')throw error;const prior=await readBounded(file);if(!prior.equals(bytes))throw Error('archive_conflict');}
}
async function repairOperationsHistory({root,actorId,connectionId,date,apply=false,expectedSha256,beforeCommit}={}){
 if(typeof root!=='string'||!path.isAbsolute(root)||!uuid(actorId)||!uuid(connectionId)||!/^\d{4}-\d{2}-\d{2}$/.test(date??'')||typeof apply!=='boolean'||expectedSha256!==undefined&&!/^[a-f0-9]{64}$/.test(expectedSha256))throw Error('invalid_arguments');
 const folder=path.join(root,actorId,'업체-'+connectionId,'실행기록'),file=path.join(folder,date+'.json');await safeDirectory(folder);
 const original=await readBounded(file),originalHash=sha(original);if(expectedSha256&&expectedSha256!==originalHash)throw Error('history_changed');
 const history=JSON.parse(original.toString('utf8'));
 if(history?.schemaVersion!==1||history.actorId!==actorId||history.connectionId!==connectionId||!Array.isArray(history.events)||history.events.length>1000||history.events.some(e=>!e||typeof e!=='object'||Array.isArray(e)))throw Error('history_identity_invalid');
 const receipt={changed:false,applied:false,originalSha256:originalHash,originalBytes:original.length,eventCount:history.events.length,archiveCount:0};
 if(original.length<=3000000||history.events.length<2)return receipt;
 const chunks=[];let chunk={...history,events:[]};
 for(const event of history.events.slice(0,-1)){
  const next={...chunk,events:[...chunk.events,event]};
  if(body(next).length>3000000){if(!chunk.events.length)throw Error('event_too_large');chunks.push(chunk);chunk={...history,events:[event]};if(body(chunk).length>3000000)throw Error('event_too_large');}else chunk=next;
 }
 if(chunk.events.length)chunks.push(chunk);
 const tail={...history,events:history.events.slice(-1)},tailBytes=body(tail);if(tailBytes.length>3000000)throw Error('event_too_large');
 const combined=[...chunks.flatMap(c=>c.events),...tail.events];
 if(sha(JSON.stringify(combined))!==sha(JSON.stringify(history.events)))throw Error('event_preservation_failed');
 Object.assign(receipt,{changed:true,archiveCount:chunks.length,tailSha256:sha(tailBytes),tailBytes:tailBytes.length,eventsSha256:sha(JSON.stringify(combined))});
 if(!apply)return receipt;
 const backup=path.join(folder,'복구백업');try{await fs.mkdir(backup);}catch(e){if(e.code!=='EEXIST')throw e;}await safeDirectory(backup);
 await exactFile(path.join(backup,date+'-'+originalHash+'.json'),original);
 if(sha(await readBounded(file))!==originalHash)throw Error('history_changed');
 for(const archive of chunks)await exactFile(path.join(folder,date+'-'+sha(JSON.stringify(archive))+'.json'),body(archive));
 const temporary=file+'.'+randomUUID()+'.tmp';let exists=false;
 try{
  await exactFile(temporary,tailBytes);exists=true;
  if(beforeCommit)await beforeCommit();
  if(sha(await readBounded(file))!==originalHash)throw Error('history_changed');
  await fs.rename(temporary,file);exists=false;
  if(sha(await readBounded(file))!==receipt.tailSha256)throw Error('tail_verification_failed');
 }finally{if(exists)await fs.unlink(temporary).catch(()=>{});}
 receipt.applied=true;return receipt;
}
module.exports={repairOperationsHistory};
if(require.main===module){
 const args=process.argv.slice(2),options={};
 for(let i=0;i<args.length;i++){if(args[i]==='--apply')options.apply=true;else if(['--root','--actorId','--connectionId','--date','--expectedSha256'].includes(args[i]))options[args[i].slice(2)]=args[++i];else throw Error('invalid_arguments');}
 repairOperationsHistory(options).then(r=>process.stdout.write(JSON.stringify(r)+'\n')).catch(e=>{process.stdout.write(JSON.stringify({ok:false,error:['history_changed','history_identity_invalid','invalid_history_file','archive_conflict','event_too_large'].includes(e.message)?e.message:'repair_failed'})+'\n');process.exitCode=1;});
}
