// Unmounted candidate: a server-side evidence source and reviewed provider
// semantics are required. Never infer weights or completeness from user input.
export function createFinalBidLimitVerifier({loadAdjustmentEvidence,verifyProviderSemantics=async()=>false,now=Date.now}={}){
 if(![loadAdjustmentEvidence,verifyProviderSemantics,now].every(x=>typeof x==='function'))throw TypeError('invalid_dependencies');
 return async function verify({claim,window,snapshot,proposedBid,phase}={}){
  if(!['before_send','before_write'].includes(phase)||!claim||!snapshot||!window||!Number.isSafeInteger(proposedBid)||proposedBid<50||proposedBid%10!==0||!Number.isSafeInteger(window.maxBid)||window.maxBid>10000||proposedBid>window.maxBid)return false;
  const start=now();if(!Number.isSafeInteger(start))return false;
  let e;try{e=await loadAdjustmentEvidence({claim,phase})}catch{return false}
  const end=now();if(!Number.isSafeInteger(end)||end<start||end-start>30000||!e||e.customerId!==claim.customerId||e.campaignId!==claim.campaignId||e.groupId!==claim.groupId||e.productId!==claim.productId||e.ruleVersion!==claim.ruleVersion||snapshot.customerId!==claim.customerId||snapshot.groupId!==claim.groupId||snapshot.productId!==claim.productId||!Number.isSafeInteger(e.observedAt)||e.observedAt>end||end-e.observedAt>30000||e.mobilePercent!==100||e.pcPercent!==100||e.otherAdjustmentsAbsent!==true)return false;
  // This trust boundary is intentionally not implemented: a genuine verifier
  // must establish source, exact target, coverage of all adjustments and
  // provider application and rounding rules. Synthetic true is not evidence.
  try{return await verifyProviderSemantics({evidence:e,claim,window,snapshot,proposedBid,phase})===true}catch{return false}
 };
}
