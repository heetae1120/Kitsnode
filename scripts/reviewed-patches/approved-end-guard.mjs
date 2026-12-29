import {isDeepStrictEqual} from 'node:util';

// An OFF-only incident operation. It neither releases a bid quarantine nor
// registers/restarts a schedule. The caller supplies authenticated exact reads.
export async function runApprovedEndGuard({approval,readCurrent,readProvider,writeOff,loadReceipt,saveReceipt,now=Date.now}={}){
 const t=now();
 if(!approval||!Number.isSafeInteger(approval.endAtMs)||!Number.isSafeInteger(t)||t<approval.endAtMs||t>approval.endAtMs+3600000)throw Error('outside_approved_end');
 let last=t;
 const check=async()=>{
  const at=now();if(!Number.isSafeInteger(at)||at<last||at<approval.endAtMs||at>approval.endAtMs+3600000)throw Error('outside_approved_end');last=at;
  const current=await readCurrent();
  if(!current?.authorized||current.newerRegistration||current.record?.pendingOperationId)throw Error('current_authority_or_registration_changed');
  const r=current.record;
  for(const k of ['armId','actorId','profileId','profileRevision','profileFingerprint','ruleId','ruleVersion','settingsFingerprint','scope','windows','schedule'])
   if(!isDeepStrictEqual(r?.[k],approval[k]))throw Error('approved_definition_changed');
  if(!['hold','disarmed','off_confirmed'].includes(r.phase)||r.phase==='disarmed'&&r.reason!=='control_changed'||r.phase==='hold'&&!['control_unavailable','session_changed'].includes(r.reason))throw Error('manual_or_unverified_state');
 };
 await check();
 let receipt=await loadReceipt();
 if(receipt&&(!isDeepStrictEqual(receipt.scope,approval.scope)||receipt.armId!==approval.armId||receipt.endAtMs!==approval.endAtMs))throw Error('foreign_incident_receipt');
 receipt??={version:1,armId:approval.armId,scope:approval.scope,endAtMs:approval.endAtMs,steps:[],state:'verifying'};
 const nodes=['campaign','group','ad'];
 for(const name of nodes){
  await check();const before=await readProvider();
  if(nodes.some(x=>typeof before[x]?.off!=='boolean'))throw Error('unverified_provider_state');
  if(before[name].off){if(!receipt.steps.some(x=>x.name===name))receipt.steps.push({name,state:'already_off',at:now()});await saveReceipt(receipt);continue;}
  const prior=receipt.steps.find(x=>x.name===name);
  if(prior){receipt.state='needs_reconciliation';await saveReceipt(receipt);return receipt;}
  const step={name,state:'sending',at:now()};receipt.steps.push(step);await saveReceipt(receipt);
  await check(); // Durable receipt persistence may yield to a newer user action.
  try{await writeOff(name);}catch{step.state='unconfirmed';}
  const after=await readProvider();
  if(after[name]?.off!==true){step.state='unconfirmed';receipt.state='needs_reconciliation';await saveReceipt(receipt);return receipt;}
  step.state='off_confirmed';step.confirmedAt=now();await saveReceipt(receipt);
 }
 const actual=await readProvider();receipt.allOff=nodes.every(x=>actual[x]?.off===true);
 receipt.state=receipt.allOff?'off_confirmed':'needs_reconciliation';receipt.checkedAt=now();await saveReceipt(receipt);return receipt;
}
