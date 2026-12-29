import {createAutobidExecutionCore} from './autobid-execution-core.mjs';
import {validAdvertisingProfileData} from './autobid-advertising-profiles.mjs';
import {calculateObservedRankBid,validateRankObservation} from './autobid-keyword-operations.mjs';

const KST=32400000,MAX=8640000000000000-KST;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=MAX;
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const json=x=>JSON.stringify(canonical(x));
const subset=(x,keys)=>Object.fromEntries(keys.map(k=>[k,x?.[k]]));
const profileKeys=['name','settings','representativeKeyword','searchSurface','device','schedule'];
const bindingKeys=['ruleId','ruleVersion','connectionId','connectionGeneration','delegationGeneration','campaignId','groupId','productId','profileId','profileRevision'];
const claimKeys=['attemptId','slotId','slotMs','ruleId','ruleVersion','connectionId','connectionGeneration','delegationGeneration','customerId','campaignId','groupId','productId','confirmedBid','minBid','maxBid','maxChange','windowMaxBid','windows','windowStartsAtMs','windowEndsAtMs'];
const observationKeys=['connectionId','campaignId','groupId','productId','keyword','device','surface','placement','groupAttribution','collectorId','observedAtMs','status','rank','searchedThroughRank','coverage','complete'];
const token=Symbol('observed_rank_proposal_receipt');
const freeze=x=>{if(x&&typeof x==='object'){for(const value of Object.values(x))freeze(value);Object.freeze(x);}return x;};

/** Injected, default-OFF observed-rank execution composition. It creates no
 * browser, endpoint, timer or credentials. readRankObservations and its source
 * verifier MUST be trusted server dependencies backed by authenticated collector
 * challenges/storage. A renderer JSON value or `trusted:true` is never evidence.
 * Existing durable claim/markSending/stop, adapter intent consumption and final
 * budget/authority checks remain mandatory. Old NPLA source verifiers are not
 * compatible by implication and are never weakened to accommodate this path. */
export function createAutobidObservedRankAssembly({enabled=false,store,read,adapterFor,verifyAuthority,verifyEstimateBasis,verifyFinalBidLimit,resolveProfileForClaim,readRankObservations,verifyRankObservations,now=Date.now,cooldownMs=60000}={}){
 if(enabled!==true)return createAutobidExecutionCore({enabled:false,store});
 if(![read,adapterFor,verifyAuthority,verifyEstimateBasis,verifyFinalBidLimit,resolveProfileForClaim,readRankObservations,verifyRankObservations,now].every(x=>typeof x==='function')||!Number.isSafeInteger(cooldownMs)||cooldownMs<30000||cooldownMs>3600000)throw TypeError('invalid_dependencies');
 const receipts=new WeakMap();let last=-1;
 const clock=()=>{const time=now();if(!stamp(time)||time<last)throw Error('clock_unavailable');last=time;return time;};
 async function profileFor(claim){
  const bound=await resolveProfileForClaim({claim:Object.freeze({...claim})}),time=clock(),p=bound?.profile,b=bound?.binding;
  if(bound?.enabled!==true||!p||!uuid(p.id)||!Number.isSafeInteger(p.revision)||p.revision<1||p.selected!==true||!validAdvertisingProfileData(subset(p,profileKeys))||p.device!=='pc'||p.searchSurface!=='shopping'||p.representativeKeyword===null)throw Error('profile_unavailable');
  if(!b||!uuid(b.connectionId)||!uuid(b.connectionGeneration)||!uuid(b.delegationGeneration)||!uuid(b.ruleId)||!Number.isSafeInteger(b.ruleVersion)||b.profileId!==p.id||b.profileRevision!==p.revision||['ruleId','ruleVersion','connectionId','connectionGeneration','delegationGeneration','campaignId','groupId','productId'].some(k=>b[k]!==claim[k])||['campaignId','groupId','productId'].some(k=>p[k]!==claim[k]))throw Error('profile_binding_unavailable');
  if(Object.hasOwn(claim,'profileId')&&claim.profileId!==p.id||Object.hasOwn(claim,'profileRevision')&&claim.profileRevision!==p.revision)throw Error('profile_revision_changed');
  if(json(subset(p.settings,['minBid','maxBid','maxChange','windows']))!==json(subset(claim,['minBid','maxBid','maxChange','windows'])))throw Error('profile_settings_changed');
  const local=new Date(time+KST),date=local.toISOString().slice(0,10),day=(local.getUTCDay()+6)%7,minute=local.getUTCHours()*60+local.getUTCMinutes(),start=Date.parse(date+'T00:00:00Z')-KST;
  if(p.schedule.mode==='dated'&&(date<p.schedule.startDate||date>p.schedule.endDate))throw Error('profile_outside_period');
  const w=p.settings.windows.find(x=>x.day===day&&x.startMinute<=minute&&minute<x.endMinute);
  if(!w||w.maxBid!==claim.windowMaxBid||claim.windowStartsAtMs!==start+w.startMinute*60000||claim.windowEndsAtMs!==start+w.endMinute*60000||time<claim.windowStartsAtMs||time>=claim.windowEndsAtMs)throw Error('profile_outside_schedule');
  const profile=freeze(structuredClone({...subset(p,profileKeys),id:p.id,revision:p.revision,selected:true,campaignId:p.campaignId,groupId:p.groupId,productId:p.productId})),binding=freeze(structuredClone(subset(b,bindingKeys)));
  return {profile,binding,targetRank:w.pcRank,fingerprint:json({profile,binding})};
 }
 const expected=(c,p)=>({connectionId:c.connectionId,campaignId:c.campaignId,groupId:c.groupId,productId:c.productId,keyword:p.representativeKeyword,device:'PC',surface:'SHOPPING_SEARCH'});
 function decisionFor(claim,snapshot,resolved,observations,lastChangedAtMs){
  const time=clock();
  if(!stamp(lastChangedAtMs)||lastChangedAtMs>time||!Array.isArray(observations)||observations.length<2||observations.length>100)throw Error('rank_evidence_unavailable');
  const samples=observations.slice(-2),scope=expected(claim,resolved.profile);
  if(samples.some(observation=>!validateRankObservation({observation,expected:scope,nowMs:time,allowBoundedAbsence:true}).ok)||samples[0].observedAtMs>=samples[1].observedAtMs||samples[0].observedAtMs<lastChangedAtMs+cooldownMs)throw Error('rank_evidence_unsettled');
  const decision=calculateObservedRankBid({observations:samples,expected:scope,nowMs:time,currentBid:snapshot.bid,minBid:claim.minBid,maxBid:claim.windowMaxBid,maxChange:claim.maxChange,targetRank:resolved.targetRank,lastChangedAtMs,cooldownMs,eligible:true});
  if(!['proposed','held'].includes(decision.status)||!['consistent_observed_rank','consistent_bounded_absence','target_or_unstable','bid_limit'].includes(decision.reason)||decision.execution!=='disabled'||decision.rankGuaranteed!==false)throw Error('rank_decision_unavailable');
  return freeze({...decision,basis:'observed_keyword_ad_rank',profileId:resolved.profile.id,profileRevision:resolved.profile.revision,targetRank:resolved.targetRank,device:'PC',surface:'SHOPPING_SEARCH'});
 }
 async function verify(context){
  try{
   const {claim,snapshot,proposal,phase}=context,record=receipts.get(proposal?.[token]);
   if(!record||!['proposal','before_send','before_write'].includes(phase)||record.claim!==json(subset(claim,claimKeys))||snapshot.bid!==record.bid)return false;
   const resolved=await profileFor(claim);if(resolved.fingerprint!==record.profileFingerprint)return false;
   const recalculated=decisionFor(claim,snapshot,resolved,record.observations,record.lastChangedAtMs);
   if(proposal.bid!==recalculated.proposedBid||json(proposal.decision)!==json(recalculated))return false;
   if(await verifyRankObservations({claim,snapshot,profile:resolved.profile,observations:record.observations,lastChangedAtMs:record.lastChangedAtMs,receipt:record.sourceReceipt,phase})!==true)return false;
   if(await verifyEstimateBasis(context)!==true)return false;
   const latest=await profileFor(claim);return latest.fingerprint===record.profileFingerprint&&clock()>=record.createdAtMs;
  }catch{return false;}
 }
 return createAutobidExecutionCore({enabled:true,store,read,verifyAuthority,verifyEstimateBasis:verify,verifyFinalBidLimit,now:clock,
  async plan({claim,snapshot}){
   const resolved=await profileFor(claim),evidence=await readRankObservations({claim,snapshot,profile:resolved.profile});
   if(!evidence||evidence.profileId!==resolved.profile.id||evidence.profileRevision!==resolved.profile.revision||evidence.bid!==snapshot.bid||!evidence.receipt||typeof evidence.receipt!=='object'||!Array.isArray(evidence.observations)||evidence.observations.length<2||evidence.observations.length>100)throw Error('rank_source_unavailable');
   const observations=freeze(evidence.observations.map(x=>structuredClone(subset(x,observationKeys)))),lastChangedAtMs=evidence.lastChangedAtMs,decision=decisionFor(claim,snapshot,resolved,observations,lastChangedAtMs);
   const receipt=Object.freeze({});receipts.set(receipt,{claim:json(subset(claim,claimKeys)),profileFingerprint:resolved.fingerprint,observations,lastChangedAtMs,sourceReceipt:evidence.receipt,bid:snapshot.bid,createdAtMs:clock()});
   return Object.freeze({bid:decision.proposedBid,decision,[token]:receipt});
  },
  async write(x){
   const adapter=await adapterFor(Object.freeze({...x}));if(typeof adapter?.changeAndVerify!=='function')throw Error('adapter_unavailable');
   const response=await adapter.changeAndVerify({intentId:x.attemptId,targetId:x.productId,groupId:x.groupId,expectedBid:x.expectedBid,desiredBid:x.newBid});
   if(response?.status==='not_dispatched'&&response.reason==='write_not_dispatched'&&response.retry==='disabled')return {status:'not_dispatched',reason:'write_not_dispatched'};
   return response?.status==='observed_applied'&&response.previousBid===x.expectedBid&&response.appliedBid===x.newBid&&response.retry==='disabled'?{status:'accepted'}:{status:'unconfirmed'};
  }
 });
}
