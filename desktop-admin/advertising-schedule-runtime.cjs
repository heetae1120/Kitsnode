'use strict';
const {installAdvertisingProfilesBridge}=require('./advertising-profiles-bridge.cjs');
const {installExecutionControlBridge}=require('./execution-control-bridge.cjs');
const {installGroupAdvertisingBridge}=require('./group-advertising-bridge.cjs');
const {createAdvertisingScheduleHost,validAdvertisingScheduleRecord}=require('./advertising-schedule-host.cjs');
const {createAdvertisingScheduleJournal}=require('./advertising-schedule-journal.cjs');
const {createAdvertisingScheduleResumeClient}=require('./advertising-schedule-resume-client.cjs');
const keys=['connectionId','campaignId','groupId','productId'];
const scope=x=>Object.fromEntries(keys.map(k=>[k,x[k]]));
/** Private independent bridge instances keep UI refreshes from aborting a
 * scheduled stop, and still use exactly the same authenticated server routes. */
function createAdvertisingScheduleRuntime({bridgeOptions,reportRoot,now=Date.now,onStarted,onStopped,onApplied}={}){
 if(!bridgeOptions||typeof reportRoot!=='string')throw TypeError('invalid_schedule_runtime');
 const controls=new Map(),groups=new Map(),registration=map=>({handle:(name,fn)=>map.set(name,fn),removeHandler:name=>map.delete(name)});
 const mainEvent=()=>({sender:bridgeOptions.webContents,senderFrame:bridgeOptions.webContents.mainFrame});
 const profileBridge=installAdvertisingProfilesBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}}});
 const controlBridge=installExecutionControlBridge({...bridgeOptions,ipcMain:registration(controls),now,onState:value=>{if(value.action==='stop')onStopped?.(value);}});
 const groupBridge=installGroupAdvertisingBridge({...bridgeOptions,ipcMain:registration(groups),now,onApplied});
 const resumeClient=createAdvertisingScheduleResumeClient({...bridgeOptions,now});
 const readProfile=input=>profileBridge.request(mainEvent(),{action:'read',...input.scope,profileId:input.profileId});
 async function control(action,input){const value=await controls.get('execution-control:'+action)(mainEvent(),input);const s=await bridgeOptions.getSession();if(value?.status!=='ready'||value.actorId!==s?.actorId||value.sessionId!==s?.sessionId||value.connectionId!==input.connectionId||value.productId!==input.productId)throw Error('control_unavailable');return value.state;}
 const host=createAdvertisingScheduleHost({enabled:true,getSession:bridgeOptions.getSession,subscribeSession:bridgeOptions.subscribeSession,now,readProfile,ensureTargetFresh:bridgeOptions.ensureTargetFresh,
  journal:createAdvertisingScheduleJournal({root:reportRoot,validate:validAdvertisingScheduleRecord}),
  readControl:input=>control('status',input),
  stopBid:input=>control('stop',{connectionId:input.scope.connectionId,productId:input.scope.productId,ruleId:input.ruleId,expectedRuleVersion:input.expectedRuleVersion,expectedControlVersion:input.expectedControlVersion,operationId:input.operationId}),
  readGroup:input=>groups.get('group-advertising:request')(mainEvent(),{action:'read',...input}),
  updateGroup:input=>groups.get('group-advertising:request')(mainEvent(),{action:'update',...input}),
  resumeProfile:async input=>{const result=await resumeClient.resume(input);if(result?.status==='ready'&&onStarted){const s=await bridgeOptions.getSession();const original={...scope(input),profileId:input.profileId,expectedProfileRevision:input.expectedProfileRevision,operationId:input.operationId};try{onStarted({session:s,input:original,response:result});}catch{}}return result;}
 });
 if(!host.start())throw Error('schedule_host_unavailable');
 return Object.freeze({host,
  async arm(value){const p=await readProfile({scope:scope(value.input),profileId:value.input.profileId});if(p?.status!=='ready'||p.actorId!==value.session.actorId||p.sessionId!==value.session.sessionId||keys.some(k=>p[k]!==value.input[k]))return {ok:false,reason:'profile_unavailable'};const registered=await host.armAfterVerifiedUserStart({...value,input:{...scope(value.input),profileId:value.input.profileId,expectedProfileRevision:value.input.expectedProfileRevision,operationId:value.input.operationId},profile:p.item});if(!registered.ok)return registered;await host.runNow();const actual=host.status().records.find(r=>r.armId===registered.armId);return {ok:!!actual&&['running','off_confirmed'].includes(actual.phase),armId:registered.armId,phase:actual?.phase??null,reason:actual?.reason??null};},
  disarm:input=>host.disarm(input),
  dispose(){host.stop();profileBridge();controlBridge();groupBridge();resumeClient.dispose();}
 });
}
module.exports={createAdvertisingScheduleRuntime};
