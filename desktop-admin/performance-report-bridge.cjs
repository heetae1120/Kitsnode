'use strict';
const {createHash}=require('node:crypto');
const {scheduledReportSlots,summarizeScheduledSlots}=require('./scheduled-report.cjs');
const {renderPortfolioSection}=require('./portfolio-report.cjs');
const {validGenerateInput,validatePerformanceReport,renderPerformanceReportHtml}=require('./performance-report-schema.cjs');
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const validSession=(value,time)=>uuid(value?.actorId)&&uuid(value?.sessionId)&&typeof value?.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(value.token)&&Number.isSafeInteger(value.expiresAtMs)&&Number.isSafeInteger(time)&&value.expiresAtMs>time;
const sameSession=(a,b)=>a&&b&&['actorId','sessionId','token','expiresAtMs'].every(key=>a[key]===b[key]);
const tokenDigest=value=>createHash('sha256').update(value).digest('hex');
async function boundedJson(response,limit,signal){
 if(response?.status!==200)throw Object.assign(Error('unavailable'),{reportReason:({401:'signed_out',403:'access_denied',429:'rate_limited',504:'timeout',408:'cancelled'})[response?.status]});
 if(!response.body?.getReader)throw Error('unavailable');
 const reader=response.body.getReader(),chunks=[];let size=0;const cancel=()=>{try{Promise.resolve(reader.cancel()).catch(()=>{});}catch{}};signal?.addEventListener('abort',cancel,{once:true});
 try{for(;;){if(signal?.aborted)throw Error('cancelled');const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw Error('unavailable');chunks.push(value);}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
 finally{signal?.removeEventListener('abort',cancel);cancel();try{reader.releaseLock();}catch{}}
}
/** Auth/session proofs and offline HTML stay in main. Renderer chooses only a
 * validated target/period and explicitly requests a native save by report ID.
 * Each write authorization revalidates the current server-owned target scope;
 * it never refetches performance statistics or treats the hash as authority. */
function installPerformanceReportBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,exportReport,readPortfolio,readScheduleRecords,
 serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now,verifyTimeoutMs=45000}={}){
 if(enabled!==true)return()=>{};
 if(typeof ipcMain?.handle!=='function'||typeof ipcMain?.removeHandler!=='function'||!webContents||![getSession,subscribeSession,transport,exportReport,now].every(value=>typeof value==='function'))throw Error('invalid_configuration');
 if(!Number.isSafeInteger(verifyTimeoutMs)||verifyTimeoutMs<1||verifyTimeoutMs>45000)throw Error('invalid_configuration');
 for(const origin of [serverOrigin,requestOrigin]){let value;try{value=new URL(origin);}catch{throw Error('invalid_configuration');}if(value.protocol!=='https:'||value.origin!==origin||value.username||value.password)throw Error('invalid_configuration');}
 let active=true,epoch=0,serial=0,proof=null,saving=false,lastSessionKey,refreshing=null,refreshVersion=0;const controllers=new Set(),channels=[];
 const abortRequests=()=>{for(const controller of controllers)controller.abort();controllers.clear();};
 const invalidate=()=>{epoch++;serial++;proof=null;lastSessionKey=undefined;refreshing=null;abortRequests();};
 const unsubscribe=subscribeSession(event=>{
  if(proof&&event?.kind==='refresh_started'&&event.actorId===proof.actorId&&event.sessionId===proof.sessionId&&!refreshing){refreshing={actorId:event.actorId,sessionId:event.sessionId};abortRequests();return;}
  if(proof&&refreshing&&event?.kind==='refresh_succeeded'&&event.actorId===proof.actorId&&event.sessionId===proof.sessionId&&event.actorId===refreshing.actorId&&event.sessionId===refreshing.sessionId){refreshing=null;refreshVersion++;lastSessionKey=undefined;abortRequests();return;}
  invalidate();
 });if(typeof unsubscribe!=='function')throw Error('invalid_configuration');
 const senderOK=event=>{try{return active&&event?.sender===webContents&&event.senderFrame===webContents.mainFrame&&event.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();}catch{return false;}};
 const unavailable=()=>({status:'unavailable'});
 const currentTime=()=>{try{const value=now();return Number.isSafeInteger(value)&&value>=0?value:null;}catch{return null;}};
 const recognize=session=>{const key=`${session.actorId}:${session.sessionId}:${tokenDigest(session.token)}:${session.expiresAtMs}`;if(lastSessionKey!==undefined&&lastSessionKey!==key)invalidate();lastSessionKey=key;};
 const exportFailure=(stage,reason)=>({status:'unavailable',stage,reason});
 const timed=(work,timeout,onTimeout)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>{onTimeout?.();reject(Object.assign(Error('verification_timeout'),{reportReason:'verification_timeout',reportStage:'verify'}));},timeout);Promise.resolve().then(work).then(v=>{clearTimeout(timer);resolve(v);},error=>{clearTimeout(timer);reject(error);});});
 async function request(session,pathname,body,limit){
  const text=JSON.stringify(body);if(Buffer.byteLength(text)>2048)throw Error('unavailable');
  const controller=new AbortController();controllers.add(controller);
  const work=()=>boundedJsonPromise();
  const boundedJsonPromise=async()=>boundedJson(await transport(serverOrigin+pathname,{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${session.token}`,'content-type':'application/json'},body:text,redirect:'error',credentials:'omit',cache:'no-store',signal:pathname==='/api/admin/performance-report'?controller.signal:AbortSignal.any([controller.signal,AbortSignal.timeout(verifyTimeoutMs)])}),limit,controller.signal);
  try{return pathname==='/api/admin/performance-report'?await work():await timed(work,verifyTimeoutMs,()=>controller.abort());}
  finally{controllers.delete(controller);}
 }
 const eligible=(event,item)=>senderOK(event)&&proof===item&&epoch===item.epoch&&serial===item.serial;
 async function sessionFor(event,item){
  if(!eligible(event,item))throw Object.assign(Error('receipt'),{reportReason:'report_receipt_unavailable',reportStage:'receipt'});
  if(refreshing)throw Object.assign(Error('refresh'),{reportReason:'session_refreshing',reportStage:'session'});
  const current=await timed(()=>getSession(),verifyTimeoutMs);
  if(refreshing)throw Object.assign(Error('refresh'),{reportReason:'session_refreshing',reportStage:'session'});
  if(!validSession(current,currentTime())){invalidate();throw Object.assign(Error('session'),{reportReason:'session_unavailable',reportStage:'session'});}
  if(!eligible(event,item)||current.actorId!==item.actorId||current.sessionId!==item.sessionId){invalidate();throw Object.assign(Error('identity'),{reportReason:'session_changed',reportStage:'session'});}
  const changed=current.expiresAtMs!==item.expiresAtMs||tokenDigest(current.token)!==item.tokenDigest;
  if(changed&&refreshVersion<=item.refreshVersion){invalidate();throw Object.assign(Error('credential'),{reportReason:'session_changed',reportStage:'session'});}
  return {actorId:current.actorId,sessionId:current.sessionId,token:current.token,expiresAtMs:current.expiresAtMs};
 }
 const generate=async(event,...args)=>{
  if(!senderOK(event)||args.length!==1)return unavailable();let input;try{input=structuredClone(args[0]);}catch{return unavailable();}const scheduled=input?.timeScope==='scheduled';if(scheduled){const {timeScope,...period}=input;input=period;}if(!validGenerateInput(input))return unavailable();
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
   let scheduledSlots;
   if(scheduled){if(typeof readScheduleRecords!=='function')return {status:'unavailable',reason:'schedule_unavailable'};scheduledSlots=scheduledReportSlots({records:await readScheduleRecords(),actorId:session.actorId,connectionId:input.connectionId,productId:input.productId,report:data.report});if(!scheduledSlots.length)return {status:'unavailable',reason:'schedule_not_found'};if(!senderOK(event)||ticket!==epoch||generation!==serial||!sameSession(await getSession(),session))return unavailable();}
   proof={epoch:ticket,serial:generation,refreshVersion,actorId:session.actorId,sessionId:session.sessionId,expiresAtMs:session.expiresAtMs,tokenDigest:tokenDigest(session.token),reportId:data.report.id,connectionId:input.connectionId,productId:input.productId,bindingFingerprint:data.report.scope.bindingFingerprint,html:scheduled?renderPerformanceReportHtml(data.report,{scheduledSlots}):html,scheduled};
   return {status:'ready',actorId:session.actorId,sessionId:session.sessionId,connectionId:input.connectionId,productId:input.productId,reportId:data.report.id,reportStatus:data.status,report:structuredClone(data.report),...(scheduled?{scheduledSlots,total:summarizeScheduledSlots(scheduledSlots)}:{})};
  }catch(error){return ['signed_out','access_denied','rate_limited','timeout','cancelled'].includes(error?.reportReason)?{status:'unavailable',reason:error.reportReason}:unavailable();}
 };
 const save=async(event,...args)=>{
  if(!senderOK(event)||args.length!==1||!exact(args[0],['reportId'])||!digest(args[0].reportId)||saving)return unavailable();
  if(!proof||proof.reportId!==args[0].reportId)return exportFailure('receipt','report_receipt_unavailable');
  const item=proof;let authorized=false,authorizing=false,failure=null,committed=false;saving=true;
  try{
   await sessionFor(event,item);
   const authorize=async()=>{
    authorized=false;if(authorizing||!eligible(event,item)){failure=exportFailure('receipt','report_receipt_unavailable');return false;}authorizing=true;
    try{
     const session=await sessionFor(event,item),version=refreshVersion;
     const data=await request(session,'/api/admin/performance-report-verify',{action:'verify',connectionId:item.connectionId,productId:item.productId,bindingFingerprint:item.bindingFingerprint,reportId:item.reportId},2048),after=await timed(()=>getSession(),verifyTimeoutMs);
     const valid=eligible(event,item)&&!refreshing&&refreshVersion===version&&validSession(after,currentTime())&&sameSession(after,session)&&exact(data,['ok','scopeValid','bindingFingerprint'])&&data.ok===true&&data.scopeValid===true&&data.bindingFingerprint===item.bindingFingerprint;
     if(!valid){failure=exportFailure('verify','scope_verification_failed');return false;}
     // Only fresh server verification binds the retained receipt to renewed credentials.
     item.tokenDigest=tokenDigest(session.token);item.expiresAtMs=session.expiresAtMs;item.refreshVersion=version;
     authorized=true;return true;
    }catch(error){authorized=false;failure=exportFailure(error?.reportStage??'verify',['verification_timeout','session_changed','session_refreshing','session_unavailable','report_receipt_unavailable'].includes(error?.reportReason)?error.reportReason:'verification_unavailable');return false;}finally{authorizing=false;}
   };
   let html=item.html;
   if(!item.scheduled&&typeof readPortfolio==='function'){
    const snapshot=await readPortfolio(event,{connectionId:item.connectionId});await sessionFor(event,item);
    const bound=snapshot?.status==='ready'&&snapshot.actorId===item.actorId&&snapshot.sessionId===item.sessionId&&snapshot.connectionId===item.connectionId;
    html=html.replace('</body>',renderPortfolioSection(bound?snapshot:null)+'</body>');
   }
   const result=await exportReport({html,reportId:item.reportId,authorize});
   committed=exact(result,['status'])&&result.status==='saved'&&authorized;
   await sessionFor(event,item);
   if(exact(result,['status'])&&result.status==='cancelled')return {status:'cancelled'};
   if(exact(result,['status'])&&result.status==='saved'&&authorized)return {status:'saved'};
   if(failure)return failure;
   if(exact(result,['status','stage','reason'])&&result.status==='unavailable'&&['dialog','path','write','commit','verify','receipt'].includes(result.stage)&&['dialog_unavailable','invalid_destination','file_write_failed','file_commit_failed','destination_changed','scope_verification_failed','export_unconfirmed'].includes(result.reason))return structuredClone(result);
   return exportFailure('commit','export_unconfirmed');
  }catch(error){if(committed)return exportFailure('commit','export_unconfirmed');return exportFailure(error?.reportStage??'commit',['verification_timeout','session_changed','session_refreshing','session_unavailable','report_receipt_unavailable'].includes(error?.reportReason)?error.reportReason:'export_unconfirmed');}finally{saving=false;}
 };

 try{for(const [channel,handler]of [['performance-report:generate',generate],['performance-report:save',save]]){ipcMain.handle(channel,handler);channels.push(channel);}}
 catch(error){active=false;invalidate();try{unsubscribe();}catch{}for(const channel of channels)ipcMain.removeHandler(channel);throw error;}
 return()=>{if(!active)return;active=false;invalidate();try{unsubscribe();}catch{}for(const channel of channels)ipcMain.removeHandler(channel);};
}
module.exports={installPerformanceReportBridge};
