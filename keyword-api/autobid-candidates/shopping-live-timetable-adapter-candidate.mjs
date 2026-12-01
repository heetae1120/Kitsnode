import {resolveShoppingWindow} from './shopping-window-bound-executor-candidate.mjs';

// Candidate only; default OFF. A trusted server reader must obtain the
// persisted weekly timetable by live rule ID, bind its revision to a separate
// actual live authorization and current connection, and never use a browser
// supplied price. Mock timetable consent alone does not satisfy this contract.
// No scheduler, provider or HTTP route is imported or started here.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const amount=n=>Number.isSafeInteger(n)&&n>=50&&n<=100000&&n%10===0;
export function createLiveTimetableAdapterCandidate({enabled=false,loadAuthorizedSchedule,now=Date.now}={}){
 if(typeof loadAuthorizedSchedule!=='function'||typeof now!=='function')throw TypeError('invalid_dependencies');
 return async function load({ruleId,revision}={}){
  if(enabled!==true)return null;
  if(!uuid(ruleId)||!Number.isSafeInteger(revision)||revision<0)return null;
  const row=await loadAuthorizedSchedule({ruleId,revision});
  if(!row||row.ruleId!==ruleId||row.revision!==revision||row.liveAuthorizationActive!==true||row.liveAuthorizationRevision!==revision||row.operatorAuthorized!==true||row.connectionActive!==true||!amount(row.minBid)||!amount(row.maxBid)||row.minBid>row.maxBid||!Array.isArray(row.windows))return null;
  const active=resolveShoppingWindow(row.windows,now(),row.minBid,row.maxBid);if(!active)return null;
  return Object.freeze({ruleId,revision,window:active,windows:Object.freeze(row.windows.map(w=>Object.freeze({...w})))});
 };
}
