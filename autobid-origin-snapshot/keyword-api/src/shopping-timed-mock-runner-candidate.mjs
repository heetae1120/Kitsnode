import {randomUUID} from 'node:crypto';
import {createScheduledShadowDecision} from './shopping-scheduled-shadow-decision-candidate.mjs';

// Mock-only orchestration for 06 timed_* RPCs. DB selects the current tick and
// independently rechecks consent, binding, saved time window and version at
// every load and append. Never accepts a client clock or a provider writer.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const outcome=(status,reason)=>({status,execution:'disabled',retry:'disabled',...(reason?{reason}:{})});
export function createTimedMockRunner({enabled=false,store,provider,newId=randomUUID,now=Date.now}={}){
 if(!store||!['claim','append'].every(k=>typeof store[k]==='function')||!provider||!['readRule','readSnapshot','estimate'].every(k=>typeof provider[k]==='function')||typeof newId!=='function'||typeof now!=='function')throw TypeError('invalid_dependencies');
 return async function run({ruleId,ruleVersion}={}){
  if(enabled!==true)return outcome('blocked','disabled');
  if(!uuid(ruleId)||!Number.isSafeInteger(ruleVersion)||ruleVersion<0)return outcome('blocked','invalid_input');
  let claimId;try{claimId=newId()}catch{return outcome('blocked','invalid_id')};if(!uuid(claimId))return outcome('blocked','invalid_id');
  let response;try{response=await store.claim({claimId,ruleId,ruleVersion})}catch{return outcome('unconfirmed','claim_unavailable')}
  if(response===null)return outcome('skipped','not_eligible_or_busy');
  if(response?.claimId!==claimId||!Number.isSafeInteger(response.tickMs)||response.tickMs<0||response.tickMs%60000!==0)return outcome('unconfirmed','invalid_claim');
  const claim=Object.freeze({claimId,ruleId,ruleVersion,tickMs:response.tickMs});
  let rule,decision;try{
   rule=await provider.readRule(claim);
   if(!uuid(rule?.connectionId))return outcome('unconfirmed','invalid_scope');
   const context=Object.freeze({...claim,connectionId:rule.connectionId});
   decision=await createScheduledShadowDecision({readRule:async()=>provider.readRule(context),readSnapshot:provider.readSnapshot,estimate:provider.estimate,now})(context);
  }catch{return outcome('unconfirmed','simulation_unavailable')}
  if(!rule||decision?.status!=='shadow_only'||decision?.execution!=='disabled'||!Array.isArray(decision.blockers))return outcome('unconfirmed','invalid_simulation');
  // 06 accepts only this whitelist. Absence of safe numbers is explicit null;
  // the DB independently validates rank, bounds, step, window and blockers.
  const result={status:'shadow_only',execution:'disabled',currentBid:Number.isSafeInteger(decision.currentBid)?decision.currentBid:null,proposedBid:Number.isSafeInteger(decision.proposedBid)?decision.proposedBid:null,referenceBid:Number.isSafeInteger(decision.referenceBid)?decision.referenceBid:null,pcPosition:rule.pcPosition,mobilePosition:rule.mobilePosition,rankGuaranteed:false,simultaneousRank:'unverified',blockers:decision.blockers};
  try{return await store.append({...claim,result})===true?outcome('recorded'):outcome('unconfirmed','state_changed_or_history_unavailable')}catch{return outcome('unconfirmed','history_unavailable')}
 };
}
