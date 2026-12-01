// Unmounted, default-OFF read-only candidate. Recording an observation never
// resolves an uncertain PUT, resumes a rule, or sends a provider mutation.
// Store methods are trusted service-only adapters and must independently
// enforce owner, target, authorization, locking and idempotency in a DB.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const id=(v,p)=>typeof v==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(v);
const bid=v=>Number.isSafeInteger(v)&&v>=50&&v<=100000&&v%10===0;
const account=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v);
const result=(reason)=>({status:'hold',reason,automaticRetry:false,execution:'disabled'});

export function createLiveReconciliationObserver({enabled=false,store,read,now=Date.now}={}) {
 if(!store||typeof store.loadUnresolved!=='function'||typeof store.appendObservation!=='function'||typeof read!=='function'||typeof now!=='function')throw TypeError('invalid_dependencies');
 return async function observe({attemptId,observationId}={}) {
  if(enabled!==true)return result('disabled');
  if(!uuid(attemptId)||!uuid(observationId))return result('invalid_input');
  let attempt;
  try{attempt=await store.loadUnresolved({attemptId})}catch{return result('ledger_unavailable')}
  if(!attempt||attempt.attemptId!==attemptId||attempt.status!=='unconfirmed'||!account(attempt.customerId)||!id(attempt.campaignId,'cmp')||!id(attempt.groupId,'grp')||!id(attempt.productId,'nad')||!bid(attempt.beforeBid)||!bid(attempt.proposedBid)||!Number.isSafeInteger(attempt.sentAtMs)||attempt.sentAtMs<=0)return result('attempt_unavailable');
  let observation;
  try{observation=await read(Object.freeze({...attempt}))}catch{return result('observation_unavailable')}
  const time=now();
  if(!Number.isSafeInteger(time)||!observation||observation.customerId!==attempt.customerId||observation.campaignId!==attempt.campaignId||observation.groupId!==attempt.groupId||observation.productId!==attempt.productId||observation.useGroupBid!==false||!bid(observation.bid)||!Number.isSafeInteger(observation.observedAtMs)||observation.observedAtMs<attempt.sentAtMs||observation.observedAtMs>time||time-observation.observedAtMs>30000)return result('observation_unverified');
  const comparison=observation.bid===attempt.proposedBid?'matches_proposed':observation.bid===attempt.beforeBid?'matches_before':'different';
  // The id and immutable observation let the store enforce replay consistency.
  // A later matching GET is evidence, not proof that the uncertain PUT caused it.
  try{if(await store.appendObservation({attemptId,observationId,observedBid:observation.bid,observedAtMs:observation.observedAtMs,comparison})!==true)return result('ledger_unavailable')}catch{return result('ledger_unavailable')}
  return {status:'hold',reason:'review_required',comparison,automaticRetry:false,execution:'disabled'};
 };
}
