'use strict';
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000-32400000;
const digits=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
// Protocol constants mirror the server-owned policy, not editable legal terms.
// The far-future storage value represents no program connection expiry.
const standingPolicy=Object.freeze({reference:'program-managed:existing-kitsnode-advertiser',termsVersion:'managed-read-v1',scope:'READ_ONLY',expiresAt:'9999-12-31T23:59:59.999Z'});
function evidence(x,fixed=true){return exact(x,['reference','termsVersion','scope','expiresAt'])&&text(x.reference,500)&&text(x.termsVersion,100)&&text(x.scope,2000)&&(!fixed||x.termsVersion==='managed-read-v1'&&x.scope==='READ_ONLY')&&typeof x.expiresAt==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(x.expiresAt)&&Number.isFinite(Date.parse(x.expiresAt))&&new Date(x.expiresAt).toISOString()===x.expiresAt;}
const writeStandingPolicy=Object.freeze({...standingPolicy,termsVersion:'managed-autobid-standing-v1',scope:'AUTOBID_CONFIGURE_WRITE'});
const isStanding=x=>exact(x,Object.keys(writeStandingPolicy))&&Object.keys(writeStandingPolicy).every(k=>x[k]===writeStandingPolicy[k]);
const writeEvidence=(x,time)=>isStanding(x)||evidence(x,false)&&x.termsVersion==='managed-autobid-v1'&&x.scope==='AUTOBID_CONFIGURE_WRITE'&&Date.parse(x.expiresAt)>time&&Date.parse(x.expiresAt)-time<=86400000;
const reviewFields=['version','mode','connectionId','expectedRevision','customerId','adAccountId','evidence','readAllowed','configureAllowed','writeAllowed','authorityGeneration','registryVersion','connectionGeneration','delegationGeneration','reviewedAtMs','expiresAtMs','reviewDigest'];
function validManagedReview(x,time){
 if(!exact(x,reviewFields)||x.version!==1||!['connect','disconnect','authorize'].includes(x.mode)||!uuid(x.connectionId)||!Number.isSafeInteger(x.expectedRevision)||!digits(x.customerId)||!digits(x.adAccountId)||!evidence(x.evidence,x.mode==='connect')||![x.readAllowed,x.configureAllowed,x.writeAllowed].every(v=>typeof v==='boolean')||(x.mode==='connect'&&(x.readAllowed!==true||x.configureAllowed!==false||x.writeAllowed!==false))||x.mode==='authorize'&&(![x.readAllowed,x.configureAllowed,x.writeAllowed].every(v=>v===true)||!writeEvidence(x.evidence,time)||!isStanding(x.evidence)&&Date.parse(x.evidence.expiresAt)-x.reviewedAtMs>86400000||x.expiresAtMs>Date.parse(x.evidence.expiresAt))||!uuid(x.authorityGeneration)||!(typeof x.registryVersion==='string'&&/^(0|[1-9][0-9]*)$/.test(x.registryVersion))||!stamp(x.reviewedAtMs)||!stamp(x.expiresAtMs)||x.reviewedAtMs>time+1000||x.expiresAtMs<=time||x.expiresAtMs<=x.reviewedAtMs||x.expiresAtMs-x.reviewedAtMs>120000||(x.mode==='connect'&&Date.parse(x.evidence.expiresAt)<=time)||!hash(x.reviewDigest))return false;
 return x.mode==='connect'?x.expectedRevision===0&&x.connectionGeneration===null&&x.delegationGeneration===null:x.expectedRevision>0&&uuid(x.connectionGeneration)&&uuid(x.delegationGeneration);
}
function validManagedInput(x,time){
 if(x?.action==='discover')return exact(x,['action']);
 if(x?.action==='review'&&x.mode==='connect')return digits(x.adAccountId)&&digits(x.customerId)&&(exact(x,['action','mode','adAccountId','customerId'])||exact(x,['action','mode','adAccountId','customerId','evidence'])&&evidence(x.evidence)&&Date.parse(x.evidence.expiresAt)>time);
 if(x?.action==='review'&&x.mode==='authorize')return uuid(x.connectionId)&&digits(x.adAccountId)&&digits(x.customerId)&&(exact(x,['action','mode','connectionId','adAccountId','customerId'])||exact(x,['action','mode','connectionId','adAccountId','customerId','evidence'])&&writeEvidence(x.evidence,time));
 if(x?.action==='review'&&x.mode==='disconnect')return exact(x,['action','mode','connectionId'])&&uuid(x.connectionId);
 return x?.action==='apply'&&exact(x,['action','operationId','review'])&&uuid(x.operationId)&&validManagedReview(x.review,time);
}
function validManagedResult(x,input,time){
 if(input.action==='discover')return exact(x,['ok','items','nextCursor'])&&x.ok===true&&x.nextCursor===null&&Array.isArray(x.items)&&x.items.length<=100&&x.items.every((v,i)=>exact(v,['adAccountId','customerId','name','role'])&&digits(v.adAccountId)&&digits(v.customerId)&&text(v.name,100)&&['OWNER','MASTER','READ_ONLY'].includes(v.role)&&!x.items.slice(0,i).some(a=>a.adAccountId===v.adAccountId));
 if(input.action==='review')return exact(x,['ok','review'])&&x.ok===true&&validManagedReview(x.review,time)&&x.review.mode===input.mode&&(['connect','authorize'].includes(input.mode)?x.review.adAccountId===input.adAccountId&&x.review.customerId===input.customerId&&['reference','termsVersion','scope','expiresAt'].every(k=>x.review.evidence[k]===(Object.hasOwn(input,'evidence')?input.evidence:input.mode==='authorize'?writeStandingPolicy:standingPolicy)[k])&&(input.mode!=='authorize'||x.review.connectionId===input.connectionId):x.review.connectionId===input.connectionId);
 return exact(x,['ok','mode','connectionId','revision'])&&x.ok===true&&x.mode===input.review.mode&&x.connectionId===input.review.connectionId&&Number.isSafeInteger(x.revision)&&x.revision>input.review.expectedRevision;
}
async function boundedJson(response,signal){
 if(response?.status!==200||!response.body?.getReader)throw Error('unavailable');
 const reader=response.body.getReader(),chunks=[];let size=0;
 const cancel=()=>{try{Promise.resolve(reader.cancel()).catch(()=>{});}catch{}};signal.addEventListener('abort',cancel,{once:true});
 try{for(;;){if(signal.aborted)throw Error('cancelled');const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536)throw Error('unavailable');chunks.push(value);}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
 finally{signal.removeEventListener('abort',cancel);cancel();try{reader.releaseLock();}catch{}}
}
function installManagedConnectionBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now,timeoutMs=10000,onConnected}={}){
 if(enabled!==true)return()=>{};
 if(typeof ipcMain?.handle!=='function'||typeof ipcMain?.removeHandler!=='function'||!webContents||![getSession,subscribeSession,transport,now].every(f=>typeof f==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000)throw Error('invalid_configuration');
 for(const origin of [serverOrigin,requestOrigin]){let u;try{u=new URL(origin);}catch{throw Error('invalid_configuration');}if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password)throw Error('invalid_configuration');}
 let active=true,epoch=0,serial=0,lastTime=-1;const controllers=new Set();
 const invalidate=()=>{epoch++;serial++;for(const c of controllers)c.abort();};
 const unsubscribe=subscribeSession(invalidate);if(typeof unsubscribe!=='function')throw Error('invalid_configuration');
 const sender=event=>{try{return active&&event?.sender===webContents&&event.senderFrame===webContents.mainFrame&&event.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();}catch{return false;}};
 const clock=()=>{try{const t=now();if(!stamp(t)||t<lastTime)return null;lastTime=t;return t;}catch{return null;}};
 const sessionOK=(s,t)=>uuid(s?.actorId)&&uuid(s?.sessionId)&&typeof s?.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token)&&stamp(s.expiresAtMs)&&t!==null&&s.expiresAtMs>t;
 const same=(a,b)=>a&&b&&['actorId','sessionId','token','expiresAtMs'].every(k=>a[k]===b[k]);
 const unavailable=()=>({status:'unavailable'});
 const handler=async(event,...args)=>{
  if(!sender(event)||args.length!==1)return unavailable();
  const time=clock();if(time===null||!validManagedInput(args[0],time))return unavailable();
  const input=structuredClone(args[0]),ticket=epoch,generation=++serial;
  for(const c of controllers)c.abort();const controller=new AbortController();controllers.add(controller);
  const timer=setTimeout(()=>controller.abort(),timeoutMs),cancelled=new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
  const current=()=>sender(event)&&ticket===epoch&&generation===serial&&!controller.signal.aborted;
  const call=fn=>Promise.race([Promise.resolve().then(()=>{if(!current())throw Error('cancelled');return fn();}),cancelled]);
  try{
   const original=await call(()=>getSession());if(!current()||!sessionOK(original,clock()))return unavailable();const session={actorId:original.actorId,sessionId:original.sessionId,token:original.token,expiresAtMs:original.expiresAtMs};
   const response=await call(()=>transport(serverOrigin+'/api/admin/connections',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${session.token}`,'content-type':'application/json'},body:JSON.stringify(input),redirect:'error',credentials:'omit',cache:'no-store',signal:controller.signal}));
   const value=await call(()=>boundedJson(response,controller.signal)),after=await call(()=>getSession()),time=clock();
   if(!current()||!sessionOK(after,time)||!same(after,session)||!validManagedResult(value,input,time))return unavailable();
   if(input.action==='apply'&&value.mode==='connect'&&typeof onConnected==='function')void Promise.resolve().then(()=>onConnected({connectionId:value.connectionId})).catch(()=>{});
   return {status:'ready',actorId:session.actorId,sessionId:session.sessionId,...structuredClone(value)};
  }catch{return unavailable();}finally{controller.abort();clearTimeout(timer);controllers.delete(controller);}
 };
 try{ipcMain.handle('managed-connections:request',handler);}catch(error){active=false;invalidate();unsubscribe();throw error;}
 return()=>{if(!active)return;active=false;invalidate();try{unsubscribe();}catch{}ipcMain.removeHandler('managed-connections:request');};
}
module.exports={installManagedConnectionBridge,validManagedReview,validManagedInput,validManagedResult};
