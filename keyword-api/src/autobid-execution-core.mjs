// Review-only orchestration. No endpoint, scheduler, provider transport or DB
// implementation is installed by this module. The injected store MUST use a
// durable per-product claim and recheck session-independent consent, ownership,
// stop, rule/window revision and DB time in its markSending transaction. The
// stop store must derive/verify the actor from an active server session and
// authorize the actor against this rule inside its transaction.
// No provider-side compare-and-set has been demonstrated: an external change
// between the last read and a PUT is not prevented by the checks below.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const id=(v,p)=>typeof v==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(v);
const amount=v=>Number.isSafeInteger(v)&&v>=50&&v<=100000&&v%10===0;
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const result=(status,reason,extra={})=>Object.freeze({status,reason,retry:'disabled',providerAtomicity:'unverified',...extra});

// Requires deliberately injected server-only dependencies when enabled. A
// caller-supplied boolean is never authority: verifyAuthority, evidence and
// limit checks are trusted server functions and DB must check them again.
export function createAutobidExecutionCore({enabled=false,store,read,plan,write,verifyAuthority,verifyEstimateBasis,verifyFinalBidLimit,now=Date.now}={}){
 async function stop({ruleId,actorId,operationId}={}){
  if(!uuid(ruleId)||!uuid(actorId)||!uuid(operationId))return result('blocked','invalid_context');
  if(typeof store?.stop!=='function')return result('blocked','disabled');
  try{const s=await store.stop({ruleId,actorId,operationId});
   if(!s||s.stopped!==true||typeof s.inFlight!=='boolean')return result('unconfirmed','stop_unavailable');
   return result('stopped',s.inFlight?'in_flight_may_complete':'stopped',{inFlight:s.inFlight});
  }catch{return result('unconfirmed','stop_unavailable')}
 }
 // Stopping is independent of execution enablement when an authenticated,
 // transactional stop store is configured; disabling writes must not make a
 // legitimate stop request unavailable.
 if(enabled!==true)return Object.freeze({execute:async()=>result('blocked','disabled'),stop});
 if(!store||!['claim','markSending','finish','stop'].every(k=>typeof store[k]==='function')||![read,plan,write,verifyAuthority,verifyEstimateBasis,verifyFinalBidLimit,now].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 async function execute({ruleId,slotId,ruleVersion,expectedSlotMs}={}){
  if(!uuid(ruleId)||!uuid(slotId)||!integer(ruleVersion,0,Number.MAX_SAFE_INTEGER)||!integer(expectedSlotMs,0,8640000000000000)||expectedSlotMs%600000!==0)return result('blocked','invalid_context');
  let claim;
  try{claim=await store.claim({ruleId,slotId,ruleVersion,expectedSlotMs})}catch{return result('unconfirmed','claim_unavailable')}
  if(claim===null)return result('skipped','not_eligible_or_busy');
  // Unknown or mismatched claim identity must not be passed to finish: it may
  // identify a different customer's attempt. Operator reconciliation is needed.
  if(!claim||!uuid(claim.attemptId)||claim.ruleId!==ruleId||claim.slotId!==slotId||claim.ruleVersion!==ruleVersion||claim.slotMs!==expectedSlotMs)return result('unconfirmed','claim_mismatch');
  const c=Object.freeze({...claim});
  const finish=async(status,reason)=>{
   try{const saved=await store.finish({attemptId:c.attemptId,ruleId,slotId,ruleVersion,status,reason});
    if(!saved||saved.recorded!==true||!['running','stopped'].includes(saved.controlState))return result('unconfirmed','audit_unavailable');
    // A target/rule changed while the already-sent request was in flight.
    // The ledger may conservatively downgrade the observed old-target success;
    // it must never upgrade an uncertain result or substitute arbitrary codes.
    if(saved.status==='unconfirmed'&&saved.reason==='target_or_rule_changed_after_send'&&status==='applied'&&saved.controlState==='stopped')return result('unconfirmed',saved.reason,{controlState:'stopped'});
    if((saved.status!==undefined&&saved.status!==status)||(saved.reason!==undefined&&saved.reason!==reason))return result('unconfirmed','audit_unavailable');
    return result(status,reason,{controlState:saved.controlState});
   }catch{return result('unconfirmed','audit_unavailable')}
  };
  if(!/^[1-9][0-9]{0,15}$/.test(c.customerId||'')||!id(c.campaignId,'cmp')||!id(c.groupId,'grp')||!id(c.productId,'nad')||!amount(c.confirmedBid)||!amount(c.minBid)||!amount(c.windowMaxBid)||c.minBid>c.windowMaxBid||!integer(c.maxChange,10,100000)||c.maxChange%10!==0||!integer(c.windowStartsAtMs,0,8640000000000000)||!integer(c.windowEndsAtMs,1,8640000000000000)||c.windowStartsAtMs>=c.windowEndsAtMs||c.singleWriterAgreement!==true)return finish('blocked','claim_invalid');
  if(c.confirmedBid<c.minBid||c.confirmedBid>c.windowMaxBid)return finish('blocked','current_outside_bounds');
  let last=-1,invalidClock=false;
  const current=()=>{let t;try{t=now()}catch{invalidClock=true;return NaN}if(!integer(t,0,8640000000000000)||t<last)invalidClock=true;last=t;return invalidClock?NaN:t};
  const inWindow=()=>{const t=current();return Number.isSafeInteger(t)&&t>=c.windowStartsAtMs&&t<c.windowEndsAtMs};
  const validSnapshot=s=>{
   const t=current();return Number.isSafeInteger(t)&&s&&s.customerId===c.customerId&&s.campaignId===c.campaignId&&s.groupId===c.groupId&&s.productId===c.productId&&s.groupCampaignId===c.campaignId&&s.productGroupId===c.groupId&&s.productType==='SHOPPING_PRODUCT_AD'&&s.campaignActive===true&&s.groupActive===true&&s.productActive===true&&s.naverAutoBidInactive===true&&s.useGroupBid===false&&amount(s.bid)&&integer(s.observedAt,0,t)&&t-s.observedAt<=30000;
  };
  let first,second,proposal;
  try{
   if(!inWindow()||await verifyAuthority({claim:c,phase:'claim'})!==true||!inWindow())return await finish('blocked','authority_unverified');
   first=await read(c);if(!inWindow()||!validSnapshot(first))return await finish('blocked','state_unverified');first=Object.freeze({...first});
   if(first.bid!==c.confirmedBid)return await finish('paused','external_change_detected');
   proposal=await plan({claim:c,snapshot:Object.freeze({...first})});
   if(!inWindow()||!proposal||!amount(proposal.bid)||proposal.bid<c.minBid||proposal.bid>c.windowMaxBid||Math.abs(proposal.bid-first.bid)>c.maxChange)return await finish('blocked','proposal_invalid');proposal=Object.freeze({...proposal});
   // An estimate needs independent source and applicability evidence; receiving
   // a number from a provider is not proof that it achieves the target rank.
   if(await verifyEstimateBasis({claim:c,snapshot:first,proposal,phase:'proposal'})!==true||!inWindow())return await finish('blocked','estimate_basis_unverified');
   if(proposal.bid===first.bid)return await finish('unchanged','within_target');
   second=await read(c);if(!inWindow()||!validSnapshot(second))return await finish('blocked','state_unverified');second=Object.freeze({...second});
   if(second.bid!==first.bid)return await finish('paused','external_change_detected');
   if(await verifyAuthority({claim:c,phase:'before_send'})!==true||!inWindow()||await verifyEstimateBasis({claim:c,snapshot:second,proposal,phase:'before_send'})!==true||!inWindow()||await verifyFinalBidLimit({claim:c,snapshot:second,proposal,phase:'before_send'})!==true||!inWindow())return await finish('blocked','control_changed');
  }catch{return await finish('blocked','read_or_plan_unavailable')}
  const intention={attemptId:c.attemptId,ruleId,slotId,ruleVersion,beforeBid:second.bid,proposedBid:proposal.bid,windowStartsAtMs:c.windowStartsAtMs,windowEndsAtMs:c.windowEndsAtMs,windowMaxBid:c.windowMaxBid};
  try{if(await store.markSending(intention)!==true)return await finish('blocked','control_changed')}catch{return result('unconfirmed','intent_unavailable')}
  // Once sending is durably recorded, failures never lead to retry or an
  // automatic new attempt. A stop cannot cancel an already transmitted PUT.
  try{
   if(!inWindow()||await verifyAuthority({claim:c,phase:'before_write'})!==true||!inWindow()||await verifyEstimateBasis({claim:c,snapshot:second,proposal,phase:'before_write'})!==true||!inWindow()||await verifyFinalBidLimit({claim:c,snapshot:second,proposal,phase:'before_write'})!==true||!inWindow())return await finish('unconfirmed','authority_changed_after_intent');
   const response=await write({customerId:c.customerId,campaignId:c.campaignId,groupId:c.groupId,productId:c.productId,expectedBid:second.bid,newBid:proposal.bid,...intention});
   // Only the trusted worker adapter may issue this after aborting all late
   // continuations and durably recording that no PUT transport was invoked.
   if(response?.status==='not_dispatched'&&response.reason==='write_not_dispatched')return await finish('blocked','write_not_dispatched');
   if(response?.status!=='accepted')return await finish('unconfirmed','write_unconfirmed');
  }catch{return await finish('unconfirmed','write_unconfirmed')}
  try{const after=await read(c);if(!validSnapshot(after)||after.bid!==proposal.bid)return await finish('unconfirmed','verification_mismatch')}catch{return await finish('unconfirmed','verification_unavailable')}
  return finish('applied','verified_observation');
 }
 return Object.freeze({execute,stop});
}
