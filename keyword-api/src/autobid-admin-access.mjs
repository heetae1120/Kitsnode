// Review-only transactional boundary; not mounted to an HTTP route or a database.
// transaction must lock and revalidate session, operator, scope, connection
// and delegation in the same DB transaction as the operation. It must roll back
// on error; browser claims or an in-memory mutex are not authority.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const permissions=Object.freeze({view:'read',save:'configure',start:'start',stop:'stop',report:'report'});
export function createAutobidAdminAccess({enabled=false,transaction}={}){
 if(enabled!==true)return async()=>({ok:false,reason:'disabled'});
 if(typeof transaction!=='function')throw Error('invalid_configuration');
 return async ({actor,scopeId,action,input}={})=>{
  if(!uuid(actor?.id)||!uuid(actor?.sessionId)||!uuid(scopeId)||!Object.hasOwn(permissions,action))return {ok:false,reason:'invalid_request'};
  try{
   return await transaction(async tx=>{
    if(typeof tx?.lockAuthority!=='function'||typeof tx?.perform!=='function')throw Error('invalid_transaction');
    // The authority row must be resolved and locked by server-side identities;
    // it may never be supplied by the caller. Any active KITSNODE operator may
    // access a delegated scope; no per-operator assignment is required. Stop is
    // allowed for a known managed scope even after revocation or disconnection.
    const auth=await tx.lockAuthority({actorId:actor.id,sessionId:actor.sessionId,scopeId});
    if(!auth||auth.sessionActive!==true||auth.operatorActive!==true||auth.scopeKnown!==true)return {ok:false,reason:'not_authorized'};
    if(action!=='stop'&&(auth.connectionActive!==true||auth.delegationActive!==true||!Array.isArray(auth.permissions)||!auth.permissions.includes(permissions[action])))return {ok:false,reason:'not_authorized'};
    // perform must implement its own input validation, idempotency and fences;
    // it executes with the same locked authority and no outside network calls.
    const result=await tx.perform({action,scopeId,actorId:actor.id,sessionId:actor.sessionId,input});
    // A store rejection or malformed result must never be promoted to success.
    // Keep provider/database failure details private at this boundary.
    if(!result||result.ok!==true||!Object.hasOwn(result,'value'))return {ok:false,reason:'operation_failed'};
    return {ok:true,value:result.value};
   });
  }catch{return {ok:false,reason:'unavailable'}}
 };
}
