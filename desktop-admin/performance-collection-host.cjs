'use strict';
const {createHash}=require('node:crypto');
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const stamp=value=>Number.isSafeInteger(value)&&value>=0;
const validSession=(value,time)=>uuid(value?.actorId)&&uuid(value?.sessionId)&&typeof value?.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(value.token)&&stamp(value.expiresAtMs)&&stamp(time)&&value.expiresAtMs>time;
const sessionKey=value=>`${value.actorId}:${value.sessionId}:${value.expiresAtMs}:${createHash('sha256').update(value.token).digest('hex')}`;
const originOK=value=>{try{const url=new URL(value);return url.protocol==='https:'&&url.origin===value&&!url.username&&!url.password;}catch{return false;}};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const keys=['ok','status','attemptedTargets','completedTargets','failedTargets','storedDays'];
const responseOK=value=>exact(value,keys)&&value.ok===true&&['idle','completed','partial'].includes(value.status)
 &&['attemptedTargets','completedTargets','failedTargets'].every(key=>Number.isInteger(value[key])&&value[key]>=0&&value[key]<=5)
 &&Number.isInteger(value.storedDays)&&value.storedDays>=0&&value.storedDays<=35
 &&value.completedTargets+value.failedTargets<=value.attemptedTargets&&value.storedDays<=value.attemptedTargets*7
 &&(value.status!=='idle'||value.attemptedTargets===0&&value.completedTargets===0&&value.failedTargets===0&&value.storedDays===0);
async function boundedJson(response,signal){
 if(!response?.body?.getReader)throw Error('unavailable');
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{for(;;){if(signal.aborted)throw Error('cancelled');const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384)throw Error('unavailable');chunks.push(value);}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
 finally{try{await reader.cancel();}catch{}reader.releaseLock();}
}
/** Foreground main-process heartbeat only. No renderer API, service, target
 * discovery, persisted token or timer is created before explicit start(). */
function createPerformanceCollectionHost({enabled=false,getSession,subscribeSession,refreshSession,transport,serverOrigin,requestOrigin,now=Date.now,
 intervalMs=60000,timeoutMs=60000,maxBackoffMs=900000,setTimer=setTimeout,clearTimer=clearTimeout}={}){
 if(enabled!==true)return Object.freeze({start:()=>false,stop:()=>{},status:()=>({state:'disabled',busy:false})});
 if(![getSession,subscribeSession,transport,now,setTimer,clearTimer].every(value=>typeof value==='function')||refreshSession!==undefined&&typeof refreshSession!=='function'||!originOK(serverOrigin)||!originOK(requestOrigin)
  ||!Number.isSafeInteger(intervalMs)||intervalMs<60000||intervalMs>3600000||!Number.isSafeInteger(timeoutMs)||timeoutMs<1000||timeoutMs>60000
  ||!Number.isSafeInteger(maxBackoffMs)||maxBackoffMs<intervalMs||maxBackoffMs>3600000)throw Error('invalid_configuration');
 let active=false,busy=false,epoch=0,timer=null,controller=null,unsubscribe=null,state='stopped',failures=0,blockedSession=null,lastClock=-1;
 const clock=()=>{try{const value=now();if(!stamp(value)||value<lastClock)return null;lastClock=value;return value;}catch{return null;}};
 const cancelTimer=()=>{if(timer!==null){try{clearTimer(timer);}catch{}timer=null;}};
 const stop=()=>{active=false;epoch++;cancelTimer();controller?.abort();state='stopped';blockedSession=null;try{unsubscribe?.();}catch{}unsubscribe=null;};
 const arm=delay=>{if(!active||busy||state==='unsupported')return;const ticket=epoch;try{let handle;handle=setTimer(()=>{if(!active||ticket!==epoch||timer!==handle)return;timer=null;void tick();},delay);timer=handle;}catch{active=false;state='attention';try{unsubscribe?.();}catch{}unsubscribe=null;}};
 const changed=()=>{if(!active||state==='unsupported')return;epoch++;cancelTimer();controller?.abort();blockedSession=null;failures=0;state='waiting';if(!busy)arm(intervalMs);};
 async function tick(){
  if(!active||busy||state==='unsupported')return;
  busy=true;const ticket=epoch,work=new AbortController();controller=work;let deadline=null,next=intervalMs,timedOut=false;
  const current=()=>active&&ticket===epoch&&!work.signal.aborted;
  try{
   deadline=setTimer(()=>{if(active&&controller===work&&busy){timedOut=true;state='attention';work.abort();}},timeoutMs);
   const before=await getSession(),time=clock();
   if(!current())return;
   if(time===null){active=false;state='attention';return;}
   if(!validSession(before,time)){state='waiting';return;}
   const session={actorId:before.actorId,sessionId:before.sessionId,expiresAtMs:before.expiresAtMs,token:before.token},identity=sessionKey(session);
   if(blockedSession===identity){state='waiting_auth';return;}
   // Renew only an existing, still-valid foreground session. Lifecycle refresh
   // publishes an epoch change, so this tick never sends the old bearer.
   if(refreshSession&&session.expiresAtMs-time<=120000){
    state='refreshing';const renewal=refreshSession(),renewalTicket=epoch,renewed=await renewal,after=await getSession(),checked=clock();
    // The lifecycle publishes its own refresh notification synchronously.
    // Any later notification belongs to a replacement/logout and wins.
    if(!active||epoch!==renewalTicket)return;
    if(validSession(after,checked)&&(after.actorId!==session.actorId||after.sessionId!==session.sessionId)){state='waiting';return;}
    if(timedOut){state='attention';return;}
    if(renewed?.status!=='authenticated'||checked===null||!validSession(after,checked)||after.expiresAtMs-checked<=120000){blockedSession=renewed?.status==='authenticated'&&validSession(after,checked)?sessionKey(after):identity;state='waiting_auth';return;}
    state='waiting';return;
   }
   state='collecting';
   const response=await transport(serverOrigin+'/api/admin/performance-collection',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${session.token}`,'content-type':'application/json'},body:'{"action":"tick"}',redirect:'error',credentials:'omit',cache:'no-store',signal:work.signal});
   if(!current()){try{await response?.body?.cancel();}catch{}return;}
   if(response?.status===404){try{await response.body?.cancel();}catch{}state='unsupported';return;}
   if(response?.status===401||response?.status===403){try{await response.body?.cancel();}catch{}blockedSession=identity;state='waiting_auth';return;}
   if(response?.status!==200){try{await response?.body?.cancel();}catch{}throw Error('unavailable');}
   const result=await boundedJson(response,work.signal),after=await getSession(),checked=clock();
   if(!current())return;
   if(checked===null){active=false;state='attention';return;}
   if(!validSession(after,checked)||sessionKey(after)!==identity){state='waiting';return;}
   if(!responseOK(result))throw Error('unavailable');
   failures=0;state='waiting';
  }catch{
   if(active&&ticket===epoch){if(!timedOut){failures=Math.min(failures+1,10);next=Math.min(maxBackoffMs,intervalMs*2**failures);}state='attention';}
  }finally{
   if(deadline!==null)try{clearTimer(deadline);}catch{}
   if(timedOut&&active&&ticket===epoch){failures=Math.min(failures+1,10);next=Math.min(maxBackoffMs,intervalMs*2**failures);}
   work.abort();if(controller===work)controller=null;busy=false;
   if(active&&state!=='unsupported')arm(ticket===epoch?next:intervalMs);
  }
 }
 return Object.freeze({
  start(){if(active||busy)return false;active=true;epoch++;state='waiting';failures=0;blockedSession=null;try{unsubscribe=subscribeSession(changed);if(typeof unsubscribe!=='function')throw Error('invalid_subscription');arm(0);return active;}catch{stop();state='attention';return false;}},
  stop,status:()=>({state,busy}),
 });
}
module.exports={createPerformanceCollectionHost};
