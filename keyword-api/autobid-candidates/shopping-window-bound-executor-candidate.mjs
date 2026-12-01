import {createShoppingSingleWriterExecutor} from './shopping-single-writer-executor-candidate.mjs';
import {compareDeviceRankEstimates} from './dual-device-estimate.mjs';

// Candidate only: a DB store MUST lock and independently recheck the same
// window, versions, consent, connection and DB time before recording intent.
// No provider atomic compare-and-set is assumed and no live route is mounted.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const bid=n=>integer(n,50,100000)&&n%10===0;
const failed=reason=>({status:'blocked',reason,retry:'disabled',providerAtomicity:'unverified'});

// day 0=Monday; minute intervals are [start,end), Asia/Seoul; cross-midnight
// windows must be split. All windows must be valid and non-overlapping.
export function resolveShoppingWindow(windows, nowMs, minBid, maxBid){
 if(!Array.isArray(windows)||windows.length===0||windows.length>168||!integer(nowMs,0,8640000000000000)||!bid(minBid)||!bid(maxBid)||minBid>maxBid)return null;
 const normalized=[];
 for(const w of windows){
  if(!w||Object.keys(w).sort().join(',')!=='day,endMinute,maxBid,mobileRank,pcRank,startMinute'||!integer(w.day,0,6)||!integer(w.startMinute,0,1439)||!integer(w.endMinute,1,1440)||w.startMinute>=w.endMinute||!integer(w.pcRank,1,3)||!integer(w.mobileRank,1,4)||!bid(w.maxBid)||w.maxBid<minBid||w.maxBid>maxBid)return null;
  normalized.push({...w});
 }
 normalized.sort((a,b)=>a.day-b.day||a.startMinute-b.startMinute);
 for(let i=1;i<normalized.length;i++)if(normalized[i].day===normalized[i-1].day&&normalized[i].startMinute<normalized[i-1].endMinute)return null;
 const local=new Date(nowMs+9*3600000);if(!Number.isFinite(local.getTime()))return null;
 const day=(local.getUTCDay()+6)%7, minute=local.getUTCHours()*60+local.getUTCMinutes();
 const active=normalized.find(w=>w.day===day&&w.startMinute<=minute&&minute<w.endMinute);if(!active)return null;
 const localDayStart=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate())-9*3600000;
 return Object.freeze({...active,startsAtMs:localDayStart+active.startMinute*60000,endsAtMs:localDayStart+active.endMinute*60000});
}

// A provider's returned amount is not proof that it estimates competition for
// the advertiser's intended search context. This separate gate must be backed
// by a trusted, version-bound policy; absent evidence means no live write.
export function createWindowBoundExecutor({enabled=false,rankFallback=false,store,read,estimate,write,verifyLiveAuthority=async()=>false,verifyEstimateBasis=async()=>false,verifyFinalBidLimit=async()=>false,now=Date.now}={}){
 if(!store||!['claim','markSending','finish'].every(k=>typeof store[k]==='function')||![read,estimate,write,verifyLiveAuthority,verifyEstimateBasis,verifyFinalBidLimit,now].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 return async function execute({ruleId,slotId,ruleVersion}={}){
  if(enabled!==true)return failed('disabled');
  if(!uuid(ruleId)||!uuid(slotId)||!integer(ruleVersion,0,Number.MAX_SAFE_INTEGER))return failed('invalid_schedule_context');
  let active, claimed, checkedQuote, checkedEvidence, latestSnapshot, lastTime=-1, clockInvalid=false;
  // Once the execution observes a backward/invalid clock, no later reading
  // can make that attempt valid again. DB time remains authoritative.
  const guardedNow=()=>{const t=now();if(clockInvalid||!integer(t,0,8640000000000000)||t<lastTime){clockInvalid=true;return NaN}lastTime=t;return t;};
  const sameWindow=()=>{const t=guardedNow();return integer(t,0,8640000000000000)&&active&&t>=active.startsAtMs&&t<active.endsAtMs;};
  const boundStore={
   async claim(){
    const c=await store.claim({ruleId,slotId,ruleVersion});
    if(c===null)return null;
    // Do not send on ambiguous claimed identity. The original executor records
    // the blocked attempt; a production ledger must preserve that outcome.
    if(!c||c.ruleId!==ruleId||c.slotId!==slotId||c.ruleVersion!==ruleVersion||!uuid(c.attemptId))throw Error('claim_mismatch');
    claimed=c;active=resolveShoppingWindow(c.windows,guardedNow(),c.minBid,c.maxBid);
    // Only a server-injected verifier may attest independent live consent and
    // operator authority; browser input, mock consent or a missing verifier
    // is not sufficient. The DB must repeat these checks transactionally.
    const authorized=active&&await verifyLiveAuthority({claim:c,window:active,phase:'claim'})===true;
    return {...c,maxBid:authorized&&sameWindow()?active.maxBid:0};
   },
   async markSending(x){
    if(!sameWindow()||!claimed||!checkedQuote||x.attemptId!==claimed.attemptId||x.ruleVersion!==ruleVersion||x.proposedBid>active.maxBid)return false;
    // Recheck the same source/target/window immediately before the durable
    // sending transition. The DB transaction must independently fence any
    // concurrent policy, consent, rule or target changes.
    if(await verifyLiveAuthority({claim:claimed,window:active,phase:'before_send'})!==true||!sameWindow())return false;
    if(await verifyEstimateBasis({claim:claimed,window:active,quote:checkedQuote,evidence:checkedEvidence,phase:'before_send'})!==true||!sameWindow())return false;
    // A future server verifier must prove every applicable bid adjustment and
    // provider rounding rule. The nominal product bid alone is insufficient.
    if(await verifyFinalBidLimit({claim:claimed,window:active,snapshot:latestSnapshot,proposedBid:x.proposedBid,phase:'before_send'})!==true||!sameWindow())return false;
    return store.markSending({...x,ruleId,slotId,window:active});
   },
   async finish(x){return store.finish({...x,ruleId,slotId,ruleVersion});},
  };
  const safePropose=async(c,s)=>{
   if(!sameWindow())throw Error('window_closed');
   const estimates=await estimate({claim:c,snapshot:s,window:active});
   if(!sameWindow())throw Error('window_closed');
   const compare=(pc,mobile)=>compareDeviceRankEstimates({kind:'product',targetId:c.productId,pc,mobile,maxBid:active.maxBid,nowMs:guardedNow()});
   const primary=compare(estimates?.pc,estimates?.mobile);
   if(primary.status!=='comparison_available'||primary.pc.position!==active.pcRank||primary.mobile.position!==active.mobileRank)throw Error('invalid_window_estimate');
   // Only a valid first-place estimate above cap may trigger the second-place
   // fallback. Unknown/malformed estimates never silently become fallback.
   const pc=rankFallback===true&&active.pcRank===1&&!primary.pc.withinCap?estimates?.pcFallback:estimates?.pc;
   const mobile=rankFallback===true&&active.mobileRank===1&&!primary.mobile.withinCap?estimates?.mobileFallback:estimates?.mobile;
   const quote=compare(pc,mobile);
   const pcPosition=pc===estimates?.pc?active.pcRank:2,mobilePosition=mobile===estimates?.mobile?active.mobileRank:2;
   if(quote.status!=='comparison_available'||quote.pc.position!==pcPosition||quote.mobile.position!==mobilePosition||!quote.bothEstimatesWithinCap)throw Error('invalid_window_estimate');
   checkedQuote=Object.freeze({...quote,pc:Object.freeze({...quote.pc}),mobile:Object.freeze({...quote.mobile})});
   checkedEvidence=Object.freeze({pc:Object.freeze({...pc}),mobile:Object.freeze({...mobile}),primaryPc:Object.freeze({...estimates.pc}),primaryMobile:Object.freeze({...estimates.mobile})});
   if(await verifyEstimateBasis({claim:claimed,window:active,quote:checkedQuote,evidence:checkedEvidence,phase:'proposal'})!==true||!sameWindow())throw Error('estimate_basis_unverified');
   const desired=Math.max(c.minBid,Math.min(active.maxBid,quote.higherEstimate));
   return s.bid+Math.max(-c.maxChange,Math.min(c.maxChange,desired-s.bid));
  };
  const safeWrite=async x=>{
   // A late local check can only reduce the race; it cannot make the external
   // provider's ordinary PUT atomic with stop, revocation, or window expiry.
   if(!sameWindow()||x.newBid>active.maxBid||!claimed||x.productId!==claimed.productId||x.groupId!==claimed.groupId||x.campaignId!==claimed.campaignId||x.customerId!==claimed.customerId)throw Error('window_closed');
   // The durable sending record already exists at this point. If authorization
   // is withdrawn during the handoff, do not invoke the provider; keep the
   // attempt unconfirmed until a durable reconciliation resolves it.
   if(await verifyLiveAuthority({claim:claimed,window:active,phase:'before_write'})!==true||!sameWindow())throw Error('authority_changed');
   if(await verifyFinalBidLimit({claim:claimed,window:active,snapshot:latestSnapshot,proposedBid:x.newBid,phase:'before_write'})!==true||!sameWindow())throw Error('final_bid_limit_unverified');
   return write({...x,attemptId:claimed.attemptId,ruleId,slotId,ruleVersion,window:active});
  };
  const checkedRead=async c=>{const snapshot=await read(c);latestSnapshot=snapshot;return snapshot};
  return createShoppingSingleWriterExecutor({enabled:true,store:boundStore,read:checkedRead,propose:safePropose,write:safeWrite,now:guardedNow})({ruleId});
 };
}
