'use strict';
// Local authenticated request queue. Reuses the native generation, validation,
// two scope checks and atomic export; never exposes credentials or ad writes.
const fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID,createHmac,createHash,timingSafeEqual}=require('node:crypto');
const {installPerformanceReportBridge}=require('./performance-report-bridge.cjs');
const {createNativePerformanceReportExport}=require('./performance-report-export.cjs');
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(x);
const sign=(key,text)=>createHmac('sha256',Buffer.from(key,'hex')).update(text).digest('hex');
async function regular(file,limit){const s=await fs.lstat(file);if(!s.isFile()||s.isSymbolicLink()||s.size>limit)throw Error('invalid_file');return fs.readFile(file);}
async function directory(root){const s=await fs.lstat(root);if(!s.isDirectory()||s.isSymbolicLink()||path.resolve(await fs.realpath(root)).toLowerCase()!==path.resolve(root).toLowerCase())throw Error('invalid_directory');}
function createRuiPerformanceHost({configPath,ownerWindow,...options}){
 let stopped=false,busy=false,timer,activeRequest,config;
 // Send only the fixed failure category, timestamp and an opaque event ID.
 // A normal sign-out or a refresh in progress is not a session incident.
 let incident=null,recoverySince=null,lastPublished=null;
 const unsubscribe=options.subscribeSession?.(event=>{
  if(event?.kind==='refresh_failed'&&!incident){
   incident={eventId:randomUUID(),occurredAt:Date.now(),reason:'refresh_failed'};
  }
 });
 async function publishSessionStatus(authenticated){
  const now=Date.now();
  if(!authenticated&&options.recoveryStatus?.().status==='recovery_required'){
   recoverySince??=now;
   if(!incident&&now-recoverySince>=30000){
    incident={eventId:randomUUID(),occurredAt:recoverySince,reason:'recovery_required'};
   }
  }else recoverySince=null;
  if(!incident)return;
  const state=authenticated?'restored':'pending';
  const fingerprint=incident.eventId+':'+state;
  if(fingerprint!==lastPublished){
   const payload=JSON.stringify({version:1,...incident,state,observedAt:now});
   const target=path.join(config.queueRoot,'session-alert.json');
   const temporary=target+'.'+randomUUID()+'.tmp';
   try{
    await fs.writeFile(temporary,JSON.stringify({payload,mac:sign(config.key,payload)}),{flag:'wx',mode:0o600});
    await fs.rename(temporary,target);
    lastPublished=fingerprint;
   }finally{await fs.unlink(temporary).catch(()=>{});}
  }
  if(authenticated)incident=null;
 }
 const handlers=new Map();
 const exporter=createNativePerformanceReportExport({enabled:true,ownerWindow,dialog:{showSaveDialog:async()=>{
  if(!activeRequest||stopped||activeRequest.expiresAt<Date.now())return {canceled:true};
  await directory(config.queueRoot);
  return {canceled:false,filePath:path.join(config.queueRoot,activeRequest.id+'.html')};
 }}});
 const dispose=installPerformanceReportBridge({...options,enabled:true,ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},exportReport:exporter});
 const event=()=>({sender:options.webContents,senderFrame:options.webContents.mainFrame});
 async function runOnce(){
  if(stopped||busy)return;busy=true;
  try{
   config=JSON.parse((await regular(configPath,8192)).toString('utf8'));
   if(config.version!==1||!uuid(config.actorId)||!/^[a-f0-9]{64}$/.test(config.key)||!path.isAbsolute(config.queueRoot))throw Error('invalid_config');
   await directory(config.queueRoot);
   const identity=await options.getSession();
   await fs.writeFile(path.join(config.queueRoot,'host.json'),JSON.stringify({checkedAt:Date.now(),authenticated:identity?.actorId===config.actorId,actorId:identity?.actorId??null,sessionId:identity?.sessionId??null}));
   try{await publishSessionStatus(identity?.actorId===config.actorId);}
   catch{/* A reporting failure must never block existing requests. */}
   const names=(await fs.readdir(config.queueRoot)).filter(n=>/^[a-f0-9-]{36}\.request\.json$/.test(n)).sort();
   if(names.length>100)throw Error('request_limit');
   for(const name of names){
    const id=name.slice(0,36),resultPath=path.join(config.queueRoot,id+'.response.json');
    try{await fs.lstat(resultPath);continue;}catch(e){if(e.code!=='ENOENT')throw e;}
    const envelope=JSON.parse((await regular(path.join(config.queueRoot,name),8192)).toString('utf8'));
    if(typeof envelope.payload!=='string'||!/^[a-f0-9]{64}$/.test(envelope.mac)||!timingSafeEqual(Buffer.from(envelope.mac,'hex'),Buffer.from(sign(config.key,envelope.payload),'hex')))continue;
    const request=JSON.parse(envelope.payload);
    if(Object.keys(request).sort().join(',')!=='actorId,connectionId,createdAt,expiresAt,id,productId,since,until'||request.id!==id||!uuid(id)||request.actorId!==config.actorId||!uuid(request.connectionId)||!Number.isSafeInteger(request.createdAt)||!Number.isSafeInteger(request.expiresAt)||request.expiresAt-request.createdAt>600000||request.createdAt>Date.now()+10000||request.expiresAt<Date.now())continue;
    const session=await options.getSession();
    if(session?.actorId!==config.actorId)continue;
    // Persist consumption before touching an external provider. Interrupted
    // generation becomes uncertain rather than silently repeating API work.
    await fs.writeFile(resultPath,JSON.stringify({state:'running',id}),{flag:'wx',mode:0o600});
    let result={state:'unavailable',id};activeRequest=request;
    try{
     const input=Object.fromEntries(['connectionId','productId','since','until'].map(k=>[k,request[k]]));
     const made=await handlers.get('performance-report:generate')(event(),input);
     if(made.status!=='ready'||made.actorId!==config.actorId||made.sessionId!==session.sessionId)throw Error('generation_unavailable');
     if(stopped||request.expiresAt<Date.now())throw Error('expired');
     const saved=await handlers.get('performance-report:save')(event(),{reportId:made.reportId});
     if(saved.status!=='saved')throw Error('export_unavailable');
     const bytes=await regular(path.join(config.queueRoot,id+'.html'),2097152);
     const rows=made.report.daily?.rows??[];
     result={state:'ready',id,actorId:made.actorId,sessionId:made.sessionId,...input,reportId:made.reportId,generatedAtMs:made.report.generatedAtMs,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,days:rows.map(r=>({date:r.date,status:r.status}))};
    }catch{result={state:'unavailable',id};}finally{activeRequest=null;}
    const payload=JSON.stringify(result),output={payload,mac:sign(config.key,payload)};
    await fs.writeFile(resultPath+'.tmp',JSON.stringify(output),{mode:0o600});await fs.rename(resultPath+'.tmp',resultPath);
    await fs.rename(path.join(config.queueRoot,name),path.join(config.queueRoot,id+'.consumed.json'));
    break;
   }
  }catch{/* Disabled/missing configuration must never affect normal advertising. */}
  finally{busy=false;}
 }
 return {runOnce,start(){timer=setInterval(()=>void runOnce(),3000);timer.unref?.();void runOnce();},stop(){stopped=true;clearInterval(timer);unsubscribe?.();dispose();}};
}
module.exports={createRuiPerformanceHost,sign};
