// Read-only diagnostic candidate. No route or provider write is mounted.
// Group device weights are NOT an exhaustive proof of effective bid: Naver
// can apply targeting and content-network settings independently. In
// particular, fields missing from a response are unknown, not defaults.
const id=(v,p)=>typeof v==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(v);
const customer=v=>(typeof v==='string'||Number.isSafeInteger(v))&&/^[1-9][0-9]{0,15}$/.test(String(v))?String(v):null;
const failure=reason=>({ok:false,reason,execution:'disabled',effectiveCapVerified:false});
const weight=v=>Number.isSafeInteger(v)&&v>=10&&v<=500?v:null;

export function createLiveWeightReadCandidate({authorizeClaim,readerForCustomer,now=Date.now}={}){
 if(![authorizeClaim,readerForCustomer,now].every(v=>typeof v==='function'))throw TypeError('invalid_dependencies');
 return async function read(claim){
  if(!claim||!customer(claim.customerId)||!id(claim.campaignId,'cmp')||!id(claim.groupId,'grp')||!id(claim.productId,'nad')||typeof claim.attemptId!=='string'||!Number.isSafeInteger(claim.ruleVersion))return failure('invalid_context');
  const same=x=>x&&['customerId','campaignId','groupId','productId','ruleVersion','attemptId'].every(k=>x[k]===claim[k]);
  try{
   if(!same(await authorizeClaim(claim)))return failure('unauthorized');
   const reader=readerForCustomer(claim.customerId);if(!reader||typeof reader.adgroups!=='function')return failure('unavailable');
   const started=now();if(!Number.isSafeInteger(started)||started<=0)return failure('invalid_clock');
   const result=await reader.adgroups(claim.campaignId);const ended=now();
   if(!Number.isSafeInteger(ended)||ended<started||ended-started>30000||!result?.ok||!Array.isArray(result.data)||result.data.length>10000)return failure('unavailable');
   const matches=result.data.filter(x=>x?.nccAdgroupId===claim.groupId);if(matches.length!==1)return failure('group_unverified');
   const g=matches[0];if(customer(g.customerId)!==customer(claim.customerId)||g.nccCampaignId!==claim.campaignId||g.adgroupType!=='SHOPPING')return failure('group_unverified');
   if(!same(await authorizeClaim(claim)))return failure('unauthorized');
   const finished=now();if(!Number.isSafeInteger(finished)||finished<ended||finished-started>30000)return failure('unavailable');
   const pc=weight(g.pcNetworkBidWeight),mobile=weight(g.mobileNetworkBidWeight);
   const contentBidAmount=Number.isSafeInteger(g.contentsNetworkBidAmt)&&g.contentsNetworkBidAmt>=0?g.contentsNetworkBidAmt:null;
   const contentBidWeight=weight(g.contentsNetworkBidWeight);
   const nativeAutobidActive=typeof g.autobidStrategy?.isAutobidActive==='boolean'?g.autobidStrategy.isAutobidActive:null;
   return {ok:true,observedAt:started,pcWeight:pc,mobileWeight:mobile,deviceWeightsKnown:pc!==null&&mobile!==null,contentBidAmountEnabled:typeof g.useCntsNetworkBidAmt==='boolean'?g.useCntsNetworkBidAmt:null,contentBidWeightEnabled:typeof g.useCntsNetworkBidWeight==='boolean'?g.useCntsNetworkBidWeight:null,contentBidAmount,contentBidWeight,nativeAutobidActive,execution:'disabled',effectiveCapVerified:false,reason:'targeting_and_media_not_verified'};
  }catch{return failure('unavailable')}
 };
}
