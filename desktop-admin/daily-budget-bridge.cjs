'use strict';
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000-32400000;
const amount=x=>x===null||Number.isSafeInteger(x)&&x>=0;
const day=t=>new Date(t+32400000).toISOString().slice(0,10);
const fields=['date','budgetWon','spendWon','observedAtMs','status','configuredRules','runningRules','stoppedRules','source','basis','coverage','dataThroughMs','mayBeDelayed'];
function validDailyBudgetState(x,time){
 if(!stamp(time)||!exact(x,fields)||x.date!==day(time)||!amount(x.budgetWon)||!amount(x.spendWon)||!['under_budget','reached','unavailable','not_configured'].includes(x.status)||!['cached','unavailable','fresh'].includes(x.source)||x.basis!=='reported_cumulative'||x.coverage!=='unverified'||x.dataThroughMs!==null||x.mayBeDelayed!==true||!['configuredRules','runningRules','stoppedRules'].every(k=>Number.isSafeInteger(x[k])&&x[k]>=0&&x[k]<=1000)||x.runningRules+x.stoppedRules>x.configuredRules)return false;
 if(x.source==='unavailable')return x.spendWon===null&&x.observedAtMs===null;
 return x.spendWon!==null&&stamp(x.observedAtMs)&&x.observedAtMs<=time&&day(x.observedAtMs)===x.date;
}
async function boundedJson(response,signal){
 if(response?.status!==200||!response.body?.getReader)throw Error('unavailable');
 const reader=response.body.getReader(),chunks=[];let size=0;
 const cancel=()=>{try{Promise.resolve(reader.cancel()).catch(()=>{});}catch{}};signal.addEventListener('abort',cancel,{once:true});
 try{for(;;){if(signal.aborted)throw Error('cancelled');const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384)throw Error('unavailable');chunks.push(value);}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
 finally{signal.removeEventListener('abort',cancel);cancel();try{reader.releaseLock();}catch{}}
}
function installDailyBudgetBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now,timeoutMs=10000}={}){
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
  if(!sender(event)||args.length!==1||!exact(args[0],['connectionId','productId'])||!uuid(args[0].connectionId)||typeof args[0].productId!=='string'||!/^nad-[A-Za-z0-9-]{1,100}$/.test(args[0].productId))return unavailable();
  const input={connectionId:args[0].connectionId,productId:args[0].productId},ticket=epoch,generation=++serial;
  for(const c of controllers)c.abort();const controller=new AbortController();controllers.add(controller);
  const timer=setTimeout(()=>controller.abort(),timeoutMs),cancelled=new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
  const current=()=>sender(event)&&ticket===epoch&&generation===serial&&!controller.signal.aborted;
  const call=fn=>Promise.race([Promise.resolve().then(()=>{if(!current())throw Error('cancelled');return fn();}),cancelled]);
  try{
   const original=await call(()=>getSession());if(!current()||!sessionOK(original,clock()))return unavailable();const session={actorId:original.actorId,sessionId:original.sessionId,token:original.token,expiresAtMs:original.expiresAtMs};
   const response=await call(()=>transport(serverOrigin+'/api/admin/daily-budget',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${session.token}`,'content-type':'application/json'},body:JSON.stringify({action:'status',...input}),redirect:'error',credentials:'omit',cache:'no-store',signal:controller.signal}));
   const value=await call(()=>boundedJson(response,controller.signal)),after=await call(()=>getSession()),time=clock();
   if(!current()||!sessionOK(after,time)||!same(after,session)||!exact(value,['ok','state'])||value.ok!==true||!validDailyBudgetState(value.state,time))return unavailable();
   return {status:'ready',actorId:session.actorId,sessionId:session.sessionId,...input,state:structuredClone(value.state)};
  }catch{return unavailable();}finally{controller.abort();clearTimeout(timer);controllers.delete(controller);}
 };
 try{ipcMain.handle('daily-budget:status',handler);}catch(error){active=false;invalidate();unsubscribe();throw error;}
 return()=>{if(!active)return;active=false;invalidate();try{unsubscribe();}catch{}ipcMain.removeHandler('daily-budget:status');};
}
module.exports={installDailyBudgetBridge,validDailyBudgetState};
