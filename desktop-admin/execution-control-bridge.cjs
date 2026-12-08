'use strict';
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000-32400000;
const amount=x=>x===null||Number.isSafeInteger(x)&&x>=0;
const day=t=>new Date(t+32400000).toISOString().slice(0,10);
const stateFields=['ruleId','ruleVersion','controlVersion','running','stopReason','startAllowed','blockReason','settingsFingerprint','date','spendWon','observedAtMs','dailyBudgetWon','inFlight','settings'];
const blockReasons=['none','not_configured','execution_disabled','permission_required','target_unverified','approval_required','agreement_required','budget_unavailable','budget_reached','unresolved_attempt','already_running','authority_changed'];
const revisions=x=>Number.isSafeInteger(x)&&x>=0;
const bid=x=>Number.isSafeInteger(x)&&x>=50&&x<=100000&&x%10===0;
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const reviewFields=['ruleId','ruleVersion','controlVersion','settingsFingerprint','date','spendWon','observedAtMs'];
function validSettings(x){
 if(!exact(x,['minBid','maxBid','maxChange','windows','singleWriterAgreement'])||!bid(x.minBid)||!bid(x.maxBid)||x.minBid>x.maxBid||!Number.isSafeInteger(x.maxChange)||x.maxChange<10||x.maxChange>100000||x.maxChange%10||typeof x.singleWriterAgreement!=='boolean'||!Array.isArray(x.windows)||x.windows.length<1||x.windows.length>42)return false;
 const fields=['day','startMinute','endMinute','pcRank','mobileRank','maxBid'];
 return x.windows.every(w=>exact(w,fields)&&fields.every(k=>Number.isSafeInteger(w[k]))&&w.day>=0&&w.day<=6&&w.startMinute>=0&&w.startMinute<w.endMinute&&w.endMinute<=1440&&w.pcRank>=1&&w.pcRank<=3&&w.mobileRank>=1&&w.mobileRank<=4&&bid(w.maxBid)&&w.maxBid>=x.minBid&&w.maxBid<=x.maxBid)&&!x.windows.some((a,i)=>x.windows.some((b,j)=>i<j&&a.day===b.day&&a.startMinute<b.endMinute&&b.startMinute<a.endMinute));
}
function validExecutionControlState(x,time){
 if(!stamp(time)||!exact(x,stateFields)||x.date!==day(time)||![x.running,x.startAllowed,x.inFlight].every(v=>typeof v==='boolean')||!blockReasons.includes(x.blockReason)||!(x.stopReason===null||['daily_budget_reached','admin_stopped','review_required','other'].includes(x.stopReason))||!amount(x.spendWon)||!amount(x.dailyBudgetWon)||!(x.observedAtMs===null||stamp(x.observedAtMs)&&x.observedAtMs<=time&&day(x.observedAtMs)===x.date)||(x.spendWon===null)!==(x.observedAtMs===null))return false;
 if(x.ruleId===null)return x.ruleVersion===null&&x.controlVersion===null&&x.settingsFingerprint===null&&x.settings===null&&x.running===false&&x.startAllowed===false&&x.inFlight===false&&x.blockReason==='not_configured';
 if(!uuid(x.ruleId)||!revisions(x.ruleVersion)||!revisions(x.controlVersion)||!hash(x.settingsFingerprint)||!validSettings(x.settings)||x.dailyBudgetWon===null)return false;
 return !x.startAllowed||!x.running&&!x.inFlight&&x.blockReason==='none'&&x.settings.singleWriterAgreement&&x.spendWon!==null&&x.spendWon<x.dailyBudgetWon;
}
function validSavedSettings(s){return exact(s,['minBid','maxBid','maxChange','dailyBudget','windows'])&&Number.isSafeInteger(s.dailyBudget)&&s.dailyBudget>0&&s.dailyBudget<=1000000000&&validSettings({minBid:s.minBid,maxBid:s.maxBid,maxChange:s.maxChange,windows:s.windows,singleWriterAgreement:true});}
function validControlInput(x,action,time){
 const base=['connectionId','productId'],fields=action==='status'?base:action==='start_saved'?[...base,'operationId','expectedRevision','settings']:action==='start'?[...base,'operationId','review']:[...base,'operationId','ruleId'];
 const guardedStop=action==='stop'&&exact(x,[...fields,'expectedRuleVersion','expectedControlVersion'])&&revisions(x.expectedRuleVersion)&&revisions(x.expectedControlVersion);
 if(!(exact(x,fields)||guardedStop)||!uuid(x.connectionId)||typeof x.productId!=='string'||!/^nad-[A-Za-z0-9-]{1,100}$/.test(x.productId)||(action!=='status'&&!uuid(x.operationId)))return false;
 if(action==='start_saved')return revisions(x.expectedRevision)&&x.expectedRevision>0&&validSavedSettings(x.settings);
 if(action==='stop')return uuid(x.ruleId);
 if(action==='status')return true;
 const r=x.review;return exact(r,reviewFields)&&uuid(r.ruleId)&&revisions(r.ruleVersion)&&revisions(r.controlVersion)&&hash(r.settingsFingerprint)&&r.date===day(time)&&Number.isSafeInteger(r.spendWon)&&r.spendWon>=0&&stamp(r.observedAtMs)&&r.observedAtMs<=time&&day(r.observedAtMs)===r.date;
}
async function boundedJson(response,signal){
 if(![200,409].includes(response?.status)||!response.body?.getReader)throw Error('unavailable');
 const reader=response.body.getReader(),chunks=[];let size=0;
 const cancel=()=>{try{Promise.resolve(reader.cancel()).catch(()=>{});}catch{}};signal.addEventListener('abort',cancel,{once:true});
 try{for(;;){if(signal.aborted)throw Error('cancelled');const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384)throw Error('unavailable');chunks.push(value);}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
 finally{signal.removeEventListener('abort',cancel);cancel();try{reader.releaseLock();}catch{}}
}
function installExecutionControlBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now,timeoutMs=10000,onState}={}){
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
 const handler=action=>async(event,...args)=>{
  if(!sender(event)||args.length!==1)return unavailable();
  const time=clock();if(time===null||!validControlInput(args[0],action,time))return unavailable();
  const input=structuredClone(args[0]),ticket=epoch,generation=++serial;
  for(const c of controllers)c.abort();const controller=new AbortController();controllers.add(controller);
  const timer=setTimeout(()=>controller.abort(),action==='start_saved'?45000:timeoutMs),cancelled=new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
  const current=()=>sender(event)&&ticket===epoch&&generation===serial&&!controller.signal.aborted;
  const call=fn=>Promise.race([Promise.resolve().then(()=>{if(!current())throw Error('cancelled');return fn();}),cancelled]);
  try{
   const original=await call(()=>getSession());if(!current()||!sessionOK(original,clock()))return unavailable();const session={actorId:original.actorId,sessionId:original.sessionId,token:original.token,expiresAtMs:original.expiresAtMs};
   const response=await call(()=>transport(serverOrigin+'/api/admin/execution-control',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${session.token}`,'content-type':'application/json'},body:JSON.stringify({action,...input}),redirect:'error',credentials:'omit',cache:'no-store',signal:controller.signal}));
   const value=await call(()=>boundedJson(response,controller.signal)),after=await call(()=>getSession()),time=clock();
   if(!current()||!sessionOK(after,time)||!same(after,session))return unavailable();
   if(action==='start_saved'&&response.status===409&&exact(value,['ok','reason'])&&value.ok===false&&['individual_bid_setup_unavailable','product_observation_unavailable','individual_bid_setup_unconfirmed','current_bid_outside_bounds'].includes(value.reason))return {status:'unavailable',reason:value.reason};
   if(response.status!==200||!exact(value,['ok','state'])||value.ok!==true||!validExecutionControlState(value.state,time))return unavailable();
   try{if(onState)Promise.resolve(onState({session:{...session},input:structuredClone(input),action,state:structuredClone(value.state)})).catch(()=>{});}catch{}
   return {status:'ready',actorId:session.actorId,sessionId:session.sessionId,connectionId:input.connectionId,productId:input.productId,state:structuredClone(value.state)};
  }catch{return unavailable();}finally{controller.abort();clearTimeout(timer);controllers.delete(controller);}
 };
 const registered=[];try{for(const action of ['status','start','stop','start_saved']){const name=`execution-control:${action}`;ipcMain.handle(name,handler(action));registered.push(name);}}catch(error){active=false;invalidate();unsubscribe();for(const name of registered)ipcMain.removeHandler(name);throw error;}
 return()=>{if(!active)return;active=false;invalidate();try{unsubscribe();}catch{}for(const name of registered)ipcMain.removeHandler(name);};
}
module.exports={installExecutionControlBridge,validExecutionControlState,validControlInput};
