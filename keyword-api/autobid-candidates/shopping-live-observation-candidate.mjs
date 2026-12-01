// Isolated candidate only. Never mount this on a browser route or connect it
// to a live writer. The repository and provider adapters must be server-owned.
// The database writer must lock and compare every binding atomically with its
// own current authorization; this JS check is not an authorization boundary.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const ident=(v,p)=>typeof v==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(v);
const account=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v);
const amount=v=>Number.isSafeInteger(v)&&v>=50&&v<=100000&&v%10===0;
const fields=['ruleId','ruleRevision','controlGeneration','ruleGeneration','connectionId','connectionRevision','customerId','campaignId','groupId','productId'];
const valid=x=>x&&uuid(x.ruleId)&&Number.isSafeInteger(x.ruleRevision)&&x.ruleRevision>=0&&Number.isSafeInteger(x.controlGeneration)&&x.controlGeneration>=0&&Number.isSafeInteger(x.ruleGeneration)&&x.ruleGeneration>=0&&uuid(x.connectionId)&&Number.isSafeInteger(x.connectionRevision)&&x.connectionRevision>=0&&account(x.customerId)&&ident(x.campaignId,'cmp')&&ident(x.groupId,'grp')&&ident(x.productId,'nad')&&x.liveAuthorized===true;
const equal=(a,b)=>fields.every(k=>a?.[k]===b?.[k]);

export function createLiveBidObservationCandidate({enabled=false,loadAuthorizedRule,readSnapshot,storeObservation,now=Date.now}={}){
 if(![loadAuthorizedRule,readSnapshot,storeObservation,now].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 return async function observe({ruleId,ruleRevision}={}){
  if(enabled!==true)return {ok:false,reason:'disabled'};
  if(!uuid(ruleId)||!Number.isSafeInteger(ruleRevision)||ruleRevision<0)return {ok:false,reason:'invalid_input'};
  try {
   const before=await loadAuthorizedRule({ruleId,ruleRevision});
   if(!valid(before)||before.ruleId!==ruleId||before.ruleRevision!==ruleRevision)return {ok:false,reason:'unauthorized'};
   const target=Object.freeze(Object.fromEntries(fields.map(k=>[k,before[k]])));
   const started=now();if(!Number.isSafeInteger(started))return {ok:false,reason:'unavailable'};
   const snapshot=await readSnapshot(target);
   const ended=now();
   if(!Number.isSafeInteger(ended)||ended<started||ended-started>30000||!snapshot||!equal(snapshot,target)||snapshot.campaignActive!==true||snapshot.groupActive!==true||snapshot.productActive!==true||snapshot.naverAutoBidInactive!==true||snapshot.useGroupBid!==false||!amount(snapshot.bid)||!Number.isSafeInteger(snapshot.observedAt)||snapshot.observedAt<started||snapshot.observedAt>ended||ended-snapshot.observedAt>30000)return {ok:false,reason:'snapshot_invalid'};
   const after=await loadAuthorizedRule({ruleId,ruleRevision});
   if(!valid(after)||!equal(before,after))return {ok:false,reason:'authorization_changed'};
   const finalTime=now();if(!Number.isSafeInteger(finalTime)||finalTime<ended||finalTime-snapshot.observedAt>30000)return {ok:false,reason:'snapshot_expired'};
   // No callback may receive browser-selected amount or a mutable authority.
   // The storage callback must compare bindings, freshness and ordering inside
   // a DB transaction, so an older read cannot overwrite a newer observation.
   const stored=await storeObservation(Object.freeze({...target,bid:snapshot.bid,observedAt:snapshot.observedAt}));
   return stored===true?{ok:true}:{ok:false,reason:'not_stored'};
  } catch {return {ok:false,reason:'unavailable'};}
 };
}
