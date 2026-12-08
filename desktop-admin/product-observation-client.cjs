'use strict';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const amount=x=>x===null||Number.isSafeInteger(x)&&x>=50&&x<=100000&&x%10===0;
const label=x=>x===null||typeof x==='string'&&x.length<=160&&!/[\u0000-\u001f\u007f]/.test(x);
const status=x=>x===null||typeof x==='string'&&/^[A-Z0-9_]{1,100}$/.test(x);
const scopeKeys=['connectionId','campaignId','groupId','productId'];
const responseKeys=['ok',...scopeKeys,'observedAtMs','campaignName','campaignStatus','campaignStatusReason','groupName','groupStatus','groupStatusReason','productName','productStatus','productStatusReason','useGroupBid','individualBid','groupBid','effectiveBid'];
const sessionOK=(s,t)=>uuid(s?.actorId)&&uuid(s.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token)&&Number.isSafeInteger(s.expiresAtMs)&&s.expiresAtMs>t;
const sameSession=(a,b)=>a&&b&&['actorId','sessionId','token','expiresAtMs'].every(k=>a[k]===b[k]);
function validProductObservation(value,scope,time){
 if(!exact(value,responseKeys)||value.ok!==true||scopeKeys.some(k=>value[k]!==scope[k])||!Number.isSafeInteger(value.observedAtMs)||value.observedAtMs<0||value.observedAtMs>8640000000000000||value.observedAtMs>time||time-value.observedAtMs>45000||!['campaignName','groupName','productName'].every(k=>label(value[k]))||!['campaignStatus','campaignStatusReason','groupStatus','groupStatusReason','productStatus','productStatusReason'].every(k=>status(value[k]))||![true,false,null].includes(value.useGroupBid)||!['individualBid','groupBid','effectiveBid'].every(k=>amount(value[k])))return false;
 return value.useGroupBid===true?value.individualBid===null&&value.effectiveBid===value.groupBid:value.useGroupBid===false?value.groupBid===null&&value.effectiveBid===value.individualBid:value.individualBid===null&&value.groupBid===null&&value.effectiveBid===null;
}
/** Main-process-only GET observation client. The local HTTP POST is a read:
 * only the server-owned registered product ID is sent, never credentials or a
 * renderer-supplied customer/group mapping. No catalog/proof/write fallback. */
async function readProductObservation({session,scope,getSession,transport,serverOrigin,requestOrigin,signal,now=Date.now,timeoutMs=25000}={}){
 let timer,reader,onAbort;const controller=new AbortController();
 try{
  if(!exact(scope,scopeKeys)||!uuid(scope.connectionId)||!id(scope.campaignId,'cmp')||!id(scope.groupId,'grp')||!id(scope.productId,'nad')||![getSession,transport,now].every(x=>typeof x==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>25000)return null;
  scope={...scope};
  for(const text of [serverOrigin,requestOrigin]){const u=new URL(text);if(u.protocol!=='https:'||u.origin!==text||u.username||u.password)return null;}
  const initial={...session},started=now();if(!Number.isSafeInteger(started)||!sessionOK(initial,started)||!sameSession(await getSession(),initial)||signal?.aborted)return null;
  const abort=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
  timer=setTimeout(()=>controller.abort(),timeoutMs);
  const cancelled=new Promise((_,reject)=>{onAbort=()=>{try{void reader?.cancel().catch(()=>{});}catch{}reject(Error('observation_cancelled'));};abort.addEventListener('abort',onAbort,{once:true});if(abort.aborted)onAbort();});
  const work=async()=>{
   if(abort.aborted)return null;
   const response=await transport(serverOrigin+'/api/autobid-product-observation',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${initial.token}`,'content-type':'application/json'},body:JSON.stringify({connectionId:scope.connectionId,productId:scope.productId}),signal:abort,redirect:'error',credentials:'omit',cache:'no-store'});
   if(abort.aborted||response.status!==200)return null;reader=response.body?.getReader();if(!reader)return null;const chunks=[];let size=0;
   for(;;){if(abort.aborted)return null;const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>16384)return null;chunks.push(r.value);}
   const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))),after=await getSession(),time=now();
   if(abort.aborted||!Number.isSafeInteger(time)||time<started||!sessionOK(after,time)||!sameSession(after,initial)||!validProductObservation(data,scope,time))return null;
   return structuredClone(data);
  };
  try{return await Promise.race([Promise.resolve().then(work),cancelled]);}finally{abort.removeEventListener('abort',onAbort);}
 }catch{return null;}finally{clearTimeout(timer);controller.abort();try{void reader?.cancel().catch(()=>{});}catch{}try{reader?.releaseLock();}catch{}}
}
module.exports={readProductObservation,validProductObservation};
