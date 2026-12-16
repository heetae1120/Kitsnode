'use strict';
const {createHash}=require('node:crypto');
const {validExecutionControlState}=require('./execution-control-bridge.cjs');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const stepId=(operationId,key)=>{const b=createHash('sha256').update(operationId+':'+key).digest().subarray(0,16);b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const s=b.toString('hex');return `${s.slice(0,8)}-${s.slice(8,12)}-${s.slice(12,16)}-${s.slice(16,20)}-${s.slice(20)}`;};
/** A campaign OFF cancels every local reservation first, then drains owned bids.
 * The existing authenticated provider is the only writer. No group/ad write. */
function createCampaignOperationStop({getSession,readProfiles,readRecords,disarm,disarmCampaign,readControl,stopBid,campaign,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),isActive=()=>true}={}){
 const pending=new Set(),used=new Set();
 return async input=>{
  const {connectionId,campaignId,operationId}=input,key=connectionId+':'+campaignId;
  if(!uuid(connectionId)||!/^cmp-[A-Za-z0-9-]{1,100}$/.test(campaignId??'')||!uuid(operationId)||pending.has(key))return {status:'unavailable',reason:'busy'};
  pending.add(key);let partial=false;
  try{
   const owner=await getSession(),deadline=now()+90000;
   const current=async()=>{const s=await getSession();if(input.guard)await input.guard();if(input.signal?.aborted||!isActive()||now()>deadline||!s||!owner||!uuid(s.actorId)||!uuid(s.sessionId)||typeof s.token!=='string'||!s.token||!Number.isSafeInteger(s.expiresAtMs)||s.expiresAtMs<=now()||['actorId','sessionId','token','expiresAtMs'].some(k=>s[k]!==owner[k]))throw Error('session_changed');};
   await current();const op=owner.actorId+':'+owner.sessionId+':'+operationId;
   if(used.has(op)||used.size>=1000)throw Error('operation_already_requested');used.add(op);
   const overview=await readProfiles({action:'overview',connectionId});await current();
   if(overview?.status!=='ready'||overview.actorId!==owner.actorId||overview.sessionId!==owner.sessionId||overview.connectionId!==connectionId||!Array.isArray(overview.items)||overview.items.length>500)throw Error('profiles_unavailable');
   const cancelled=disarmCampaign?await disarmCampaign({actorId:owner.actorId,connectionId,campaignId}):null;await current();if(disarmCampaign&&cancelled?.ok!==true)throw Error('schedule_disarm_unconfirmed');
   const rows=overview.items.filter(p=>p.campaignId===campaignId),records=(cancelled?.records??readRecords()).filter(r=>r.actorId===owner.actorId&&r.scope.connectionId===connectionId&&r.scope.campaignId===campaignId);
   const targets=new Map();for(const p of [...rows,...records.map(r=>r.scope)]){
    if(!/^grp-[A-Za-z0-9-]{1,100}$/.test(p.groupId)||!/^nad-[A-Za-z0-9-]{1,100}$/.test(p.productId))throw Error('profiles_unavailable');
    if(targets.has(p.productId)&&targets.get(p.productId).groupId!==p.groupId)throw Error('profiles_unavailable');
    targets.set(p.productId,{connectionId,campaignId,groupId:p.groupId,productId:p.productId});
   }
   // Awaiting disarm fences an in-flight scheduler transition before any OFF.
   for(const scope of targets.values()){await current();if((await disarm({actorId:owner.actorId,connectionId,productId:scope.productId}))?.ok!==true)throw Error('schedule_disarm_unconfirmed');await current();}
   const stopped=[];
   for(const scope of targets.values()){
    await current();let state=await readControl({connectionId,productId:scope.productId});await current();if(!validExecutionControlState(state,now()))throw Error('control_unavailable');
    if(state.running){const before=state;state=await stopBid({scope,ruleId:before.ruleId,expectedRuleVersion:before.ruleVersion,expectedControlVersion:before.controlVersion,operationId:stepId(operationId,'stop:'+scope.productId)});await current();if(!validExecutionControlState(state,now())||state.running||state.ruleId!==before.ruleId||state.ruleVersion!==before.ruleVersion||state.controlVersion!==before.controlVersion+1||state.settingsFingerprint!==before.settingsFingerprint)throw Error('write_result_unknown');}
    stopped.push({scope,state});
   }
   partial=true;
   const same=(a,b)=>['ruleId','ruleVersion','controlVersion','settingsFingerprint','running'].every(k=>a[k]===b[k]);
   for(const entry of stopped){let state=entry.state;const drain=now()+60000;while(state.inFlight){if(now()>=drain)throw Error('in_flight_timeout');await sleep(500);await current();state=await readControl({connectionId,productId:entry.scope.productId});await current();if(!validExecutionControlState(state,now())||!same(state,entry.state))throw Error('control_changed');}}
   await current();let before=await campaign('read',{connectionId,campaignId});await current();
   const bound=x=>x?.status==='ready'&&x.actorId===owner.actorId&&x.sessionId===owner.sessionId&&x.connectionId===connectionId&&x.campaignId===campaignId&&typeof x.campaignEnabled==='boolean'&&x.automationRunning===false&&x.inFlight===false;
   if(!bound(before))throw Error('campaign_busy');
   for(const entry of stopped){const state=await readControl({connectionId,productId:entry.scope.productId});await current();if(!validExecutionControlState(state,now())||state.inFlight||!same(state,entry.state))throw Error('control_changed');}
   if(before.campaignEnabled){const result=await campaign('update',{connectionId,campaignId,enabled:false,operationId:stepId(operationId,'campaign-off')});await current();if(!bound(result)||result.applied!==true||result.campaignEnabled)throw Error('write_result_unknown');}
   const final=await campaign('read',{connectionId,campaignId});await current();if(!bound(final)||final.campaignEnabled)throw Error('campaign_off_unconfirmed');
   return {...final,applied:true,campaignOffConfirmed:true,advertisingScheduleArmed:false};
  }catch(error){return {status:'unavailable',reason:['session_changed','operation_already_requested','profiles_unavailable','schedule_disarm_unconfirmed','control_unavailable','control_changed','in_flight_timeout','campaign_busy','campaign_off_unconfirmed','write_result_unknown'].includes(error?.message)?error.message:'unavailable',partialStopConfirmed:partial};}
  finally{pending.delete(key);}
 };
}
module.exports={createCampaignOperationStop};
