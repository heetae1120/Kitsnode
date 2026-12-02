import {validTimeWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
import {compareDeviceRankEstimates} from './dual-device-estimate.mjs';

// Pure, read-only calculation. It cannot start a job or authorize any provider
// request. Callers must load the state from trusted storage and recheck it at
// their transactional boundary; a supplied boolean is not an authorization.
const amount=n=>Number.isSafeInteger(n)&&n>=50&&n<=100000&&n%10===0;
const changeAmount=n=>Number.isSafeInteger(n)&&n>=10&&n<=100000&&n%10===0;
const productId=x=>typeof x==='string'&&/^nad-[A-Za-z0-9-]{1,100}$/.test(x);
const result=(status,reason)=>({status,reason,execution:'disabled',proposedBid:null,rankGuaranteed:false});

/**
 * Returns a timed shopping-product price proposal, or a reason to skip/block.
 * `nowMs` and fetchedAt are trusted server timestamps, never browser input.
 * Estimate request recency cannot establish the age or accuracy of Naver's
 * underlying model, or guarantee either device's achieved rank.
 */
export function calculateTimedBidProposal({enabled=false,running=false,rule,nowMs,currentBid,pcEstimate,mobileEstimate,estimateDeviceBindingPolicy='provider_echo'}={}){
 if(enabled!==true)return result('blocked','disabled');
 if(running!==true)return result('skipped','stopped');
 if(!rule||!productId(rule.productId)||rule.timezone!=='Asia/Seoul'||!amount(rule.minBid)||!amount(rule.maxBid)||rule.minBid>rule.maxBid||!changeAmount(rule.maxChange)||!validTimeWindows(rule.windows,rule.minBid,rule.maxBid))return result('blocked','invalid_rule');
 if(!Number.isSafeInteger(nowMs)||nowMs<0||nowMs>8640000000000000-32400000)return result('blocked','clock_unavailable');
 // South Korea is UTC+09:00 with no DST in this schedule contract. Day 0 is Monday.
 const local=new Date(nowMs+32400000),day=(local.getUTCDay()+6)%7,minute=local.getUTCHours()*60+local.getUTCMinutes();
 const window=rule.windows.find(w=>w.day===day&&w.startMinute<=minute&&minute<w.endMinute);
 if(!window)return result('skipped','outside_schedule');
 if(!amount(currentBid)||currentBid<rule.minBid||currentBid>window.maxBid)return result('blocked','current_outside_bounds');
 const quote=compareDeviceRankEstimates({kind:'product',targetId:rule.productId,pc:pcEstimate,mobile:mobileEstimate,maxBid:window.maxBid,nowMs,maxAgeMs:300000,deviceBindingPolicy:estimateDeviceBindingPolicy});
 if(quote.status!=='comparison_available'||quote.pc.position!==window.pcRank||quote.mobile.position!==window.mobileRank)return result('blocked','rank_estimate_unavailable');
 if(!quote.bothEstimatesWithinCap)return result('blocked','rank_target_above_cap');
 const desiredBid=Math.max(rule.minBid,quote.higherEstimate);
 const proposedBid=currentBid+Math.max(-rule.maxChange,Math.min(rule.maxChange,desiredBid-currentBid));
 return {status:proposedBid===currentBid?'unchanged':'proposed',execution:'disabled',currentBid,referenceBid:quote.higherEstimate,proposedBid,pcPosition:window.pcRank,mobilePosition:window.mobileRank,windowMaxBid:window.maxBid,rankGuaranteed:false,simultaneousRank:'unverified',estimateSourceAge:'unverified',requiresReview:['estimate_validity','authorization','target_state','write_race'],...(quote.deviceBinding?{estimateDeviceBinding:quote.deviceBinding}:{})};
}
