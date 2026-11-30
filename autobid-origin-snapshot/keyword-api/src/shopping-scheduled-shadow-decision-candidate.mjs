import {compareDeviceRankEstimates} from './dual-device-estimate.mjs';
import {assessIndividualBidSafety} from './individual-bid-safety.mjs';

// Read-only decision for a durable shadow claim. Nothing here can send a bid.
// Rank estimates are descriptive, not a guarantee of any achieved position.
const bid=n=>Number.isSafeInteger(n)&&n>=50&&n<=100000&&n%10===0;
const step=n=>Number.isSafeInteger(n)&&n>=10&&n<=100000&&n%10===0;
const position=n=>Number.isSafeInteger(n)&&n>=1&&n<=4;
const blocked=reason=>({status:'shadow_only',execution:'disabled',proposedBid:null,blockers:[reason],rankGuaranteed:false});

export function createScheduledShadowDecision({readRule,readSnapshot,estimate,now=Date.now}={}){
 if(![readRule,readSnapshot,estimate,now].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 return async function simulate(claim){
  try{
   const rule=await readRule(claim);
   if(!rule||rule.id!==claim.ruleId||rule.connectionId!==claim.connectionId||rule.version!==claim.ruleVersion||rule.mode!=='shadow'||rule.targetType!=='product'||!/^nad-[A-Za-z0-9-]{1,100}$/.test(rule.targetId||'')||!/^grp-[A-Za-z0-9-]{1,100}$/.test(rule.groupId||'')||!['reference','rank'].includes(rule.strategy)||![rule.minBid,rule.maxBid].every(bid)||!step(rule.maxChange)||rule.minBid>rule.maxBid||(rule.strategy==='reference'&&!bid(rule.referenceBid))||(rule.strategy==='rank'&&(!position(rule.pcPosition)||!position(rule.mobilePosition))))return blocked('invalid_rule');
   const startedAt=now();if(!Number.isSafeInteger(startedAt)||startedAt<0)return blocked('clock_unavailable');
   const first=await readSnapshot(rule,claim),second=await readSnapshot(rule,claim);
   const estimates=rule.strategy==='rank'?await Promise.all([estimate(rule,'PC',claim),estimate(rule,'MOBILE',claim)]):null;
   const finishedAt=now();if(!Number.isSafeInteger(finishedAt)||finishedAt<startedAt)return blocked('clock_unavailable');
   const quote=estimates?compareDeviceRankEstimates({kind:'product',targetId:rule.targetId,pc:estimates[0],mobile:estimates[1],maxBid:rule.maxBid,nowMs:finishedAt}):null;
   if(estimates&&(quote.status!=='comparison_available'||quote.pc.position!==rule.pcPosition||quote.mobile.position!==rule.mobilePosition))return blocked('rank_estimate_unavailable');
   if(quote&&!quote.bothEstimatesWithinCap)return blocked('rank_target_above_cap');
   const current=second?.target?.useGroupBid===false?second.target.bid:null;
   if(!bid(current)||current<rule.minBid||current>rule.maxBid)return blocked('current_outside_bounds');
   const referenceBid=quote?quote.higherEstimate:rule.referenceBid;
   const desired=Math.max(rule.minBid,Math.min(rule.maxBid,referenceBid));
   const proposedBid=current+Math.max(-rule.maxChange,Math.min(rule.maxChange,desired-current));
   const safety=assessIndividualBidSafety({kind:'product',targetId:rule.targetId,groupId:rule.groupId,first,second,startedAt,finishedAt,desiredBid:proposedBid});
   const critical=safety.blockers.filter(x=>!['atomic_update_unavailable','write_permission_unverified','campaign_status_unverified','provider_strategy_unverified'].includes(x));
   if(critical.length)return {status:'shadow_only',execution:'disabled',currentBid:current,proposedBid:null,blockers:critical,rankGuaranteed:false};
   return {status:'shadow_only',execution:'disabled',currentBid:current,proposedBid,referenceBid,...(quote?{pcPosition:rule.pcPosition,mobilePosition:rule.mobilePosition,simultaneousRank:'unverified'}:{}),rankGuaranteed:false,blockers:safety.blockers};
  }catch{return blocked('source_unavailable')}
 };
}
