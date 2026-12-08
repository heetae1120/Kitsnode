import {createAutobidExecutionProvider} from './autobid-execution-provider.mjs';

const receipt=Symbol('observed_rank_state_receipt');
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const json=x=>JSON.stringify(canonical(x));
const pick=(x,keys)=>Object.fromEntries(keys.map(k=>[k,x?.[k]]));
const claimKeys=['attemptId','ruleId','slotId','ruleVersion','slotMs','connectionId','connectionGeneration','delegationGeneration','customerId','campaignId','groupId','productId','confirmedBid','minBid','maxBid','maxChange','windowMaxBid','windows','windowStartsAtMs','windowEndsAtMs'];
const snapshotKeys=['customerId','campaignId','groupId','productId','groupCampaignId','productGroupId','productType','campaignActive','groupActive','productActive','naverAutoBidInactive','useGroupBid','bid','observedAt'];
const amount=x=>Number.isSafeInteger(x)&&x>=50&&x<=100000&&x%10===0;

/** Reuses the signed, scoped hierarchy reader in strict/no-estimate mode.
 * Its own opaque snapshot receipt is independent of the NPLA quote receipt.
 * Actual rank provenance is verified separately by the observed-rank assembly.
 * Neither verifier is replaced by a constant or client assertion. */
export function createAutobidObservedStateProvider({enabled=false,resolveBinding,getOperatorCredentials,fetcher,now=Date.now,timeoutMs=8000}={}){
 if(enabled!==true)return Object.freeze({read:async()=>null,verifyEstimateBasis:async()=>false,verifyFinalBidLimit:async()=>false,refreshTarget:async()=>null});
 if(![resolveBinding,getOperatorCredentials,fetcher,now].every(x=>typeof x==='function'))throw TypeError('invalid_dependencies');
 const base=createAutobidExecutionProvider({enabled:true,estimatePolicy:'strict',resolveBinding,getOperatorCredentials,fetcher,now,timeoutMs}),receipts=new WeakMap();let last=-1;
 const clock=()=>{const n=now();if(!Number.isSafeInteger(n)||n<0||n<last)throw Error('clock_unavailable');last=n;return n;};
 const within=(c,t)=>t>=c.windowStartsAtMs&&t<c.windowEndsAtMs&&t>=c.slotMs&&t-c.slotMs<600000;
 const read=async(claim,options)=>{
  try{const binding=await resolveBinding(claim),snapshot=await base.read(claim,options),latest=await resolveBinding(claim),t=clock();if(!binding||!snapshot||json(binding)!==json(latest)||!within(claim,t)||t<snapshot.observedAt||t-snapshot.observedAt>30000)return null;
   const token=Object.freeze({});receipts.set(token,{claim:json(pick(claim,claimKeys)),snapshot:json(pick(snapshot,snapshotKeys)),binding:json(binding)});return Object.freeze({...snapshot,[receipt]:token});
  }catch{return null;}
 };
 const verify=async({claim,snapshot,proposal,phase}={},refresh=false)=>{
  try{const saved=receipts.get(snapshot?.[receipt]),t=clock(),d=proposal?.decision;
   if(!saved||!['proposal','before_send','before_write'].includes(phase)||saved.claim!==json(pick(claim,claimKeys))||saved.snapshot!==json(pick(snapshot,snapshotKeys))||!within(claim,t)||t<snapshot.observedAt||t-snapshot.observedAt>30000||!d||d.basis!=='observed_keyword_ad_rank'||d.device!=='PC'||d.surface!=='SHOPPING_SEARCH'||d.execution!=='disabled'||d.rankGuaranteed!==false||!['proposed','held'].includes(d.status)||proposal.bid!==d.proposedBid||!amount(proposal.bid)||proposal.bid<claim.minBid||proposal.bid>claim.windowMaxBid||Math.abs(proposal.bid-snapshot.bid)>claim.maxChange)return false;
   const local=new Date(t+32400000),day=(local.getUTCDay()+6)%7,minute=local.getUTCHours()*60+local.getUTCMinutes(),window=claim.windows?.find(w=>w.day===day&&w.startMinute<=minute&&minute<w.endMinute);
   if(!window||window.pcRank!==d.targetRank||window.maxBid!==claim.windowMaxBid||saved.binding!==json(await resolveBinding(claim)))return false;
   if(refresh&&phase==='before_write'){
    const latest=await base.read(claim);if(!latest||latest.bid!==snapshot.bid||json(pick(latest,snapshotKeys.filter(k=>k!=='observedAt')))!==json(pick(snapshot,snapshotKeys.filter(k=>k!=='observedAt')))||saved.binding!==json(await resolveBinding(claim)))return false;
   }
   return within(claim,clock());
  }catch{return false;}
 };
 return Object.freeze({read,verifyEstimateBasis:input=>verify(input,true),verifyFinalBidLimit:input=>verify(input,false),refreshTarget:base.refreshTarget});
}
