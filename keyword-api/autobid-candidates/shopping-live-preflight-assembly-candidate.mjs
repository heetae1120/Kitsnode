// Review-only, default OFF. This composes two read-only candidates. It is not
// mounted on an operational route and provides no provider mutation method.
import {createLiveBidObservationCandidate} from './shopping-live-observation-candidate.mjs';
import {createLiveShoppingSnapshot} from './shopping-live-snapshot-candidate.mjs';

const fields=['ruleId','ruleRevision','controlGeneration','ruleGeneration','connectionId','connectionRevision','customerId','campaignId','groupId','productId'];
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const equal=(a,b)=>fields.every(k=>a?.[k]===b?.[k]);

export function createLivePreflightAssemblyCandidate({enabled=false,loadAuthorizedRule,readerForCustomer,storeObservation,newId=()=>crypto.randomUUID(),now=Date.now}={}){
 if(![loadAuthorizedRule,readerForCustomer,storeObservation,newId,now].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 const readSnapshot=async target=>{
  // An ephemeral read identifier is never treated as an execution attempt.
  const readId=newId();if(!uuid(readId))throw Error('preflight_unavailable');
  const claim=Object.freeze({...target,ruleVersion:target.ruleRevision,attemptId:readId});
  const read=createLiveShoppingSnapshot({now,readerForCustomer,authorizeClaim:async supplied=>{
   if(supplied!==claim)throw Error('preflight_unavailable');
   const current=await loadAuthorizedRule({ruleId:target.ruleId,ruleRevision:target.ruleRevision});
   if(current?.liveAuthorized!==true||!equal(current,target))throw Error('preflight_unavailable');
   return claim;
  }});
  const snapshot=await read(claim);
  return Object.freeze({...target,...snapshot});
 };
 return createLiveBidObservationCandidate({enabled,loadAuthorizedRule,readSnapshot,storeObservation,now});
}
