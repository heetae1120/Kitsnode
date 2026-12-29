'use strict';
// DI only: callers supply durable storage, reviewed repair and registered agent callbacks.
const CODES=new Set(['rank_collector_disconnected','report_history_oversize']);
function createAutobidRecoveryLoop({store,repair,verify,escalate,now=Date.now,cooldownMs=60000,maxAttempts=1,maxEvidenceAgeMs=30000}={}){
 if(!store||!['read','write'].every(k=>typeof store[k]==='function')||typeof verify!=='function'||typeof escalate!=='function'||typeof now!=='function'||!Number.isSafeInteger(cooldownMs)||cooldownMs<1000||!Number.isSafeInteger(maxEvidenceAgeMs)||maxEvidenceAgeMs<1000||!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>3)throw TypeError('invalid_dependencies');
 let pending=null,lastClock=-1;
 const clock=()=>{const t=now();if(!Number.isSafeInteger(t)||t<0||t<lastClock)throw Error('clock_unavailable');lastClock=t;return t;};
 async function run(input){
  const time=clock();
  if(!input||!CODES.has(input.code)||typeof input.incidentId!=='string'||!/^[A-Za-z0-9:_-]{1,200}$/.test(input.incidentId)||!Number.isSafeInteger(input.observedAtMs)||input.observedAtMs>time||time-input.observedAtMs>maxEvidenceAgeMs)return {state:'ignored',reason:'invalid_or_stale_evidence'};
  // An operator stop or unknown advertising write must never be replayed by recovery.
  if(input.manualStop===true||input.unknownWrite===true||input.authenticated!==true)return {state:'blocked',reason:input.manualStop?'manual_stop':input.unknownWrite?'unknown_write':'authentication_unverified'};
  let record=await store.read(input.incidentId);
  if(record&&record.code!==input.code)return {state:'blocked',reason:'incident_conflict'};
  if(record?.state==='resolved'||record?.escalationClaimed)return {...record};
  if(record?.state==='repairing')return escalateOnce({...record,state:'needs_agent',reason:'repair_result_unknown'});
  if(record&&time-record.updatedAtMs<cooldownMs)return {...record,cooldown:true};
  record=record??{incidentId:input.incidentId,code:input.code,state:'detected',attempts:0,createdAtMs:time};
  const save=async(state,extra={})=>{record={...record,...extra,state,updatedAtMs:clock()};await store.write(input.incidentId,record);return {...record};};
  await save('diagnosing');
  if(typeof repair?.[input.code]!=='function')return escalateOnce({...record,state:'needs_agent',reason:'no_reviewed_handler'});
  if(record.attempts>=maxAttempts)return escalateOnce({...record,state:'needs_agent',reason:'repair_limit'});
  await save('repairing',{attempts:record.attempts+1});
  let result;
  try{result=await repair[input.code](Object.freeze({...input}));}catch{return escalateOnce({...record,state:'needs_agent',reason:'repair_result_unknown'});}
  if(result?.ok!==true)return escalateOnce({...record,state:'needs_agent',reason:'repair_failed'});
  await save('verifying');
  let evidence;
  try{evidence=await verify(Object.freeze({...input}),Object.freeze({...record}));}catch{evidence=null;}
  const checked=clock();
  if(evidence?.ok===true&&Number.isSafeInteger(evidence.observedAtMs)&&evidence.observedAtMs>=record.updatedAtMs&&evidence.observedAtMs<=checked&&checked-evidence.observedAtMs<=maxEvidenceAgeMs)return save('resolved',{verifiedAtMs:evidence.observedAtMs});
  return escalateOnce({...record,state:'needs_agent',reason:'verification_failed'});
 }
 async function escalateOnce(record){
  // Persist claim first: an interrupted/ambiguous queue handoff is not duplicated.
  record={...record,updatedAtMs:clock(),escalationClaimed:true};await store.write(record.incidentId,record);
  try{const receipt=await escalate(Object.freeze({...record}));record={...record,agentQueued:receipt?.ok===true};}catch{record={...record,agentQueued:false};}
  await store.write(record.incidentId,record);return {...record};
 }
 function tick(input){if(pending)return Promise.resolve({state:'busy'});pending=run(input).finally(()=>{pending=null;});return pending;}
 return Object.freeze({tick});
}
module.exports={createAutobidRecoveryLoop};
