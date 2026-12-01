// Read-only decision helper for a future single-writer monitor. This module is
// not an execution gate: a durable server transaction must enforce the returned
// hold against all workers before any future provider request. It has no writer,
// scheduler, notification sender, authority to resolve attempts, or DB access.
// A matching GET never proves the cause or final outcome of an uncertain PUT.
const id=(value,prefix)=>typeof value==='string'&&new RegExp(`^${prefix}-[A-Za-z0-9-]{1,100}$`).test(value);
const account=value=>typeof value==='string'&&/^[1-9][0-9]{0,15}$/.test(value);
const bid=value=>Number.isSafeInteger(value)&&value>=50&&value<=100000&&value%10===0;
const hold=reason=>({status:'hold',reason,requiresReview:true,automaticRetry:false,execution:'disabled'});

export function assessShoppingBidObservation({target,baseline,observation,unresolved,nowMs,maxAgeMs=30000}={}){
 if(!target||!account(target.customerId)||!id(target.campaignId,'cmp')||!id(target.groupId,'grp')||!id(target.productId,'nad')||!Number.isSafeInteger(nowMs)||nowMs<=0||!Number.isSafeInteger(maxAgeMs)||maxAgeMs<=0||maxAgeMs>300000)return hold('invalid_monitor_input');
 // An unresolved operation takes priority even if an observation appears to
 // match a previous or intended price: that observation cannot resolve it.
 if(unresolved!==false)return hold(unresolved===true?'unresolved_attempt':'attempt_status_unverified');
 const matches=x=>x&&x.customerId===target.customerId&&x.campaignId===target.campaignId&&x.groupId===target.groupId&&x.productId===target.productId;
 if(!matches(baseline)||baseline.outcome!=='confirmed' || baseline.useGroupBid!==false||!bid(baseline.bid)||!Number.isSafeInteger(baseline.confirmedAtMs)||baseline.confirmedAtMs<=0||baseline.confirmedAtMs>nowMs)return hold('baseline_unverified');
 if(!matches(observation)||!Number.isSafeInteger(observation.fetchedAtMs)||observation.fetchedAtMs<baseline.confirmedAtMs||observation.fetchedAtMs>nowMs||nowMs-observation.fetchedAtMs>maxAgeMs||typeof observation.useGroupBid!=='boolean')return hold('observation_unverified');
 if(observation.useGroupBid!==false)return hold('bid_mode_changed');
 if(!bid(observation.bid))return hold('observation_unverified');
 if(observation.bid!==baseline.bid)return hold('bid_changed');
 // Match only establishes equality at read time; it does not lock the provider
 // or prevent a different writer from changing the bid after this observation.
 return {status:'matched',reason:'observed_match',requiresReview:false,automaticRetry:false,execution:'disabled'};
}
