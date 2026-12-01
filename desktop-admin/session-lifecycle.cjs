'use strict';
// Synthetic candidate. Real provider must authenticate and confirm revocations;
// all tokens remain main-process-only. Ambiguous revocations block re-login.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const tokenOK=x=>typeof x==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(x);
const valid=(s,now)=>s&&uuid(s.actorId)&&uuid(s.sessionId)&&tokenOK(s.token)&&Number.isSafeInteger(s.expiresAtMs)&&s.expiresAtMs>now;
function createSessionLifecycle({enabled=false,provider,now=Date.now}={}) {
 if(enabled!==true)return Object.freeze({getSession:()=>null,status:()=>({status:'disabled'}),login:async()=>({status:'disabled'}),refresh:async()=>({status:'disabled'}),logout:async()=>({status:'disabled'}),resolveRevocation:async()=>({status:'disabled'}),subscribe:()=>()=>{}});
 if(!provider||!['signIn','renew','revoke'].every(k=>typeof provider[k]==='function')||typeof now!=='function')throw Error('invalid_configuration');
 let current=null,inflightSession=null,epoch=0,pending=false,lastNow=-1,logoutTask=null,logoutEpoch=-1,resolving=false,unknown=false,signInAbort=null;
 const quarantined=[],listeners=new Set();
 const notify=()=>{for(const fn of listeners)try{fn()}catch{}};
 const subscribe=fn=>{if(typeof fn!=='function')throw Error('invalid_listener');listeners.add(fn);return ()=>listeners.delete(fn)};
 const clock=()=>{let t;try{t=now()}catch{return null}if(!Number.isSafeInteger(t)||t<0||t<lastNow)return null;lastNow=t;return t};
 const getSession=()=>{const t=clock();if(t===null){if(current&&tokenOK(current.token)){quarantined.push({...current});current=null;notify()}return null}if(!valid(current,t)){if(current){current=null;notify()}return null}return {...current}};
 const status=()=>{const s=getSession();return s?{status:'authenticated',actorId:s.actorId,sessionId:s.sessionId}:{status:'signed_out'}};
 // Revoke even if the clock or the expiry is invalid: a token may have been
 // issued successfully. Never return its value or unverified provider errors.
 const discard=async s=>{
  if(!tokenOK(s?.token)){unknown=true;return false}
  const candidate={actorId:s.actorId,sessionId:s.sessionId,token:s.token,expiresAtMs:s.expiresAtMs};
  try{if(await provider.revoke({...candidate})===true)return true}catch{}
  quarantined.push(candidate);return false;
 };
 async function login(){
  if(pending||logoutTask||resolving)return {status:'unavailable'};
  // getSession can quarantine an existing token if the clock fails. Inspect
  // that state only after evaluating it, even if the next clock read recovers.
  const existing=getSession();
  if(existing||unknown||quarantined.length||clock()===null)return {status:'unavailable'};
  const ticket=++epoch;pending=true;current=null;const controller=new AbortController();signInAbort=controller;notify();
  try{if(ticket!==epoch||controller.signal.aborted)return {status:'unavailable'};const s=await provider.signIn({signal:controller.signal});if(s&&s.status==='rejected'&&Object.keys(s).length===1)return ticket===epoch?{status:'rejected'}:{status:'unavailable'};const t=clock();if(ticket!==epoch||t===null||!valid(s,t)){await discard(s);return {status:'unavailable'}}current={actorId:s.actorId,sessionId:s.sessionId,token:s.token,expiresAtMs:s.expiresAtMs};return status()}
  catch{unknown=true;return {status:'unavailable'}}finally{if(signInAbort===controller)signInAbort=null;pending=false}
 }
 async function refresh(){
  const before=getSession();if(!before||pending||logoutTask||resolving||unknown||quarantined.length)return {status:'unavailable'};
  const ticket=++epoch;pending=true;current=null;inflightSession=before;notify();
  try{const s=await provider.renew({...before});const t=clock();if(ticket!==epoch||t===null||!valid(s,t)||s.actorId!==before.actorId||s.sessionId!==before.sessionId){await discard(s);if(ticket===epoch&&s?.token!==before.token)await discard(before);return {status:'unavailable'}}current={actorId:s.actorId,sessionId:s.sessionId,token:s.token,expiresAtMs:s.expiresAtMs};return status()}
  catch{unknown=true;if(ticket===epoch)await discard(before);return {status:'unavailable'}}finally{pending=false;inflightSession=null}
 }
 function logout(){
  if(logoutTask&&logoutEpoch===epoch)return logoutTask;
  const before=getSession()||inflightSession;const wasPending=pending;const ticket=++epoch;current=null;inflightSession=null;logoutEpoch=ticket;signInAbort?.abort();notify();
  let task;
  task=(async()=>{
   let revocation='not_requested';
   if(!before)revocation=wasPending||unknown||quarantined.length?'unconfirmed':'not_requested';
   else {const revoked=await discard(before);revocation=revoked&&!wasPending?'confirmed':'unconfirmed'}
   return ticket===epoch?{status:'signed_out',revocation}:{status:'unavailable'};
  })().finally(()=>{if(logoutTask===task)logoutTask=null});
  logoutTask=task;return task;
 }
 // Main-process-only recovery. This provider contract must independently prove
 // revocation; false, errors or no provider leave the lock in place. No IPC.
 async function resolveRevocation(){
  if(pending||logoutTask||resolving||typeof provider.confirmRevocation!=='function')return {status:'unavailable'};
  resolving=true;const ticket=epoch;
  try{
   for(const s of quarantined){if(await provider.confirmRevocation({...s})!==true)return {status:'unavailable'}}
   if(unknown&&await provider.confirmRevocation(null)!==true)return {status:'unavailable'};
   if(ticket!==epoch)return {status:'unavailable'};
   quarantined.length=0;unknown=false;return {status:'resolved'};
  }catch{return {status:'unavailable'}}finally{resolving=false}
 }
 return Object.freeze({getSession,status,login,refresh,logout,resolveRevocation,subscribe});
}
module.exports={createSessionLifecycle};
