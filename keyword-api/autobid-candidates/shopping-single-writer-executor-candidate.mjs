// Isolated architecture candidate. No route, scheduler or real writer is wired.
// The advertiser's single-writer agreement reduces conflicts; it cannot stop
// changes through Naver UI or another API client. There is NO provider CAS:
// an external write may still occur between the last read and this PUT.
// A production store must durably serialize each target, verify identity,
// consent, single-writer agreement, schedule and rule version during claim and
// markSending, audit intent before network I/O, and pause/reconcile ambiguous
// attempts without retry. These requirements cannot be proven by this module.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const id=(v,p)=>typeof v==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(v);
const bid=v=>Number.isSafeInteger(v)&&v>=50&&v<=100000&&v%10===0;
const step=v=>Number.isSafeInteger(v)&&v>=10&&v<=100000&&v%10===0;
const customer=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v);
const result=(status,reason)=>({status,reason,retry:'disabled',providerAtomicity:'unverified'});

export function createShoppingSingleWriterExecutor({enabled=false,store,read,propose,write,now=Date.now}={}){
 if(!store||!['claim','markSending','finish'].every(k=>typeof store[k]==='function')||![read,propose,write,now].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 return async function execute({ruleId}={}){
  if(enabled!==true)return result('blocked','disabled');
  if(!uuid(ruleId))return result('blocked','invalid_input');
  let c;
  try{c=await store.claim({ruleId})}catch{return result('unconfirmed','claim_unavailable')}
  if(c===null)return result('skipped','not_eligible_or_busy');
  const done=async(status,reason)=>{try{return await store.finish({attemptId:c.attemptId,status,reason})===true?result(status,reason):result('unconfirmed','audit_unavailable')}catch{return result('unconfirmed','audit_unavailable')}};
  if(!uuid(c?.attemptId)||c.ruleId!==ruleId||!customer(c.customerId)||!id(c.campaignId,'cmp')||!id(c.groupId,'grp')||!id(c.productId,'nad')||!Number.isSafeInteger(c.ruleVersion)||c.ruleVersion<0||!bid(c.confirmedBid)||!bid(c.minBid)||!bid(c.maxBid)||c.minBid>c.maxBid||!step(c.maxChange)||c.confirmedBid<c.minBid||c.singleWriterAgreement!==true)return done('blocked','claim_invalid');
  // A lower new window cap can leave the already-confirmed bid above that cap.
  // Do not increase it, send a still-over-cap gradual decrease, or silently
  // exceed the configured change step to reach the cap. An operator must
  // resolve the mismatch before this candidate can make another proposal.
  if(c.confirmedBid>c.maxBid)return done('blocked','current_bid_above_cap');
  const snapshotValid=s=>{
   const t=now();return Number.isSafeInteger(t)&&s&&s.customerId===c.customerId&&s.campaignId===c.campaignId&&s.groupId===c.groupId&&s.productId===c.productId&&s.groupCampaignId===c.campaignId&&s.productGroupId===c.groupId&&s.productType==='SHOPPING_PRODUCT_AD'&&s.campaignActive===true&&s.groupActive===true&&s.productActive===true&&s.naverAutoBidInactive===true&&s.useGroupBid===false&&bid(s.bid)&&Number.isSafeInteger(s.observedAt)&&s.observedAt<=t&&t-s.observedAt<=30000;
  };
  let first,second,next;
  try{
   first=await read(c);if(!snapshotValid(first))return await done('blocked','state_unverified');
   if(first.bid!==c.confirmedBid)return await done('paused','external_change_detected');
   next=await propose(c,first);
   if(!bid(next)||next<c.minBid||next>c.maxBid||Math.abs(next-first.bid)>c.maxChange)return await done('blocked','proposal_invalid');
   if(next===first.bid)return await done('unchanged','within_target');
   second=await read(c);if(!snapshotValid(second))return await done('blocked','state_unverified');
   if(second.bid!==first.bid)return await done('paused','external_change_detected');
  }catch{return await done('blocked','read_or_proposal_unavailable')}
  // Must transactionally recheck all controls and record immutable intent.
  // This is not atomic with the provider's ordinary PUT.
  try{if(await store.markSending({attemptId:c.attemptId,ruleVersion:c.ruleVersion,beforeBid:second.bid,proposedBid:next})!==true)return await done('blocked','control_changed')}catch{return result('unconfirmed','intent_unavailable')}
  let response;
  try{response=await write({customerId:c.customerId,campaignId:c.campaignId,groupId:c.groupId,productId:c.productId,expectedBid:second.bid,newBid:next})}catch{return await done('unconfirmed','write_unconfirmed')}
  if(response?.status!=='accepted')return await done('unconfirmed','write_unconfirmed');
  let after;
  try{after=await read(c)}catch{return await done('unconfirmed','verification_unavailable')}
  if(!snapshotValid(after)||after.bid!==next)return await done('unconfirmed','verification_mismatch');
  return await done('applied','verified_observation');
 };
}
