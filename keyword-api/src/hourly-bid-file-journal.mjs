import {createHash} from 'node:crypto';
import {lstat,mkdir,open,readFile,rmdir} from 'node:fs/promises';
import {join} from 'node:path';

const digest=s=>createHash('sha256').update(s).digest('hex');
const exists=async path=>{try{await lstat(path);return true}catch(e){if(e.code==='ENOENT')return false;throw e}};
async function appendNew(path,record){
 const file=await open(path,'wx',0o600);
 try{await file.writeFile(JSON.stringify(record)+'\n');await file.sync()}finally{await file.close()}
}
async function syncDir(path){
 const fd=await open(path,'r');
 try{await fd.sync()}finally{await fd.close()}
}

// Linux, single installation, one private persistent directory, not NFS.
// A crash, uncertain outcome or failed audit retains the target lock. Never
// clear it unattended or reuse a spent slot, even across policy revisions.
export function createHourlyBidFileJournal(root){
 if(typeof root!=='string'||!root)throw TypeError('journal_directory_required');
 return {async claim(context){
  const target=join(root,digest(JSON.stringify([context.mode,context.accountId,context.productId])));
  await mkdir(root,{recursive:true,mode:0o700});
  await mkdir(target,{recursive:true,mode:0o700});
  await syncDir(root);
  const lock=join(target,'processing');
  try{await mkdir(lock,{mode:0o700})}catch(e){if(e.code==='EEXIST')return {status:'locked'};throw e}
  await syncDir(target);
  const key=join(target,String(context.slotStartMs)),begin=key+'.start.json',done=key+'.result.json';
  if(await exists(begin)){
   if(!(await exists(done)))return {status:'locked'};
   const record=JSON.parse(await readFile(done,'utf8'));
   if(!['blocked','skipped','unchanged','shadow_only','applied'].includes(record.status))return {status:'locked'};
   await rmdir(lock);await syncDir(target);return {status:'duplicate'};
  }
  await appendNew(begin,context);
  await syncDir(target);
  let finished=false;
  return {status:'claimed',async finish(result){
   if(finished)throw Error('already_finished');
   finished=true;await appendNew(done,result);await syncDir(target);
   if(result.status!=='needs_review'){await rmdir(lock);await syncDir(target)}
  }};
 }};
}
