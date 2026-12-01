import {evaluateCronHealth} from './autobid-cron-watchdog-candidate.mjs';

// Candidate for an independently scheduled monitor. It does not start, stop,
// retry or modify bidding. The host must provide service-only health access
// and an administrator alert transport; neither is configured here.
async function within(operation, timeoutMs) {
 let timer;const controller=new AbortController();
 try {
  return await Promise.race([
   Promise.resolve().then(()=>operation(controller.signal)),
   new Promise((_, reject) => { timer=setTimeout(() => {controller.abort();reject(new Error('timeout'))}, timeoutMs); }),
  ]);
 } finally { clearTimeout(timer); }
}

export function createAutobidCronMonitor({enabled=false, readHealth, notify, clock=Date.now, maxSnapshotAgeMs, tickDeadlineMs, timeoutMs}={}) {
 if(enabled!==true)return async()=>({status:'disabled'});
 if(typeof readHealth!=='function'||typeof notify!=='function'||typeof clock!=='function'||![maxSnapshotAgeMs,tickDeadlineMs,timeoutMs].every(n=>Number.isSafeInteger(n)&&n>0&&n<=86400000))throw new TypeError('invalid_configuration');
 return async()=>{
  let snapshot;
  try { snapshot=await within(signal=>readHealth({signal}),timeoutMs); } catch { snapshot=null; }
  let nowMs;
  try { nowMs=clock(); } catch { nowMs=NaN; }
  const assessment=evaluateCronHealth(snapshot,{nowMs,maxSnapshotAgeMs,tickDeadlineMs});
  if(assessment.status==='healthy')return {status:'healthy'};
  // Only fixed reason codes are forwarded: neither provider data nor error
  // messages, identifiers, credentials or raw snapshots enter notifications.
  try { if(await within(signal=>notify({status:'attention',reasons:assessment.reasons},{signal}),timeoutMs)!==true) throw new Error('not_confirmed'); }
  catch { return {status:'attention',notification:'failed',reasons:assessment.reasons}; }
  return {status:'attention',notification:'sent',reasons:assessment.reasons};
 };
}
