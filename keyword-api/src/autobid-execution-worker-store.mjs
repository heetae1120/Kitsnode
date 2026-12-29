const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const integer=v=>Number.isSafeInteger(v)&&v>=0;
const pick=(value,keys)=>Object.fromEntries(keys.map(k=>[k,value?.[k]]));
/** Private worker RPC only. Never accepts an administrator/configuration pool
 * with direct execution writes. The SQL grant is a separate worker group. */
export function createAutobidExecutionWorkerStore({enabled=false,pool,trustedAdminActorId,maxLatenessMs=60000}={}){
 const disabled=Object.freeze({listDue:async()=>null,listRefreshTargets:async()=>null,resolveBinding:async()=>null,recordTarget:async()=>false,claim:async()=>null,markSendingWithBudget:async()=>false,consumeIntent:async()=>false,attestNoDispatch:async()=>false,resolveIntentBinding:async()=>null,verifyAuthority:async()=>false,verifyBudget:async()=>false,finish:async()=>null,observe:async()=>null,stop:async()=>null});
 if(enabled!==true)return disabled;
 if(typeof pool?.query!=='function'||!uuid(trustedAdminActorId)||!Number.isSafeInteger(maxLatenessMs)||maxLatenessMs<1||maxLatenessMs>=600000)throw TypeError('invalid_worker_dependencies');
 const rpc=async(action,payload)=>{if(['claim','mark','consume','resolve_intent','verify'].includes(action))payload={...payload,maxLatenessMs};let body;try{body=JSON.stringify(structuredClone(payload));}catch{throw Error('worker_store_unavailable');}if(Buffer.byteLength(body)>65536)throw Error('worker_store_unavailable');
  try{return (await pool.query({text:'SELECT kitsnode_autobid_admin.worker_action($1,$2,$3::jsonb) AS value',values:[trustedAdminActorId,action,body],query_timeout:12000})).rows[0]?.value??null;}catch{throw Error('worker_store_unavailable');}};
 const page=async(action,input={})=>{if(!integer(input.scheduledAtMs)||input.scheduledAtMs%600000||input.cursor!==null&&!uuid(input.cursor)||!integer(input.limit)||input.limit<1||input.limit>100)throw TypeError('invalid_worker_context');return rpc(action,{...pick(input,['scheduledAtMs','cursor','limit']),maxLatenessMs});};
 const verify=async({claim}={})=>uuid(claim?.ruleId)?await rpc('verify',{ruleId:claim.ruleId,claim})===true:false;
 return Object.freeze({
  listDue:input=>page('list_due',input),listRefreshTargets:input=>page('targets',input),
  async resolveBinding(claim){if(!uuid(claim?.ruleId)||!await verify({claim}))return null;return rpc('context',{ruleId:claim.ruleId});},
  async recordTarget({binding,observedAtMs,spendWon,spendObservedAtMs}={}){if(!uuid(binding?.ruleId)||!integer(observedAtMs)||spendWon!==undefined&&(!integer(spendWon)||!integer(spendObservedAtMs)))return false;return (await rpc('record_target',{ruleId:binding.ruleId,binding,observedAtMs,...(spendWon===undefined?{}:{spendWon,spendObservedAtMs})}))?.ok===true;},
  claim:input=>rpc('claim',{...pick(input,['ruleId','slotId','ruleVersion','expectedSlotMs']),maxLatenessMs}),
  async markSendingWithBudget(input){return await rpc('mark',pick(input,['ruleId','attemptId','slotId','ruleVersion','beforeBid','proposedBid','windowStartsAtMs','windowEndsAtMs','windowMaxBid']))===true;},
  async consumeIntent(input){return await rpc('consume',{attemptId:input?.attemptId??input?.intentId,...pick(input,['customerId','targetId','groupId','expectedBid','desiredBid'])})===true;},
  async attestNoDispatch(input){if(!uuid(input?.ruleId)||!uuid(input?.attemptId)||!['pre_dispatch_unavailable','pre_dispatch_mode_changed','pre_dispatch_expired','pre_dispatch_read_unavailable','pre_dispatch_intent_unverified'].includes(input?.reason))return false;return await rpc('attest_no_dispatch',pick(input,['ruleId','attemptId','reason']))===true;},
  resolveIntentBinding:input=>rpc('resolve_intent',pick(input,['ruleId','attemptId','customerId','productId','groupId','campaignId','expectedBid','newBid'])),
  verifyAuthority:verify,verifyBudget:verify,
  finish:input=>rpc('finish',pick(input,['ruleId','attemptId','slotId','ruleVersion','status','reason'])),
  observe:event=>rpc('observe',{event}),
  // Desktop-authenticated stopping is deliberately owned by its separate API.
  stop:async()=>null,
 });
}
