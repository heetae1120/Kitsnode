'use strict';
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const stamp=v=>Number.isSafeInteger(v)&&v>=0&&v<=8640000000000000-32400000;
const validExecutionHostState=value=>exact(value,['enabled','state'])&&typeof value.enabled==='boolean'&&(value.enabled===false?value.state==='disabled':['idle','running','attention','stopped'].includes(value.state));
async function json(response,signal){
 if(response?.status!==200||!response.body?.getReader)throw Error('unavailable');const reader=response.body.getReader(),chunks=[];let size=0;
 const cancel=()=>{try{Promise.resolve(reader.cancel()).catch(()=>{});}catch{}};signal.addEventListener('abort',cancel,{once:true});
 try{for(;;){if(signal.aborted)throw Error('cancelled');const row=await reader.read();if(row.done)break;size+=row.value.byteLength;if(size>4096)throw Error('unavailable');chunks.push(row.value);}if(signal.aborted)throw Error('cancelled');return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
 finally{signal.removeEventListener('abort',cancel);cancel();try{reader.releaseLock();}catch{}}
}
function installExecutionHostBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now,timeoutMs=10000}={}){
 if(enabled!==true)return()=>{};
 if(typeof ipcMain?.handle!=='function'||typeof ipcMain?.removeHandler!=='function'||!webContents||![getSession,subscribeSession,transport,now].every(fn=>typeof fn==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000)throw Error('invalid_configuration');
 for(const value of [serverOrigin,requestOrigin]){let u;try{u=new URL(value);}catch{throw Error('invalid_configuration');}if(u.protocol!=='https:'||u.origin!==value||u.username||u.password)throw Error('invalid_configuration');}
 let active=true,epoch=0,serial=0,last=-1;const controllers=new Set();
 const invalidate=()=>{epoch++;serial++;for(const c of controllers)c.abort();},unsubscribe=subscribeSession(invalidate);if(typeof unsubscribe!=='function')throw Error('invalid_configuration');
 const sender=event=>{try{return active&&event?.sender===webContents&&event.senderFrame===webContents.mainFrame&&event.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();}catch{return false;}};
 const clock=()=>{try{const t=now();if(!stamp(t)||t<last)return null;last=t;return t;}catch{return null;}};
 const sessionOK=(s,t)=>t!==null&&uuid(s?.actorId)&&uuid(s?.sessionId)&&typeof s?.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token)&&stamp(s.expiresAtMs)&&s.expiresAtMs>t;
 const same=(a,b)=>a&&b&&['actorId','sessionId','token','expiresAtMs'].every(k=>a[k]===b[k]);
 const unavailable=()=>({status:'unavailable'});
 const handler=async(event,...args)=>{
  if(!sender(event)||args.length!==0)return unavailable();const ticket=epoch,generation=++serial;for(const c of controllers)c.abort();
  const controller=new AbortController();controllers.add(controller);const timer=setTimeout(()=>controller.abort(),timeoutMs),cancelled=new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
  const current=()=>sender(event)&&ticket===epoch&&generation===serial&&!controller.signal.aborted;
  const call=fn=>Promise.race([Promise.resolve().then(()=>{if(!current())throw Error('cancelled');return fn();}),cancelled]);
  try{
   const original=await call(()=>getSession());if(!current()||!sessionOK(original,clock()))return unavailable();const session={actorId:original.actorId,sessionId:original.sessionId,token:original.token,expiresAtMs:original.expiresAtMs};
   const response=await call(()=>transport(serverOrigin+'/api/admin/execution-host',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${session.token}`,'content-type':'application/json'},body:'{}',redirect:'error',credentials:'omit',cache:'no-store',signal:controller.signal}));
   const value=await call(()=>json(response,controller.signal)),after=await call(()=>getSession());
   if(!current()||!sessionOK(after,clock())||!same(session,after)||!exact(value,['ok','state'])||value.ok!==true||!validExecutionHostState(value.state))return unavailable();
   return {status:'ready',actorId:session.actorId,sessionId:session.sessionId,state:{enabled:value.state.enabled,state:value.state.state}};
  }catch{return unavailable();}finally{controller.abort();clearTimeout(timer);controllers.delete(controller);}
 };
 try{ipcMain.handle('execution-host:status',handler);}catch(error){active=false;invalidate();unsubscribe();throw error;}
 return()=>{if(!active)return;active=false;invalidate();try{unsubscribe();}catch{}ipcMain.removeHandler('execution-host:status');};
}
module.exports={installExecutionHostBridge,validExecutionHostState};
