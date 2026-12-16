'use strict';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const same=(a,b)=>a&&b&&['operationId','kind','actorId','sessionId'].every(key=>a[key]===b[key]);
/** Called only after the configured Electron instance acquired its ordinary
 * userData single-instance lease. Never accepts a renderer path or receipt. */
async function recoverSessionJournal({journal,trustedAdminActorId,operationId,resolve=false,proveAbsent,terminatePrevious=false,terminateSession}={}){
 if(!journal||!['read','clear'].every(key=>typeof journal[key]==='function')||!uuid(trustedAdminActorId)||typeof resolve!=='boolean'||typeof terminatePrevious!=='boolean'||typeof proveAbsent!=='function')throw Error('invalid_recovery_configuration');
 try{
  const pending=journal.read();if(pending===null)return {ok:true,phase:'no_recovery_needed'};
  if(!uuid(pending.operationId)||!['login','refresh','active'].includes(pending.kind))return {ok:false,phase:'blocked'};
  if(!uuid(pending.actorId)||!uuid(pending.sessionId))return {ok:false,phase:'issuance_unknown',operationId:pending.operationId};
  if(pending.actorId!==trustedAdminActorId)return {ok:false,phase:'blocked'};
  if(resolve&&operationId!==pending.operationId)return {ok:false,phase:'review_mismatch'};
  if(terminatePrevious){
   if(!resolve||operationId!==pending.operationId||pending.kind!=='active'||typeof terminateSession!=='function')return {ok:false,phase:'blocked'};
   if(await terminateSession({...pending})!==true)return {ok:false,phase:'session_not_confirmed',operationId:pending.operationId};
   if(!same(pending,journal.read()))return {ok:false,phase:'journal_changed'};
  }
  const proof=await proveAbsent({actorId:pending.actorId,sessionId:pending.sessionId});
  if(!same(pending,journal.read()))return {ok:false,phase:'journal_changed'};
  if(proof!==true)return {ok:false,phase:'session_not_confirmed',operationId:pending.operationId};
  if(!resolve)return {ok:true,phase:'ready_to_resolve',operationId:pending.operationId};
  journal.clear(pending.operationId);
  return journal.read()===null?{ok:true,phase:'resolved'}:{ok:false,phase:'journal_changed'};
 }catch{return {ok:false,phase:'unavailable'}}
}
module.exports={recoverSessionJournal};
