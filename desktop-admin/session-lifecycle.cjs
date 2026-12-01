'use strict';
// Synthetic candidate. Real provider must authenticate and confirm revocations;
// all tokens remain main-process-only. Ambiguous revocations block re-login.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const tokenOK=x=>typeof x==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(x);
const valid=(s,now)=>s&&uuid(s.actorId)&&uuid(s.sessionId)&&tokenOK(s.token)&&Number.isSafeInteger(s.expiresAtMs)&&s.expiresAtMs>now;
function createSessionLifecycle({enabled=false,provider,now=Date.now}={}) {
 if(enabled!==true)return Object.freeze({getSession:()=>null,status:()=>({status:'disabled'}),login:async()=>({status:'disabled'}),refresh:async()=>({status:'disabled'}),logout:async()=>({status:'disabled'}),resolveRevocation:async()=>({status:'disabled'}),shutdown:async()=>({status:'disabled'}),subscribe:()=>()=>{}});
 if(!provider||!['signIn','renew','revoke'].every(k=>typeof provider[k]==='function')||typeof now!=='function')throw Error('invalid_configuration');
 let current=null,inflightSession=null,epoch=0,pending=false,lastNow=-1,logoutTask=null,logoutEpoch=-1,resolving=false,unknown=false,signInAbort=null,closed=false,shutdownTask=null;
 const quarantined=[],clockUncertain=new Set(),listeners=new Set(),activeOperations=new Set();
 const notify=()=>{for(const fn of listeners)try{fn()}catch{}};
 const subscribe=fn=>{if(typeof fn!=='function')throw Error('invalid_listener');listeners.add(fn);return ()=>listeners.delete(fn)};
 const clock=()=>{let t;try{t=now()}catch{return null}if(!Number.isSafeInteger(t)||t<0||t<lastNow)return null;lastNow=t;return t};
 const getSession=()=>{const t=clock();if(t===null){if(current&&tokenOK(current.token)){quarantined.push({...current});clockUncertain.add(current.token);current=null;notify()}return null}if(!valid(current,t)){if(current){if(tokenOK(current.token))quarantined.push({...current});else unknown=true;current=null;notify()}return null}return {...current}};
 const status=()=>{const s=getSession();return s?{status:'authenticated',actorId:s.actorId,sessionId:s.sessionId}:{status:'signed_out'}};
 // Revoke even if the clock or the expiry is invalid: a token may have been
 // issued successfully. Never return its value or unverified provider errors.
 const discard=async s=>{
  if(!tokenOK(s?.token)){unknown=true;return false}
  const candidate={actorId:s.actorId,sessionId:s.sessionId,token:s.token,expiresAtMs:s.expiresAtMs};
  try{if(await provider.revoke({...candidate})===true)return true}catch{}
  if(!quarantined.some(x=>x.token===candidate.token))quarantined.push(candidate);return false;
 };
 async function login(){
  if(closed||pending||logoutTask||resolving)return {status:'unavailable'};
  // getSession can quarantine an existing token if the clock fails. Inspect
  // that state only after evaluating it, even if the next clock read recovers.
  const existing=getSession();
  if(existing||unknown||quarantined.length||clock()===null)return {status:'unavailable'};
  const ticket=++epoch;pending=true;current=null;const controller=new AbortController();signInAbort=controller;notify();
  try{if(ticket!==epoch||controller.signal.aborted)return {status:'unavailable'};const s=await provider.signIn({signal:controller.signal});if(s&&s.status==='rejected'&&Object.keys(s).length===1)return ticket===epoch?{status:'rejected'}:{status:'unavailable'};const t=clock();if(ticket!==epoch||t===null||!valid(s,t)){await discard(s);return {status:'unavailable'}}current={actorId:s.actorId,sessionId:s.sessionId,token:s.token,expiresAtMs:s.expiresAtMs};return status()}
  catch{unknown=true;return {status:'unavailable'}}finally{if(signInAbort===controller)signInAbort=null;pending=false}
 }
 async function refresh(){
  const before=getSession();if(closed||!before||pending||logoutTask||resolving||unknown||quarantined.length)return {status:'unavailable'};
  const ticket=++epoch;pending=true;current=null;inflightSession=before;notify();
  try{const s=await provider.renew({...before});const t=clock();if(ticket!==epoch||t===null||!valid(s,t)||s.actorId!==before.actorId||s.sessionId!==before.sessionId){await discard(s);if(ticket===epoch&&s?.token!==before.token)await discard(before);return {status:'unavailable'}}current={actorId:s.actorId,sessionId:s.sessionId,token:s.token,expiresAtMs:s.expiresAtMs};return status()}
  catch{unknown=true;if(ticket===epoch)await discard(before);return {status:'unavailable'}}finally{pending=false;inflightSession=null}
 }
 function logout(){
  // Publish the shared task before notifications: a synchronous subscriber
  // may itself request logout and must join the same revocation.
  if(logoutTask&&logoutEpoch===epoch)return logoutTask;
  const before=getSession()||inflightSession;const wasPending=pending;const ticket=++epoch;current=null;inflightSession=null;logoutEpoch=ticket;
  let settle;const task=new Promise(resolve=>{settle=resolve});logoutTask=task;
  signInAbort?.abort();notify();
  void (async()=>{
   // Expired access tokens can still have a live server-side refresh session.
   const candidates=[...quarantined];
   if(before&&!candidates.some(x=>x.token===before.token))candidates.push(before);
   let revokedAll=true;
   for(const candidate of candidates){
    const revoked=await discard(candidate);
    if(revoked&&!clockUncertain.has(candidate.token)){for(let i=quarantined.length-1;i>=0;i--)if(quarantined[i].token===candidate.token)quarantined.splice(i,1)}else revokedAll=false;
   }
   const revocation=wasPending||unknown||quarantined.length||!revokedAll?'unconfirmed':candidates.length?'confirmed':'not_requested';
   return ticket===epoch?{status:'signed_out',revocation}:{status:'unavailable'};
  })().then(result=>{if(logoutTask===task)logoutTask=null;settle(result)},()=>{if(logoutTask===task)logoutTask=null;settle({status:'unavailable'})});
  return task;
 }
 // Main-process-only recovery. This provider contract must independently prove
 // revocation; false, errors or no provider leave the lock in place. No IPC.
 async function resolveRevocation(){
  if(closed||pending||logoutTask||resolving||typeof provider.confirmRevocation!=='function')return {status:'unavailable'};
  resolving=true;const ticket=epoch;
  try{
   for(const s of quarantined){if(await provider.confirmRevocation({...s})!==true)return {status:'unavailable'}}
   if(unknown&&await provider.confirmRevocation(null)!==true)return {status:'unavailable'};
   if(ticket!==epoch)return {status:'unavailable'};
   quarantined.length=0;clockUncertain.clear();unknown=false;return {status:'resolved'};
  }catch{return {status:'unavailable'}}finally{resolving=false}
 }
 // Track sign-in/refresh so a normal process shutdown can wait for any late
 // issuance and its cleanup. Callers must impose a timeout and record ambiguity.
 const track=fn=>(...args)=>{const task=fn(...args);activeOperations.add(task);task.then(()=>activeOperations.delete(task),()=>activeOperations.delete(task));return task};
 const trackedLogin=track(login),trackedRefresh=track(refresh);
 function shutdown(){if(shutdownTask)return shutdownTask;closed=true;shutdownTask=Promise.resolve().then(async()=>{const result=await logout();await Promise.allSettled([...activeOperations]);if(pending||unknown||quarantined.length||result?.status!=='signed_out')return {status:'signed_out',revocation:'unconfirmed'};return result});return shutdownTask}
 return Object.freeze({getSession,status,login:trackedLogin,refresh:trackedRefresh,logout,resolveRevocation,shutdown,subscribe});
}
module.exports={createSessionLifecycle};
