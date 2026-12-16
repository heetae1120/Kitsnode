'use strict';
const {createHash}=require('node:crypto');
const {validExecutionControlState}=require('./execution-control-bridge.cjs');
const {advertisingScheduleProfileFingerprint}=require('./advertising-schedule-host.cjs');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const stepId=(op,step)=>{const b=createHash('sha256').update(op+':'+step).digest().subarray(0,16);b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const s=b.toString('hex');return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join('-');};
/** User-requested one-shot OFF. Provider journals own durable mutation IDs; unknown results never trigger retries. */
function installProfileOperationStopBridge({ipcMain,webContents,getSession,subscribeSession,readProfile,readControl,stopBid,readGroup,updateGroup,disarm,ensureTargetFresh=async()=>({ok:true}),now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),timeoutMs=90000,drainTimeoutMs=60000,stopCampaign}={}){
 if(![getSession,subscribeSession,readProfile,readControl,stopBid,readGroup,updateGroup,disarm,ensureTargetFresh,now,sleep,ipcMain?.handle,ipcMain?.removeHandler].every(f=>typeof f==='function')||!webContents||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000||!Number.isSafeInteger(drainTimeoutMs)||drainTimeoutMs<1||drainTimeoutMs>60000)throw Error('invalid_configuration');
 let active=true,epoch=0;const pending=new Set(),used=new Set();const off=subscribeSession(()=>{epoch++;});
 const sender=e=>active&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
 const auth=s=>uuid(s?.actorId)&&uuid(s.sessionId)&&typeof s.token==='string'&&s.token.length>0&&Number.isSafeInteger(s.expiresAtMs)&&s.expiresAtMs>now();
 ipcMain.handle('profile-execution:stop',async(e,input,...rest)=>{
  let partial=null;const fields=['connectionId','campaignId','groupId','productId','profileId','expectedProfileRevision','operationId'];const fail=reason=>({status:'unavailable',reason,...(partial??{})});
  if(rest.length||!sender(e)||!exact(input,fields)||!uuid(input.connectionId)||!uuid(input.profileId)||!uuid(input.operationId)||!Number.isSafeInteger(input.expectedProfileRevision)||input.expectedProfileRevision<1||!['campaignId','groupId','productId'].every((k,i)=>typeof input[k]==='string'&&new RegExp('^'+['cmp','grp','nad'][i]+'-[A-Za-z0-9-]{1,100}$').test(input[k])))return fail('invalid_input');
  const q=structuredClone(input),scope=Object.fromEntries(fields.slice(0,4).map(k=>[k,q[k]])),key=q.connectionId+':'+q.groupId;if(pending.has(key))return fail('busy');pending.add(key);let timer,expired=false;const ticket=epoch;
  try{return await Promise.race([(async()=>{
   const s=await getSession();if(!sender(e)||!auth(s))return fail('session_changed');const owner={...s},operationKey=owner.actorId+':'+owner.sessionId+':'+q.operationId;
   if(used.has(operationKey))return fail('operation_already_requested');if(used.size>=1000)return fail('operation_limit');used.add(operationKey);
   const current=async()=>{const a=await getSession();if(expired||!sender(e)||ticket!==epoch||!auth(a)||['actorId','sessionId','token','expiresAtMs'].some(k=>a[k]!==owner[k]))throw Error('session_changed');};
   let profileHash;
   const profile=async()=>{await current();const x=await readProfile({...scope,profileId:q.profileId});await current();if(x?.status!=='ready'||x.actorId!==owner.actorId||x.sessionId!==owner.sessionId||!Object.entries(scope).every(([k,v])=>x[k]===v)||x.item?.id!==q.profileId||x.item.revision!==q.expectedProfileRevision||x.item.selected!==true)throw Error('profile_changed');const hash=advertisingScheduleProfileFingerprint(x.item);if(profileHash&&profileHash!==hash)throw Error('profile_changed');profileHash=hash;return x.item;};
   const control=async()=>{await current();const x=await readControl({connectionId:q.connectionId,productId:q.productId});await current();if(!validExecutionControlState(x,now()))throw Error('control_unavailable');return x;};
   const same=(a,b)=>a.ruleId===b.ruleId&&a.ruleVersion===b.ruleVersion&&a.controlVersion===b.controlVersion&&a.settingsFingerprint===b.settingsFingerprint&&a.running===b.running;
   const groupValid=x=>x?.status==='ready'&&x.actorId===owner.actorId&&x.sessionId===owner.sessionId&&Object.entries(scope).every(([k,v])=>x[k]===v)&&typeof x.groupEnabled==='boolean'&&typeof x.automationRunning==='boolean'&&typeof x.inFlight==='boolean';
   if(typeof stopCampaign==='function'){
    await profile();await current();const result=await stopCampaign({connectionId:q.connectionId,campaignId:q.campaignId,operationId:q.operationId,guard:current});await current();
    if(result?.status!=='ready'||result.actorId!==owner.actorId||result.sessionId!==owner.sessionId||result.connectionId!==q.connectionId||result.campaignId!==q.campaignId||result.campaignOffConfirmed!==true)return fail(result?.reason??'campaign_off_unconfirmed');
    return {status:'ready',actorId:owner.actorId,sessionId:owner.sessionId,...scope,profileId:q.profileId,profileRevision:q.expectedProfileRevision,advertisingScheduleArmed:false,campaignOffConfirmed:true};
   }
   if((await disarm({actorId:owner.actorId,connectionId:q.connectionId,productId:q.productId}))?.ok!==true)throw Error('schedule_disarm_unconfirmed');await current();let state=await control();
   if(state.running){const before=state;await current();state=await stopBid({scope,ruleId:before.ruleId,expectedRuleVersion:before.ruleVersion,expectedControlVersion:before.controlVersion,operationId:stepId(q.operationId,'stop')});await current();if(!validExecutionControlState(state,now())||state.running||state.ruleId!==before.ruleId||state.ruleVersion!==before.ruleVersion||state.controlVersion!==before.controlVersion+1||state.settingsFingerprint!==before.settingsFingerprint)throw Error('write_result_unknown');}
   partial={actorId:owner.actorId,sessionId:owner.sessionId,...scope,profileId:q.profileId,profileRevision:q.expectedProfileRevision,partialStopConfirmed:true,advertisingScheduleArmed:false};
   const stopped=state,deadline=now()+drainTimeoutMs;while(state.inFlight){if(now()>=deadline)throw Error('in_flight_timeout');await sleep(Math.min(1000,deadline-now()));await profile();state=await control();if(!same(stopped,state))throw Error('control_changed');}
   await current();if((await ensureTargetFresh({scope,session:{actorId:owner.actorId,sessionId:owner.sessionId},profileId:q.profileId,profileRevision:q.expectedProfileRevision}))?.ok!==true)throw Error('target_unavailable');await current();await profile();const g=await readGroup(scope);await current();if(!groupValid(g)||g.automationRunning||g.inFlight)throw Error('group_unavailable');const checked=await control();if(!same(stopped,checked)||checked.inFlight)throw Error('control_changed');await profile();await current();
   if(g.groupEnabled){const result=await updateGroup({...scope,enabled:false,operationId:stepId(q.operationId,'off')});await current();if(!groupValid(result)||result.applied!==true||result.groupEnabled!==false)throw Error('write_result_unknown');}
   const final=await readGroup(scope);await current();if(!groupValid(final)||final.groupEnabled||final.automationRunning||final.inFlight)throw Error('group_off_unconfirmed');const finalControl=await control();if(!same(stopped,finalControl)||finalControl.inFlight)throw Error('control_changed');await profile();
   return {status:'ready',actorId:owner.actorId,sessionId:owner.sessionId,...scope,profileId:q.profileId,profileRevision:q.expectedProfileRevision,advertisingScheduleArmed:false,groupOffConfirmed:true};
  })(),new Promise(resolve=>{timer=setTimeout(()=>{expired=true;resolve(fail('timeout'));},timeoutMs);})]);}catch(error){const safe=['session_changed','profile_changed','control_changed','control_unavailable','schedule_disarm_unconfirmed','in_flight_timeout','group_unavailable','write_result_unknown','group_off_unconfirmed','target_unavailable'];return fail(safe.includes(error?.message)?error.message:'unavailable');}finally{clearTimeout(timer);pending.delete(key);}
 });return()=>{active=false;epoch++;off?.();ipcMain.removeHandler('profile-execution:stop');};
}
module.exports={installProfileOperationStopBridge};
