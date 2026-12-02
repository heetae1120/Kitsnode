'use strict';
const {createHash}=require('node:crypto');
const {validGenerateInput,validatePerformanceReport,renderPerformanceReportHtml}=require('./performance-report-schema.cjs');
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const validSession=(value,time)=>uuid(value?.actorId)&&uuid(value?.sessionId)&&typeof value?.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(value.token)&&Number.isSafeInteger(value.expiresAtMs)&&Number.isSafeInteger(time)&&value.expiresAtMs>time;
const sameSession=(a,b)=>a&&b&&['actorId','sessionId','token','expiresAtMs'].every(key=>a[key]===b[key]);
const tokenDigest=value=>createHash('sha256').update(value).digest('hex');
async function boundedJson(response,limit){
 if(response?.status!==200)throw Object.assign(Error('unavailable'),{reportReason:({401:'signed_out',403:'access_denied',429:'rate_limited',504:'timeout',408:'cancelled'})[response?.status]});
 if(!response.body?.getReader)throw Error('unavailable');
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw Error('unavailable');chunks.push(value);}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
 finally{try{await reader.cancel();}catch{}reader.releaseLock();}
}
/** Auth/session proofs and offline HTML stay in main. Renderer chooses only a
 * validated target/period and explicitly requests a native save by report ID.
 * Each write authorization revalidates the current server-owned target scope;
 * it never refetches performance statistics or treats the hash as authority. */
function installPerformanceReportBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,exportReport,
 serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now}={}){
 if(enabled!==true)return()=>{};
 if(typeof ipcMain?.handle!=='function'||typeof ipcMain?.removeHandler!=='function'||!webContents||![getSession,subscribeSession,transport,exportReport,now].every(value=>typeof value==='function'))throw Error('invalid_configuration');
 for(const origin of [serverOrigin,requestOrigin]){let value;try{value=new URL(origin);}catch{throw Error('invalid_configuration');}if(value.protocol!=='https:'||value.origin!==origin||value.username||value.password)throw Error('invalid_configuration');}
 let active=true,epoch=0,serial=0,proof=null,saving=false,lastSessionKey;const controllers=new Set(),channels=[];
 const abortRequests=()=>{for(const controller of controllers)controller.abort();controllers.clear();};
 const invalidate=()=>{epoch++;serial++;proof=null;lastSessionKey=undefined;abortRequests();};
 const unsubscribe=subscribeSession(invalidate);if(typeof unsubscribe!=='function')throw Error('invalid_configuration');
 const senderOK=event=>{try{return active&&event?.sender===webContents&&event.senderFrame===webContents.mainFrame&&event.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();}catch{return false;}};
 const unavailable=()=>({status:'unavailable'});
 const currentTime=()=>{try{const value=now();return Number.isSafeInteger(value)&&value>=0?value:null;}catch{return null;}};
 const recognize=session=>{const key=`${session.actorId}:${session.sessionId}:${tokenDigest(session.token)}:${session.expiresAtMs}`;if(lastSessionKey!==undefined&&lastSessionKey!==key)invalidate();lastSessionKey=key;};
 async function request(session,pathname,body,limit){
  const text=JSON.stringify(body);if(Buffer.byteLength(text)>2048)throw Error('unavailable');
  const controller=new AbortController();controllers.add(controller);
  try{return await boundedJson(await transport(serverOrigin+pathname,{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${session.token}`,'content-type':'application/json'},body:text,redirect:'error',credentials:'omit',cache:'no-store',signal:pathname==='/api/admin/performance-report'?controller.signal:AbortSignal.any([controller.signal,AbortSignal.timeout(45000)])}),limit);}
  finally{controllers.delete(controller);}
 }
 const eligible=(event,item)=>senderOK(event)&&proof===item&&epoch===item.epoch&&serial===item.serial;
 async function sessionFor(event,item){
  if(!eligible(event,item))return null;const current=await getSession();if(!validSession(current,currentTime())){invalidate();return null;}
  recognize(current);if(!eligible(event,item)||current.actorId!==item.actorId||current.sessionId!==item.sessionId||current.expiresAtMs!==item.expiresAtMs||tokenDigest(current.token)!==item.tokenDigest)return null;
  return {actorId:current.actorId,sessionId:current.sessionId,token:current.token,expiresAtMs:current.expiresAtMs};
 }
 const generate=async(event,...args)=>{
  if(!senderOK(event)||args.length!==1)return unavailable();let input;try{input=structuredClone(args[0]);}catch{return unavailable();}if(!validGenerateInput(input))return unavailable();
  proof=null;serial++;abortRequests();const ticket=epoch,generation=serial;
  try{
   const current=await getSession();if(!validSession(current,currentTime())||!senderOK(event)){invalidate();return unavailable();}
   const session={actorId:current.actorId,sessionId:current.sessionId,token:current.token,expiresAtMs:current.expiresAtMs};recognize(session);if(ticket!==epoch||generation!==serial)return unavailable();
   const data=await request(session,'/api/admin/performance-report',{action:'generate',...input,format:'html'},262144),after=await getSession();
   if(!senderOK(event)||ticket!==epoch||generation!==serial||!validSession(after,currentTime())||!sameSession(after,session))return unavailable();
   // The total JSON response remains capped at 256 KiB; HTML at 192 KiB.
   if(!exact(data,['ok','status','report','html'])||data.ok!==true||!['partial','observed','no_data'].includes(data.status)||typeof data.html!=='string'||Buffer.byteLength(data.html)>196608||!validatePerformanceReport(data.report,input,data.status))return unavailable();
   const time=currentTime();if(time===null||data.report.generatedAtMs>time+60000||data.report.generatedAtMs<time-120000)return unavailable();
   const html=renderPerformanceReportHtml(data.report);if(data.html!==html)return unavailable();
   proof={epoch:ticket,serial:generation,actorId:session.actorId,sessionId:session.sessionId,expiresAtMs:session.expiresAtMs,tokenDigest:tokenDigest(session.token),reportId:data.report.id,connectionId:input.connectionId,productId:input.productId,bindingFingerprint:data.report.scope.bindingFingerprint,html};
   return {status:'ready',actorId:session.actorId,sessionId:session.sessionId,connectionId:input.connectionId,productId:input.productId,reportId:data.report.id,reportStatus:data.status,report:structuredClone(data.report)};
  }catch(error){return ['signed_out','access_denied','rate_limited','timeout','cancelled'].includes(error?.reportReason)?{status:'unavailable',reason:error.reportReason}:unavailable();}
 };
 const save=async(event,...args)=>{
  if(!senderOK(event)||args.length!==1||!exact(args[0],['reportId'])||!digest(args[0].reportId)||saving||!proof||proof.reportId!==args[0].reportId)return unavailable();
  const item=proof;let authorized=false,authorizing=false;saving=true;
  try{
   if(!await sessionFor(event,item))return unavailable();
   const authorize=async()=>{
    authorized=false;if(authorizing||!eligible(event,item))return false;authorizing=true;
    try{
     const session=await sessionFor(event,item);if(!session)return false;
     const data=await request(session,'/api/admin/performance-report-verify',{action:'verify',connectionId:item.connectionId,productId:item.productId,bindingFingerprint:item.bindingFingerprint,reportId:item.reportId},2048),after=await getSession();
     const valid=eligible(event,item)&&validSession(after,currentTime())&&sameSession(after,session)&&exact(data,['ok','scopeValid','bindingFingerprint'])&&data.ok===true&&data.scopeValid===true&&data.bindingFingerprint===item.bindingFingerprint;
     authorized=valid;return valid;
    }catch{authorized=false;return false;}finally{authorizing=false;}
   };
   const result=await exportReport({html:item.html,reportId:item.reportId,authorize});
   if(!await sessionFor(event,item))return unavailable();
   if(exact(result,['status'])&&result.status==='cancelled')return {status:'cancelled'};
   return exact(result,['status'])&&result.status==='saved'&&authorized?{status:'saved'}:unavailable();
  }catch{return unavailable();}finally{saving=false;}
 };
 try{for(const [channel,handler]of [['performance-report:generate',generate],['performance-report:save',save]]){ipcMain.handle(channel,handler);channels.push(channel);}}
 catch(error){active=false;invalidate();try{unsubscribe();}catch{}for(const channel of channels)ipcMain.removeHandler(channel);throw error;}
 return()=>{if(!active)return;active=false;invalidate();try{unsubscribe();}catch{}for(const channel of channels)ipcMain.removeHandler(channel);};
}
module.exports={installPerformanceReportBridge};
