'use strict';
// Synthetic candidate. Real provider must authenticate and confirm revocations;
// all tokens remain main-process-only. Ambiguous revocations block re-login.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const tokenOK=x=>typeof x==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(x);
const valid=(s,now)=>s&&uuid(s.actorId)&&uuid(s.sessionId)&&tokenOK(s.token)&&Number.isSafeInteger(s.expiresAtMs)&&s.expiresAtMs>now;
function createSessionLifecycle({enabled=false,provider,now=Date.now,journal,confirmJournalRevoked}={}) {
 if(enabled!==true)return Object.freeze({getSession:()=>null,status:()=>({status:'disabled'}),login:async()=>({status:'disabled'}),refresh:async()=>({status:'disabled'}),logout:async()=>({status:'disabled'}),resolveRevocation:async()=>({status:'disabled'}),shutdown:async()=>({status:'disabled'}),subscribe:()=>()=>{}});
 if(!provider||!['signIn','renew','revoke'].every(k=>typeof provider[k]==='function')||typeof now!=='function')throw Error('invalid_configuration');
 if((journal&&!['read','begin','identify','clear'].every(k=>typeof journal[k]==='function'))||(confirmJournalRevoked!==undefined&&typeof confirmJournalRevoked!=='function'))throw Error('invalid_configuration');
 let journalRecord=null,journalBlocked=false;
 if(journal)try{journalRecord=journal.read();journalBlocked=journalRecord!==null}catch{journalBlocked=true}
 let current=null,inflightSession=null,expiredSession=null,epoch=0,pending=false,lastNow=-1,logoutTask=null,logoutEpoch=-1,resolving=false,unknown=false,signInAbort=null,closed=false,shutdownTask=null;
 const beginJournal=(kind,session)=>{if(!journal)return;const operationId=journal.begin({kind,actorId:session?.actorId??null,sessionId:session?.sessionId??null});journalRecord={operationId,kind,actorId:session?.actorId??null,sessionId:session?.sessionId??null}};
 const identifyJournal=session=>{if(!journal)return;journal.identify(journalRecord.operationId,{actorId:session.actorId,sessionId:session.sessionId});journalRecord={...journalRecord,kind:'active',actorId:session.actorId,sessionId:session.sessionId}};
 const clearJournal=()=>{if(!journal||!journalRecord)return;journal.clear(journalRecord.operationId);journalRecord=null;journalBlocked=false};
 const quarantined=[],clockUncertain=new Set(),listeners=new Set(),activeOperations=new Set();
 const notify=event=>{for(const fn of listeners)try{fn(event)}catch{}};
 const subscribe=fn=>{if(typeof fn!=='function')throw Error('invalid_listener');listeners.add(fn);return ()=>listeners.delete(fn)};
 const clock=()=>{let t;try{t=now()}catch{return null}if(!Number.isSafeInteger(t)||t<0||t<lastNow)return null;lastNow=t;return t};
 const getSession=()=>{const t=clock();if(t===null){expiredSession=null;if(current&&tokenOK(current.token)){quarantined.push({...current});clockUncertain.add(current.token);current=null;notify()}return null}if(!valid(current,t)){if(current){if(tokenOK(current.token)){quarantined.push({...current});if(uuid(current.actorId)&&uuid(current.sessionId)&&Number.isSafeInteger(current.expiresAtMs)&&current.expiresAtMs<=t)expiredSession={...current}}else unknown=true;current=null;notify()}return null}return {...current}};
 const status=()=>{const s=getSession();return s?{status:'authenticated',actorId:s.actorId,sessionId:s.sessionId}:pending&&inflightSession?{status:'refreshing',actorId:inflightSession.actorId,sessionId:inflightSession.sessionId}:{status:'signed_out'}};
 const recoveryStatus=()=>{if(journalBlocked||unknown||quarantined.length||(journalRecord&&!current&&!pending))return {status:'recovery_required',reason:journalRecord?.actorId&&journalRecord?.sessionId?'session_confirmation_required':'issuance_unknown'};return {status:'not_required'}};
 // Revoke even if the clock or the expiry is invalid: a token may have been
 // issued successfully. Never return its value or unverified provider errors.
 const discard=async s=>{
  if(!tokenOK(s?.token)){unknown=true;return false}
  const candidate={actorId:s.actorId,sessionId:s.sessionId,token:s.token,expiresAtMs:s.expiresAtMs};
  try{if(await provider.revoke({...candidate})===true)return true}catch{}
  if(!quarantined.some(x=>x.token===candidate.token))quarantined.push(candidate);return false;
 };
 async function login(){
  if(closed||pending||logoutTask||resolving||journalBlocked)return {status:'unavailable'};
  // getSession can quarantine an existing token if the clock fails. Inspect
  // that state only after evaluating it, even if the next clock read recovers.
  const existing=getSession();
  if(existing||unknown||quarantined.length||clock()===null)return {status:'unavailable'};
  const ticket=++epoch;pending=true;current=null;const controller=new AbortController();signInAbort=controller;notify();
  try{if(ticket!==epoch||controller.signal.aborted)return {status:'unavailable'};beginJournal('login');const s=await provider.signIn({signal:controller.signal});if(s&&s.status==='rejected'&&Object.keys(s).length===1){clearJournal();return ticket===epoch?{status:'rejected'}:{status:'unavailable'}}const t=clock();if(ticket!==epoch||t===null||!valid(s,t)){await discard(s);return {status:'unavailable'}}try{identifyJournal(s)}catch{await discard(s);throw Error('journal_unavailable')}current={actorId:s.actorId,sessionId:s.sessionId,token:s.token,expiresAtMs:s.expiresAtMs};return status()}
  catch{unknown=true;if(journal)journalBlocked=true;return {status:'unavailable'}}finally{if(signInAbort===controller)signInAbort=null;pending=false}
 }
 async function refresh(){
  const active=getSession(),t=clock(),expired=!active&&expiredSession&&t!==null&&expiredSession.expiresAtMs<=t&&!clockUncertain.has(expiredSession.token)&&quarantined.length===1&&quarantined[0].token===expiredSession.token?expiredSession:null;
  const before=active||expired;if(closed||!before||pending||logoutTask||resolving||unknown||(quarantined.length&&!expired)||journalBlocked)return {status:'unavailable'};
  const ticket=++epoch;pending=true;current=null;expiredSession=null;inflightSession=before;let renewed=false;
  // Credential replacement still invalidates all in-flight requests. A local
  // telemetry subscriber may preserve continuity only across this verified
  // same-session renewal; no credential material is included in notifications.
  notify(active?Object.freeze({kind:'refresh_started',actorId:before.actorId,sessionId:before.sessionId}):undefined);
   try{if(ticket!==epoch)return {status:'unavailable'};beginJournal('refresh',before);const s=await provider.renew({...before});const t=clock();if(ticket!==epoch||t===null||!valid(s,t)||s.actorId!==before.actorId||s.sessionId!==before.sessionId){await discard(s);if(ticket===epoch&&s?.token!==before.token)await discard(before);return {status:'unavailable'}}try{identifyJournal(s)}catch{await discard(s);throw Error('journal_unavailable')}if(expired)for(let i=quarantined.length-1;i>=0;i--)if(quarantined[i].token===before.token)quarantined.splice(i,1);current={actorId:s.actorId,sessionId:s.sessionId,token:s.token,expiresAtMs:s.expiresAtMs};renewed=true;notify(Object.freeze({kind:'refresh_succeeded',actorId:s.actorId,sessionId:s.sessionId}));return ticket===epoch?status():{status:'unavailable'}}
  catch{unknown=true;if(journal)journalBlocked=true;if(ticket===epoch){await discard(before);if(ticket===epoch&&!closed&&quarantined.every(s=>s.token===before.token)&&typeof provider.confirmRenewalRevoked==='function'&&await provider.confirmRenewalRevoked({...before})===true&&ticket===epoch){try{clearJournal();for(let i=quarantined.length-1;i>=0;i--)if(quarantined[i].token===before.token)quarantined.splice(i,1);unknown=false;}catch{journalBlocked=true;}}}return {status:'unavailable'}}finally{pending=false;inflightSession=null;if(!renewed&&ticket===epoch)notify(Object.freeze({kind:'refresh_failed',actorId:before.actorId,sessionId:before.sessionId}));}
 }
 function logout(){
  // Publish the shared task before notifications: a synchronous subscriber
  // may itself request logout and must join the same revocation.
  if(logoutTask&&logoutEpoch===epoch)return logoutTask;
  const before=getSession()||inflightSession;const wasPending=pending;const ticket=++epoch;current=null;expiredSession=null;inflightSession=null;logoutEpoch=ticket;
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
   // A lost logout response can leave one exact session quarantined even
   // though the provider finished closing it. Independently confirm absence
   // while this logout still owns the same operation, without issuing a token.
   const unresolved=quarantined[0],record=journalRecord;
   if(!revokedAll&&!wasPending&&!unknown&&!journalBlocked&&quarantined.length===1&&!clockUncertain.size&&record?.kind==='active'&&unresolved?.actorId===record.actorId&&unresolved.sessionId===record.sessionId){
    try{
     const proven=typeof provider.confirmLogoutRevoked==='function'
      ?await provider.confirmLogoutRevoked({...unresolved})
      :await confirmJournalRevoked?.({...record});
     if(proven===true&&ticket===epoch&&journalRecord===record&&quarantined.length===1&&quarantined[0]===unresolved){
      quarantined.pop();revokedAll=true;
     }
    }catch{}
   }
   let revocation=wasPending||unknown||quarantined.length||!revokedAll||journalBlocked||(journalRecord&&!candidates.length)?'unconfirmed':candidates.length?'confirmed':'not_requested';
   if(revocation==='confirmed')try{clearJournal()}catch{journalBlocked=true;revocation='unconfirmed'};
   return ticket===epoch?{status:'signed_out',revocation}:{status:'unavailable'};
  })().then(result=>{if(logoutTask===task)logoutTask=null;settle(result)},()=>{if(logoutTask===task)logoutTask=null;settle({status:'unavailable'})});
  return task;
 }
 // Main-process-only recovery. This provider contract must independently prove
 // revocation; false, errors or no provider leave the lock in place. No IPC.
 async function resolveRevocation(){
  if(closed||pending||logoutTask||resolving||(!journalBlocked&&typeof provider.confirmRevocation!=='function'))return {status:'unavailable'};
  resolving=true;const ticket=epoch;
  try{
   if(journalBlocked){
    // After a crash there may be no token or even a known session ID. Only a
    // trusted independent reconciliation can prove this exact issuance attempt
    // has no live session. Never revoke all sessions of the administrator.
    if(!journalRecord||typeof confirmJournalRevoked!=='function'||await confirmJournalRevoked({...journalRecord})!==true||ticket!==epoch)return {status:'unavailable'};
    const disk=journal.read();if(!disk||['operationId','kind','actorId','sessionId'].some(key=>disk[key]!==journalRecord[key]))return {status:'unavailable'};
   }
   for(const s of quarantined){if(await provider.confirmRevocation({...s})!==true)return {status:'unavailable'}}
   if(unknown&&await provider.confirmRevocation(null)!==true)return {status:'unavailable'};
   if(ticket!==epoch)return {status:'unavailable'};
   if(journalRecord)clearJournal();
   quarantined.length=0;clockUncertain.clear();unknown=false;return {status:'resolved'};
  }catch{return {status:'unavailable'}}finally{resolving=false}
 }
 // A known session can be reconciled only with independent main-process proof.
 async function reconcileRecovery(){
  const record=journalRecord;
  if(closed||pending||current||resolving||logoutTask||!uuid(record?.actorId)||!uuid(record?.sessionId))return;
  if(unknown||quarantined.length){
   const candidate=quarantined[0];
   const confirm=record.kind==='refresh'?provider.confirmRenewalRevoked
    :record.kind==='active'&&!unknown?provider.confirmLogoutRevoked:undefined;
   if(!candidate||clockUncertain.size||quarantined.some(s=>s.token!==candidate.token)||candidate.actorId!==record.actorId||candidate.sessionId!==record.sessionId||typeof confirm!=='function')return;
   const ticket=epoch;resolving=true;
   try{if(await confirm.call(provider,{...candidate})!==true||ticket!==epoch||closed||pending)return;
    const disk=journal.read();if(!disk||['operationId','kind','actorId','sessionId'].some(key=>disk[key]!==record[key]))return;
    clearJournal();quarantined.length=0;unknown=false;
   }catch{}finally{resolving=false}return;
  }
  if(!journalBlocked||typeof confirmJournalRevoked!=='function')return;
  await resolveRevocation();
 }
 // Track sign-in/refresh so a normal process shutdown can wait for any late
 // issuance and its cleanup. Callers must impose a timeout and record ambiguity.
 const track=fn=>(...args)=>{const task=fn(...args);activeOperations.add(task);task.then(()=>activeOperations.delete(task),()=>activeOperations.delete(task));return task};
 const trackedLogin=track(login),trackedRefresh=track(refresh);
 function shutdown(){if(shutdownTask)return shutdownTask;closed=true;shutdownTask=Promise.resolve().then(async()=>{const result=await logout();await Promise.allSettled([...activeOperations]);if(pending||unknown||quarantined.length||result?.status!=='signed_out')return {status:'signed_out',revocation:'unconfirmed'};return result});return shutdownTask}
 return Object.freeze({getSession,status,recoveryStatus,reconcileRecovery,login:trackedLogin,refresh:trackedRefresh,logout,resolveRevocation,shutdown,subscribe});
}
module.exports={createSessionLifecycle};
