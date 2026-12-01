import {evaluateCronHealth} from './autobid-cron-watchdog-candidate.mjs';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const allowedBlockers=new Set(['invalid_rule','clock_unavailable','rank_estimate_unavailable','rank_target_above_cap','current_outside_bounds','source_unavailable','atomic_update_unavailable','write_permission_unverified','campaign_status_unverified','provider_strategy_unverified','snapshot_invalid','snapshot_stale','desired_bid_invalid','target_changed_during_read','adgroup_inactive','adgroup_lock_unverified','target_inactive','product_lock_unverified','individual_bid_conversion_required','current_bid_unavailable']);
// This validates a read-only result, not a rule's authorization or its cap.
// The DB checks the assigned scope and its actual limits when recording it.
const safeBid=n=>n===null||(Number.isSafeInteger(n)&&n>=50&&n<=5000&&n%10===0);

// Server-only formal DB contract; both operations revalidate the administrator
// and current session in the DB. It cannot send provider requests.
export function createFormalMockAdminCandidate({enabled=false,verifySession,readOperators,serviceClient,scopeId,clock=Date.now,staleAfterSeconds,maxSnapshotAgeMs,tickDeadlineMs}={}){
 if(enabled!==true)return Object.freeze({status:async()=>({ok:false,reason:'disabled'}),control:async()=>({ok:false,reason:'disabled'}),latest:async()=>({ok:false,reason:'disabled'})});
 if(![verifySession,readOperators,clock].every(x=>typeof x==='function')||typeof serviceClient?.rpc!=='function'||!Number.isSafeInteger(staleAfterSeconds)||staleAfterSeconds<60||staleAfterSeconds>86400||![maxSnapshotAgeMs,tickDeadlineMs].every(n=>Number.isSafeInteger(n)&&n>0&&n<=86400000))throw TypeError('invalid_configuration');
 async function context(token){
  if(typeof token!=='string'||!token)return null;
  const raw=readOperators();if(typeof raw!=='string')return null;
  const operators=raw.split(',').map(x=>x.trim().toLowerCase());if(!operators.length||!operators.every(uuid)||new Set(operators).size!==operators.length)return null;
  const actor=await verifySession(token);
  if(!uuid(actor?.id)||!uuid(actor?.sessionId)||!operators.includes(actor.id.toLowerCase())||readOperators()!==raw)return null;
  return {actor,operators,raw};
 }
 async function unchanged(token,c){const a=await verifySession(token);return a?.id===c.actor.id&&a?.sessionId===c.actor.sessionId&&readOperators()===c.raw}
 return Object.freeze({
  async status({token}={}){try{
   const c=await context(token);if(!c)return {ok:false,reason:'unauthorized'};
   const {data,error}=await serviceClient.rpc('kits_formal_mock_admin_status',{p_actor:c.actor.id,p_session:c.actor.sessionId,p_operators:c.operators,p_stale_after_seconds:staleAfterSeconds});
   if(error||!data||!['enabled','stopped'].includes(data.control))return {ok:false,reason:'unavailable'};
   if(!await unchanged(token,c))return {ok:false,reason:'unauthorized'};
   return {ok:true,mode:'shadow',execution:'disabled',control:data.control,...evaluateCronHealth(data.health,{nowMs:clock(),maxSnapshotAgeMs,tickDeadlineMs})};
  }catch{return {ok:false,reason:'unavailable'}}},
  async control({token,operationId,running}={}){try{
   if(!uuid(operationId)||typeof running!=='boolean')return {ok:false,reason:'invalid_input'};
   const c=await context(token);if(!c)return {ok:false,reason:'unauthorized'};
   const {data,error}=await serviceClient.rpc('kits_formal_mock_control',{p_actor:c.actor.id,p_session:c.actor.sessionId,p_operators:c.operators,p_enabled:running,p_operation:operationId});
   return !error&&data===true?{ok:true,mode:'shadow',execution:'disabled'}:{ok:false,reason:'rejected'};
  }catch{return {ok:false,reason:'unavailable'}}},
  async latest({token}={}){try{
   if(!uuid(scopeId))return {ok:false,reason:'unavailable'};
   const c=await context(token);if(!c)return {ok:false,reason:'unauthorized'};
   const {data,error}=await serviceClient.rpc('kits_formal_mock_latest',{p_actor:c.actor.id,p_session:c.actor.sessionId,p_operators:c.operators,p_scope:scopeId});
   if(error||data?.ok!==true||data.mode!=='shadow'||data.execution!=='disabled'||!Object.hasOwn(data,'latest'))return {ok:false,reason:'unavailable'};
   const x=data.latest;
   if(x!==null&&(!x||!Number.isSafeInteger(x.tickMs)||x.tickMs<0||x.tickMs%60000!==0||!safeBid(x.currentBid)||!safeBid(x.proposedBid)||!Array.isArray(x.blockers)||x.blockers.length>16||x.blockers.some(v=>!allowedBlockers.has(v))))return {ok:false,reason:'unavailable'};
   if(!await unchanged(token,c))return {ok:false,reason:'unauthorized'};
   return {ok:true,mode:'shadow',execution:'disabled',latest:x===null?null:{tickMs:x.tickMs,currentBid:x.currentBid,proposedBid:x.proposedBid,blockers:[...x.blockers]}};
  }catch{return {ok:false,reason:'unavailable'}}},
 });
}
