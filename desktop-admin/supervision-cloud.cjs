'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(x);
const documentKey=x=>typeof x==='string'&&/^(업체정보\.json|설정\/저장설정\.json|운영일정\/시간표\.json|보고서\/\d{4}-\d{2}-\d{2}\.(json|md)|실행기록\/\d{4}-\d{2}-\d{2}(-\d{1,16}-[a-f0-9-]{36})?\.json|실행기록\/노출관측\/\d{4}-\d{2}-\d{2}-[a-f0-9-]{36}\.json)$/.test(x);
const digest=x=>createHash('sha256').update(x).digest('hex');
function createSupervisionCloud({getSession,transport,serverOrigin,requestOrigin,producerFilename,now=Date.now}){
 for(const origin of [serverOrigin,requestOrigin]){const u=new URL(origin);if(u.protocol!=='https:'||u.origin!==origin)throw Error('invalid_origin');}
 const saved=new Map(),queues=new Map(),outboxes=new Map();let producerPromise,state='idle',lastSavedAtMs=null,enabledActor=null,startedAtMs=now(),settingsLoaded=false;
 const stamp=s=>s&&[s.actorId,s.sessionId,s.token,s.expiresAtMs].join(':');
 const valid=s=>uuid(s?.actorId)&&uuid(s?.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token)&&Number.isSafeInteger(s.expiresAtMs)&&s.expiresAtMs>now();
 async function initialize(){if(settingsLoaded)return;try{const info=await fs.lstat(producerFilename+'.sharing.json');if(!info.isFile()||info.isSymbolicLink()||info.size>256)throw Error('invalid_settings');const x=JSON.parse(await fs.readFile(producerFilename+'.sharing.json','utf8'));if(x.enabled===true&&uuid(x.actorId))enabledActor=x.actorId;}catch(e){if(e.code!=='ENOENT')throw e;}settingsLoaded=true;}
 async function enable(){const s=await getSession();if(!valid(s))throw Error('session_changed');await producer();const temp=producerFilename+'.sharing.'+randomUUID()+'.tmp';try{await fs.writeFile(temp,JSON.stringify({enabled:true,actorId:s.actorId}),{flag:'wx',mode:0o600});if(stamp(await getSession())!==stamp(s))throw Error('session_changed');await fs.rename(temp,producerFilename+'.sharing.json');enabledActor=s.actorId;settingsLoaded=true;startedAtMs=now();state='idle';}finally{await fs.rm(temp,{force:true}).catch(()=>{});}}
 async function producer(){return producerPromise??=(async()=>{await fs.mkdir(path.dirname(producerFilename),{recursive:true});try{await fs.writeFile(producerFilename,randomUUID(),{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;}const info=await fs.lstat(producerFilename);if(!info.isFile()||info.isSymbolicLink()||info.size>40)throw Error('invalid_producer');const id=(await fs.readFile(producerFilename,'utf8')).trim();if(!uuid(id))throw Error('invalid_producer');return id;})();}
 async function request(input,expected){
  const s=await getSession();if(!valid(s)||expected&&stamp(s)!==stamp(expected))throw Error('session_changed');const initial={...s};
  const response=await transport(serverOrigin+'/api/autobid-supervision-documents',{method:'POST',headers:{origin:requestOrigin,authorization:'Bearer '+s.token,'content-type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(30000),redirect:'error',credentials:'omit',cache:'no-store'});
  if(response.status!==200)throw Error('cloud_unavailable');let size=0,chunks=[];for await(const chunk of response.body){size+=chunk.length;if(size>6000000)throw Error('response_too_large');chunks.push(chunk);}const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))),after=await getSession();
  if(!valid(after)||stamp(after)!==stamp(initial)||value?.ok!==true||!uuid(value.generation))throw Error('session_changed');return value;
 }
 function sync({session,connectionId,documents=[]}){
  if(!uuid(session?.actorId)||!uuid(connectionId)||!Array.isArray(documents)||documents.length>16||documents.some(d=>!documentKey(d.key)||typeof d.content!=='string'||Buffer.byteLength(d.content)>4194304))return Promise.resolve(false);
  documents=structuredClone(documents);session={...session};const queueKey=session.actorId+':'+connectionId;
  const job=(queues.get(queueKey)??Promise.resolve()).catch(()=>{}).then(async()=>{
   if(!valid(session)||stamp(await getSession())!==stamp(session))throw Error('session_changed');
   await initialize();if(enabledActor!==session.actorId){state='verification';return true;}state='saving';
   const source=await producer(),filename=producerFilename+'.outbox-'+session.actorId+'-'+connectionId+'.json';
   let envelope=outboxes.get(queueKey);
   if(!envelope){
    envelope={generation:null,documents:[]};
    try{const info=await fs.lstat(filename);if(!info.isFile()||info.isSymbolicLink()||info.size>16000000)throw Error('invalid_outbox');envelope=JSON.parse(await fs.readFile(filename,'utf8'));}
    catch(e){if(e.code!=='ENOENT')throw e;}
    if(!(envelope.generation===null||uuid(envelope.generation))||!Array.isArray(envelope.documents)||envelope.documents.length>1000||envelope.documents.some(d=>!documentKey(d.key)||typeof d.content!=='string'||Buffer.byteLength(d.content)>4194304))throw Error('invalid_outbox');
    outboxes.set(queueKey,envelope);
   }
   const pending=new Map(envelope.documents.map(d=>[d.key,d]));for(const d of documents)pending.set(d.key,d);envelope.documents=[...pending.values()];
   const persist=async()=>{
    const data=JSON.stringify(envelope);if(envelope.documents.length>1000||Buffer.byteLength(data)>16000000)throw Error('outbox_full');
    const temp=filename+'.'+randomUUID()+'.tmp';try{await fs.writeFile(temp,data,{flag:'wx',mode:0o600});await fs.rename(temp,filename);}finally{await fs.rm(temp,{force:true}).catch(()=>{});}
   };
   // Durable retry state is written before touching the network. Existing PC
   // history is never scanned or imported, including after an offline restart.
   await persist();const generation=(await request({action:'list',connectionId},session)).generation;
   if(envelope.generation!==null&&envelope.generation!==generation){
    await fs.rename(filename,filename+'.superseded-'+envelope.generation+'-'+randomUUID());
    // Permission renewal cannot silently move old observations to a new grant.
    envelope.documents=documents;
   }
   envelope.generation=generation;await persist();let batch=[],bytes=0;
   const flush=async()=>{
    if(!batch.length)return;
    const result=await request({action:'push',connectionId,generation,producerId:source,documents:batch},session);if(result.generation!==generation)throw Error('generation_changed');
    const sent=new Set(batch.map(d=>d.key));for(const d of batch)saved.set(queueKey+':'+generation+':'+d.key,digest(d.content));envelope.documents=envelope.documents.filter(d=>!sent.has(d.key));await persist();batch=[];bytes=0;
   };
   for(const d of [...envelope.documents]){
    if(saved.get(queueKey+':'+generation+':'+d.key)===digest(d.content)){envelope.documents=envelope.documents.filter(x=>x.key!==d.key);continue;}
    const n=Buffer.byteLength(JSON.stringify(d));if(batch.length===16||bytes+n>4300000)await flush();batch.push(d);bytes+=n;
   }
   await flush();await persist();state='saved';lastSavedAtMs=now();return true;
  }).catch(()=>{state='failed';return false;}).finally(()=>{if(queues.get(queueKey)===job)queues.delete(queueKey);});queues.set(queueKey,job);return job;
 }

 return {sync,request,enable,get startedAtMs(){return startedAtMs;},status:()=>({storage:'supabase',state:enabledActor?state:'verification',enabled:!!enabledActor,lastSavedAtMs})};
}
module.exports={createSupervisionCloud,documentKey};
