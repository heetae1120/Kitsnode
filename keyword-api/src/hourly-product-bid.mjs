import {evaluateShadowSchedule,SHADOW_SCHEDULE_TIMEZONE} from './shadow-weekly-schedule.mjs';

const validId=(value,prefix)=>typeof value==='string'&&new RegExp('^'+prefix+'-[A-Za-z0-9-]{1,100}$').test(value);
const bid=value=>Number.isSafeInteger(value)&&value>=50&&value<=100000&&value%10===0;
const hour=ms=>Math.floor(ms/3600000)*3600000;
const validTime=ms=>Number.isSafeInteger(ms)&&ms>=0&&ms<=8.64e15;
const blank='0'.repeat(168);
const skip=reason=>({status:'skipped',reason});
const blocked=reason=>({status:'blocked',reason});

function validPolicy(policy){
 const {accountId,campaignId,groupId,productId,minBid,maxBid,maxStep,maxDailyBudget,times}=policy||{};
 return typeof accountId==='string'&&/^[1-9][0-9]{0,15}$/.test(accountId)&&
  validId(campaignId,'cmp')&&validId(groupId,'grp')&&validId(productId,'nad')&&
  [minBid,maxBid].every(bid)&&minBid<=maxBid&&Number.isSafeInteger(maxStep)&&maxStep>=10&&maxStep<=100000&&maxStep%10===0&&
  Number.isSafeInteger(maxDailyBudget)&&maxDailyBudget>0&&Array.isArray(times)&&times.length===168&&
  Array.from(times).every(x=>x===null||bid(x)&&x>=minBid&&x<=maxBid);
}

export function planHourlyProductBid(policy,now){
 if(!validPolicy(policy)||!validTime(now))return blocked('invalid_policy_or_clock');
 const slot=evaluateShadowSchedule({timezone:SHADOW_SCHEDULE_TIMEZONE,slots:blank},now);
 if(slot.status==='invalid')return blocked('invalid_clock');
 const desiredBid=policy.times[slot.slotIndex];
 return {status:desiredBid===null?'off':'scheduled',slotStartMs:hour(now),slotIndex:slot.slotIndex,desiredBid};
}

function checkState(observed,scope,now,slotStartMs,cap){
 if(!observed||!Object.keys(scope).every(k=>observed[k]===scope[k]))return 'target_mismatch';
 if(!validTime(observed.observedAt)||hour(observed.observedAt)!==slotStartMs||
   observed.observedAt>now||now-observed.observedAt>30000)return 'data_stale';
 if(![observed.campaignStatus,observed.groupStatus,observed.productStatus].every(x=>x==='ELIGIBLE'))return 'target_not_eligible';
 if(observed.providerAutobid!==false)return 'provider_automation_not_off';
 if(observed.useGroupBid!==false)return 'individual_bid_required';
 if(!Number.isSafeInteger(observed.dailyBudget)||observed.dailyBudget<=0||observed.dailyBudget>cap)return 'daily_budget_unverified_or_over_limit';
 return bid(observed.currentBid)?null:'bid_unverified';
}

// Single approved product. No implicit scheduler, credentials, or provider wiring.
// authorize must load current server-side scope, revision and stop state. The final
// check is immediately before calling the adapter; it cannot revoke an in-flight PUT.
export async function runHourlyProductBid({
 policy,mode='shadow',exclusiveControl=false,clock=Date.now,authorize,readState,writeAdapter,journal,
}={}){
 if(!['shadow','apply'].includes(mode)||!policy||!Number.isSafeInteger(policy.revision)||policy.revision<1||
   typeof clock!=='function'||typeof authorize!=='function'||typeof readState!=='function'||
   typeof journal?.claim!=='function'||mode==='apply'&&(exclusiveControl!==true||typeof writeAdapter?.changeAndVerify!=='function')){
  return blocked('invalid_configuration');
 }
 const now=clock();
 const plan=planHourlyProductBid(policy,now);
 if(plan.status==='off')return skip('off_hour_hold_last_bid');
 if(plan.status!=='scheduled')return plan;
 const {accountId,campaignId,groupId,productId,minBid,maxBid,maxStep,maxDailyBudget,revision}=policy;
 const scope=Object.freeze({accountId,campaignId,groupId,productId});
 const {slotStartMs,slotIndex,desiredBid}=plan;
 const context=Object.freeze({...scope,revision,mode,slotStartMs,slotIndex,desiredBid});
 let claim;
 try{claim=await journal.claim(context)}catch{return blocked('journal_unavailable')}
 if(claim?.status==='duplicate')return skip('slot_already_processed');
 if(claim?.status!=='claimed'||typeof claim.finish!=='function')return blocked('target_busy_or_requires_review');
 let writeStarted=false;
 const run=async()=>{
  const inHour=ms=>validTime(ms)&&ms>=now&&hour(ms)===slotStartMs;
  if(!inHour(clock()))return skip('hour_expired');
  if(await authorize(context)!==true)return blocked('not_authorized_or_stopped');
  const observed=await readState(scope);
  const checkedAt=clock();
  if(!inHour(checkedAt))return skip('hour_expired');
  const reason=checkState(observed,scope,checkedAt,slotStartMs,maxDailyBudget);
  if(reason)return blocked(reason);
  const current=observed.currentBid;
  if(current<minBid||current>maxBid)return blocked('current_bid_outside_bounds');
  const proposedBid=current+Math.max(-maxStep,Math.min(maxStep,desiredBid-current));
  const values={currentBid:current,proposedBid,desiredBid};
  if(proposedBid===current)return {status:'unchanged',...values};
  if(mode==='shadow')return {status:'shadow_only',...values};
  if(await authorize(context)!==true)return blocked('not_authorized_or_stopped');
  const beforeWrite=clock();
  if(!inHour(beforeWrite))return skip('hour_expired');
  if(beforeWrite-observed.observedAt>30000)return blocked('data_stale');
  writeStarted=true;
  const result=await writeAdapter.changeAndVerify({kind:'product',targetId:productId,groupId,
   desiredBid:proposedBid,expectedBid:current,expectedUseGroupBid:false,
   beforeWrite:async()=>{
    if(await authorize(context)!==true)return false;
    const t=clock();
    return inHour(t)&&t-observed.observedAt<=30000;
   }});
  if(result?.status==='observed_applied'&&result.observedBid===proposedBid&&result.observedUseGroupBid===false){
   return {status:'applied',...values};
  }
  if(result?.status==='blocked'||result?.status==='not_sent')return blocked('write_not_sent');
  return {status:'needs_review',reason:'write_outcome_uncertain',...values};
 };
 let result;
 try{result=await run()}catch{result=writeStarted?{status:'needs_review',reason:'write_outcome_uncertain'}:blocked('preflight_failed')}
 try{await claim.finish(result)}catch{return {status:'needs_review',reason:'journal_finish_failed'}}
 return result;
}
