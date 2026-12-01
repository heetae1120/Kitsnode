// Server-only read-only composition; no public route, no credentials exposed,
// and no provider writes. It deliberately cannot authorize a live bid.
export function createLiveModifierInspectorCandidate({authorizeClaim,readWeights,targetReaderForCustomer,now=Date.now}={}){
 if(![authorizeClaim,readWeights,targetReaderForCustomer,now].every(x=>typeof x==='function'))throw TypeError('invalid_dependencies');
 return async claim=>{
  const fail=()=>({ok:false,execution:'disabled',effectiveCapVerified:false});
  const same=x=>x&&['customerId','campaignId','groupId','productId','ruleVersion','attemptId'].every(k=>x[k]===claim?.[k]);
  try{
   const start=now();if(!Number.isSafeInteger(start)||start<=0||!same(await authorizeClaim(claim)))return fail();
   const w=await readWeights(claim);if(!w?.ok||w.execution!=='disabled'||w.effectiveCapVerified!==false||!same(await authorizeClaim(claim)))return fail();
   const read=targetReaderForCustomer(claim.customerId);if(typeof read!=='function')return fail();
   const group=await read(claim.groupId);if(!group?.ok||group.complete!==false||!same(await authorizeClaim(claim)))return fail();
   const ad=await read(claim.productId);if(!ad?.ok||ad.complete!==false||!same(await authorizeClaim(claim)))return fail();
   const end=now();if(!Number.isSafeInteger(end)||end<start||end-start>30000||!Number.isSafeInteger(w.observedAt)||w.observedAt<start||w.observedAt>end)return fail();
   return {ok:true,execution:'disabled',observedAt:start,weights:{pc:w.pcWeight,mobile:w.mobileWeight,contentBidAmountEnabled:w.contentBidAmountEnabled,contentBidWeightEnabled:w.contentBidWeightEnabled,contentBidAmount:w.contentBidAmount??null,contentBidWeight:w.contentBidWeight??null,nativeAutobidActive:w.nativeAutobidActive??null},groupTargetTypes:group.types,productTargetTypes:ad.types,targetCoverageVerified:false,effectiveCapVerified:false,reason:'targeting_and_media_not_verified'};
  }catch{return fail()}
 };
}
