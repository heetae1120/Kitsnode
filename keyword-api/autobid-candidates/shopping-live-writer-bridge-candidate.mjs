// Unmounted candidate. No route, scheduler, credentials, or real transport is
// configured here. The default is permanently inert unless a future trusted
// server assembly explicitly enables it after its own production review.
// The ledger check reduces races but cannot make a Naver PUT atomic with stop.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const id=(v,p)=>typeof v==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(v);
const bid=n=>Number.isSafeInteger(n)&&n>=50&&n<=100000&&n%10===0;
const keys=['attemptId','ruleId','slotId','ruleVersion','customerId','campaignId','groupId','productId','expectedBid','newBid'];

// The stored ad bid alone is not evidence of the final effective bid: device,
// content-network and targeting adjustments may apply. A trusted verifier must
// prove the user's cap for every applicable route; no production verifier is
// currently implemented, so the default permanently blocks a provider write.
export function createShoppingLiveWriterBridge({enabled=false,loadSendingIntent,consumeSendingIntent,providerForCustomer,verifyEffectiveCap=async()=>false,now=Date.now}={}){
 if(![loadSendingIntent,consumeSendingIntent,providerForCustomer,verifyEffectiveCap,now].every(x=>typeof x==='function'))throw TypeError('invalid_dependencies');
 return async function write(x={}){
  if(enabled!==true)throw Error('live_writer_disabled');
  if(!uuid(x.attemptId)||!uuid(x.ruleId)||!uuid(x.slotId)||!Number.isSafeInteger(x.ruleVersion)||x.ruleVersion<0||typeof x.customerId!=='string'||! /^[1-9][0-9]{0,15}$/.test(x.customerId)||!id(x.campaignId,'cmp')||!id(x.groupId,'grp')||!id(x.productId,'nad')||!bid(x.expectedBid)||!bid(x.newBid)||!x.window||!bid(x.window.maxBid)||x.newBid>x.window.maxBid||!Number.isSafeInteger(x.window.startsAtMs)||!Number.isSafeInteger(x.window.endsAtMs)||x.window.startsAtMs>=x.window.endsAtMs)throw Error('invalid_write_context');
  // A storage read MUST come from a server-only durable ledger, never from
  // request data. The future DB function must perform all stop/authority,
  // connection and rule checks transactionally before returning this record.
  const check=async()=>{const intent=await loadSendingIntent({attemptId:x.attemptId});
   if(!intent||intent.state!=='sending'||intent.executionAuthorized!==true||keys.some(k=>intent[k]!==x[k])||intent.windowStartsAtMs!==x.window.startsAtMs||intent.windowEndsAtMs!==x.window.endsAtMs||intent.windowMaxBid!==x.window.maxBid)throw Error('intent_not_authorized');
   const t=now();if(!Number.isSafeInteger(t)||t<x.window.startsAtMs||t>=x.window.endsAtMs)throw Error('window_closed');};
  await check();
  const provider=await providerForCustomer(x.customerId);
  if(!provider||typeof provider.changeAndVerify!=='function')throw Error('provider_unavailable');
  await check();
  if(await verifyEffectiveCap(x)!==true)throw Error('effective_cap_unverified');
  // MUST be a durable transactional compare-and-set, bound to every field and
  // all current controls. Only one caller can consume this attempt. Once
  // consumed it is never reissued even if the process crashes or times out;
  // the attempt remains held for reconciliation. No in-memory fallback.
  if(await consumeSendingIntent({...x})!==true)throw Error('intent_not_consumed');
  const t=now();if(!Number.isSafeInteger(t)||t<x.window.startsAtMs||t>=x.window.endsAtMs)throw Error('window_closed_after_consume');
  // Even after a successful check, external adjustment changes cannot be
  // prevented atomically. An unavailable/changed attestation must fail closed
  // and leave the consumed attempt held for reconciliation, without a retry.
  if(await verifyEffectiveCap(x)!==true)throw Error('effective_cap_unverified_after_consume');
  const outcome=await provider.changeAndVerify({kind:'product',targetId:x.productId,groupId:x.groupId,expectedBid:x.expectedBid,desiredBid:x.newBid,expectedUseGroupBid:false,allowGroupConversion:false});
  // Even an error may follow a successful PUT. Never retry or report success
  // unless the adapter confirms an independent provider read of the target.
  if(outcome?.status!=='observed_applied'||outcome.observedBid!==x.newBid||outcome.observedUseGroupBid!==false)throw Error('write_unconfirmed');
  return {status:'accepted'};
 };
}
