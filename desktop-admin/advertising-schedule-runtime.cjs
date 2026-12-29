const {randomUUID}=require('node:crypto');
const {validExecutionControlState}=require('./execution-control-bridge.cjs');
const {createCampaignOperationStop}=require('./campaign-operation-stop.cjs');
'use strict';
const {installAdvertisingProfilesBridge}=require('./advertising-profiles-bridge.cjs');
const {installExecutionControlBridge}=require('./execution-control-bridge.cjs');
const {installCampaignAdvertisingBridge}=require('./campaign-advertising-bridge.cjs');
const {installGroupAdvertisingBridge}=require('./group-advertising-bridge.cjs');
const {createAdvertisingScheduleHost,validAdvertisingScheduleRecord,schedulePosition,validAdvertisingScheduleProfile}=require('./advertising-schedule-host.cjs');
const {createAdvertisingScheduleJournal}=require('./advertising-schedule-journal.cjs');
const {createScheduleOccurrenceJournal}=require('./schedule-occurrence-journal.cjs');
const {installProfilePreflightBridge}=require('./profile-preflight-bridge.cjs');
const {createAdvertisingScheduleResumeClient}=require('./advertising-schedule-resume-client.cjs');
const keys=['connectionId','campaignId','groupId','productId'];
const scope=x=>Object.fromEntries(keys.map(k=>[k,x[k]]));
/** Private independent bridge instances keep UI refreshes from aborting a
 * scheduled stop, and still use exactly the same authenticated server routes. */
function createAdvertisingScheduleRuntime({campaignOnly=false,bridgeOptions,reportRoot,now=Date.now,onStarted,onStopped,onApplied}={}){
 if(!bridgeOptions||typeof reportRoot!=='string')throw TypeError('invalid_schedule_runtime');
 const controls=new Map(),groups=new Map(),campaigns=new Map(),registration=map=>({handle:(name,fn)=>map.set(name,fn),removeHandler:name=>map.delete(name)});
 const mainEvent=()=>({sender:bridgeOptions.webContents,senderFrame:bridgeOptions.webContents.mainFrame});
 const profileBridge=installAdvertisingProfilesBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}}});
 const controlBridge=installExecutionControlBridge({...bridgeOptions,ipcMain:registration(controls),now,onState:value=>{if(value.action==='stop')onStopped?.(value);}});
 const groupBridge=installGroupAdvertisingBridge({...bridgeOptions,ipcMain:registration(groups),now,onApplied});
 const campaignBridge=installCampaignAdvertisingBridge({...bridgeOptions,ipcMain:registration(campaigns),now});
 const campaign=(action,input)=>campaigns.get('campaign-advertising:request')(mainEvent(),{action,...input});
 const preflight=installProfilePreflightBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}},now});
 const resumeClient=createAdvertisingScheduleResumeClient({...bridgeOptions,now});
 const campaignTimetable=p=>JSON.stringify({schedule:p.schedule,windows:p.settings?.windows?.map(w=>({day:w.day,startMinute:w.startMinute,endMinute:w.endMinute})).sort((a,b)=>a.day-b.day||a.startMinute-b.startMinute)});
 const coherentCampaign=async(scope,p)=>{if(!campaignOnly)return true;const x=await profileBridge.request(mainEvent(),{action:'overview',connectionId:scope.connectionId}),s=await bridgeOptions.getSession();return x?.status==='ready'&&x.actorId===s?.actorId&&x.sessionId===s?.sessionId&&Array.isArray(x.items)&&x.items.filter(q=>q.selected&&q.campaignId===scope.campaignId).every(q=>q.schedule?.endAction==='stop_ad'&&campaignTimetable(q)===campaignTimetable(p));};
 const readProfile=async input=>{const x=await profileBridge.request(mainEvent(),{action:'read',...input.scope,profileId:input.profileId});if(x?.status==='ready'&&!await coherentCampaign(input.scope,x.item))return {status:'unavailable',reason:'campaign_schedule_conflict'};return x;};
 async function control(action,input){const value=await controls.get('execution-control:'+action)(mainEvent(),input);const s=await bridgeOptions.getSession();if(value?.status!=='ready'||value.actorId!==s?.actorId||value.sessionId!==s?.sessionId||value.connectionId!==input.connectionId||value.productId!==input.productId)throw Error('control_unavailable');return value.state;}
 const occurrence=createScheduleOccurrenceJournal({root:reportRoot,now,campaignOnly});
 const host=createAdvertisingScheduleHost({enabled:true,campaignOnly,autoRecover:true,getSession:bridgeOptions.getSession,subscribeSession:bridgeOptions.subscribeSession,now,readProfile,ensureTargetFresh:bridgeOptions.ensureTargetFresh,
  journal:{...createAdvertisingScheduleJournal({root:reportRoot,validate:validAdvertisingScheduleRecord}),...occurrence},
  checkStartBudget:async input=>{const value=await preflight.check(mainEvent(),{...input.scope,profileId:input.profileId,expectedProfileRevision:input.profileRevision});return {ok:value?.status==='ready',reason:value?.reason};},
  readControl:input=>control('status',input),
  stopBid:input=>control('stop',{connectionId:input.scope.connectionId,productId:input.scope.productId,ruleId:input.ruleId,expectedRuleVersion:input.expectedRuleVersion,expectedControlVersion:input.expectedControlVersion,operationId:input.operationId}),
  readGroup:input=>groups.get('group-advertising:request')(mainEvent(),{action:'read',...input}),
  readCampaign:input=>campaign('read',input),
  updateCampaign:input=>campaign('update',input),
  updateGroup:input=>groups.get('group-advertising:request')(mainEvent(),{action:'update',...input}),
  resumeProfile:async input=>{const result=await resumeClient.resume(input);if(result?.status==='ready'&&onStarted){const s=await bridgeOptions.getSession();const original={...scope(input),profileId:input.profileId,expectedProfileRevision:input.expectedProfileRevision,operationId:input.operationId};try{onStarted({session:s,input:original,response:result});}catch{}}return result;}
 });
 let active=true;const campaignVersions=new Map(),stoppingCampaigns=new Set(),startTickets=new Map();
 const campaignKey=input=>input.connectionId+':'+input.campaignId;
 const performCampaignStop=createCampaignOperationStop({getSession:bridgeOptions.getSession,readProfiles:input=>profileBridge.request(mainEvent(),input),readRecords:()=>host.status().records,disarmCampaign:input=>host.disarmCampaign(input),disarm:input=>host.disarm(input),readControl:input=>control('status',input),stopBid:input=>control('stop',{connectionId:input.scope.connectionId,productId:input.scope.productId,ruleId:input.ruleId,expectedRuleVersion:input.expectedRuleVersion,expectedControlVersion:input.expectedControlVersion,operationId:input.operationId}),campaign,now,isActive:()=>active});
 const stopCampaign=async input=>{const key=campaignKey(input);if(stoppingCampaigns.has(key))return {status:'unavailable',reason:'busy'};stoppingCampaigns.add(key);campaignVersions.set(key,(campaignVersions.get(key)??0)+1);try{return await performCampaignStop(input);}finally{stoppingCampaigns.delete(key);}};
 if(!host.start())throw Error('schedule_host_unavailable');
 async function prepareDelete({session,input,guard}={}){
  const current=async()=>{const s=await bridgeOptions.getSession();return active&&(!guard||await guard())&&s&&session&&s.expiresAtMs>now()&&['actorId','sessionId','token','expiresAtMs'].every(k=>s[k]===session[k]);};
  try{
   if(!await current())return {ok:false,reason:'session_changed'};
   const profile=await profileBridge.request(mainEvent(),{action:'read',...scope(input),profileId:input.profileId});
   if(!await current()||profile?.status!=='ready'||profile.actorId!==session.actorId||profile.sessionId!==session.sessionId||keys.some(k=>profile[k]!==input[k])||profile.item?.id!==input.profileId||profile.item.revision!==input.expectedRevision)return {ok:false,reason:'profile_changed'};
   const target={connectionId:input.connectionId,productId:input.productId},before=await control('status',target);
   if(!await current()||!validExecutionControlState(before,now()))return {ok:false,reason:'control_unavailable'};
   if(before.running||before.inFlight)return {ok:false,reason:before.inFlight?'group_unresolved':'group_running'};
   // Cancel only this saved profile's future registration. Terminal history and
   // other profiles in the same group remain intact. No provider switch writes.
   if((await host.disarm({actorId:session.actorId,...target,profileId:input.profileId,maxProfileRevision:input.expectedRevision}))?.ok!==true)return {ok:false,reason:'schedule_disarm_unconfirmed'};
   if(!await current())return {ok:false,reason:'session_changed'};
   const after=await control('status',target);
   if(!await current()||!validExecutionControlState(after,now()))return {ok:false,reason:'control_unavailable'};
   if(after.inFlight)return {ok:false,reason:'group_unresolved'};
   if(after.running)return {ok:false,reason:'group_running'};
   if(['ruleId','ruleVersion','controlVersion','settingsFingerprint'].some(k=>before[k]!==after[k]))return {ok:false,reason:'control_unavailable'};
   return {ok:true};
  }catch{return {ok:false,reason:'control_unavailable'};}
 }
 return Object.freeze({host,stopCampaign,prepareDelete,
  async cancelWaiting(value){
   const key=campaignKey(value.input);
   if(!active||!campaignOnly||stoppingCampaigns.has(key))return {ok:false,reason:'campaign_busy'};
   stoppingCampaigns.add(key);
   campaignVersions.set(key,(campaignVersions.get(key)??0)+1);
   try{return await host.cancelWaiting(value);}finally{stoppingCampaigns.delete(key);}
  },
  async prepareStart({session,input,signal}={}){
   try{
    const key=campaignKey(input),startVersion=campaignVersions.get(key)??0;
    if(campaignOnly){if(stoppingCampaigns.has(key))return {ok:false,reason:'campaign_busy'};for(const [id,ticket] of startTickets)if(now()-ticket.at>300000)startTickets.delete(id);if(startTickets.size>=1000)return {ok:false,reason:'campaign_busy'};startTickets.set(input.operationId,{key,version:startVersion,at:now()});}
    const sameSession=async()=>{const current=await bridgeOptions.getSession();return !signal?.aborted&&(!campaignOnly||!stoppingCampaigns.has(key)&&(campaignVersions.get(key)??0)===startVersion)&&current&&session&&['actorId','sessionId','token','expiresAtMs'].every(k=>current[k]===session[k])&&current.expiresAtMs>now();};
    if(!await sameSession())return {ok:false,reason:'campaign_unavailable'};
    if(bridgeOptions.ensureTargetFresh&&(await bridgeOptions.ensureTargetFresh({scope:scope(input),session:{actorId:session.actorId,sessionId:session.sessionId}}))?.ok!==true)return {ok:false,reason:'campaign_unavailable'};
    const value=await readProfile({scope:scope(input),profileId:input.profileId}),p=value?.item;
    if(value?.reason==='campaign_schedule_conflict')return {ok:false,reason:'campaign_schedule_conflict'};
    if(!await sameSession()||value?.status!=='ready'||value.actorId!==session.actorId||value.sessionId!==session.sessionId||keys.some(k=>value[k]!==input[k])||!validAdvertisingScheduleProfile(p)||p.id!==input.profileId||p.revision!==input.expectedProfileRevision)return {ok:false,reason:'profile_changed'};
    // Check the exact creative before enabling any parent or registering a schedule.
    const adCheck=await groups.get('group-advertising:request')(mainEvent(),{action:'read',...scope(input)});
    if(!await sameSession()||adCheck?.status!=='ready'||adCheck.actorId!==session.actorId||adCheck.sessionId!==session.sessionId||keys.some(k=>adCheck[k]!==input[k]))return {ok:false,reason:'group_unavailable'};
    if(campaignOnly&&input.reservationOnly===true){
     if(adCheck.campaignEnabled!==false||typeof adCheck.groupEnabled!=='boolean'||typeof adCheck.adEnabled!=='boolean'||adCheck.automationRunning!==false||adCheck.inFlight!==false||adCheck.writeEnabled!==true)return {ok:false,reason:'group_unavailable'};
    }else if(adCheck.adEnabled!==true)return {ok:false,reason:'ad_off'};
    const position=schedulePosition({windows:p.settings.windows,schedule:p.schedule},now());if(input.reservationOnly===true&&position.inside)return {ok:false,reason:'reservation_time_passed'};if(!position.inside)return {ok:position.nextBoundaryAtMs!==null,reason:position.nextBoundaryAtMs===null?'expired_schedule':null};
    const target={connectionId:input.connectionId,campaignId:input.campaignId};const current=await campaign('read',target);
    if(!await sameSession()||current?.status!=='ready'||current.actorId!==session.actorId||current.sessionId!==session.sessionId||current.connectionId!==target.connectionId||current.campaignId!==target.campaignId)return {ok:false,reason:'campaign_unavailable'};
    const freshProfile=async()=>{const fresh=await readProfile({scope:scope(input),profileId:input.profileId});return await sameSession()&&fresh?.status==='ready'&&fresh.actorId===session.actorId&&fresh.sessionId===session.sessionId&&keys.every(k=>fresh[k]===input[k])&&validAdvertisingScheduleProfile(fresh.item)&&fresh.item.id===p.id&&fresh.item.revision===p.revision&&schedulePosition({windows:fresh.item.settings.windows,schedule:fresh.item.schedule},now()).inside;};
    if(current.campaignEnabled!==true){
     if(current.automationRunning||current.inFlight)return {ok:false,reason:'campaign_busy'};
     if(current.campaignEnabled!==false||current.writeEnabled!==true)return {ok:false,reason:'campaign_unavailable'};
     if(!await freshProfile())return {ok:false,reason:'profile_changed'};
     const applied=await campaign('update',{...target,enabled:true,operationId:require('node:crypto').randomUUID()});
     if(!await sameSession()||applied?.status!=='ready'||applied.actorId!==session.actorId||applied.sessionId!==session.sessionId||applied.connectionId!==target.connectionId||applied.campaignId!==target.campaignId||applied.applied!==true||applied.campaignEnabled!==true)return {ok:false,reason:'campaign_on_unconfirmed'};
    }
    if(!await freshProfile())return {ok:false,reason:'profile_changed'};
    const groupTarget=scope(input),group=await groups.get('group-advertising:request')(mainEvent(),{action:'read',...groupTarget});
    const groupBound=value=>value?.status==='ready'&&value.actorId===session.actorId&&value.sessionId===session.sessionId&&keys.every(k=>value[k]===input[k])&&value.campaignEnabled===true;
    if(!await sameSession()||!groupBound(group))return {ok:false,reason:'group_unavailable'};
    if(group.groupEnabled===true)return {ok:true,advertisingPrepared:true};
    if(group.groupEnabled!==false||group.automationRunning||group.inFlight||group.writeEnabled!==true)return {ok:false,reason:'group_unavailable'};
    if(!await freshProfile())return {ok:false,reason:'profile_changed'};
    const applied=await groups.get('group-advertising:request')(mainEvent(),{action:'update',...groupTarget,enabled:true,operationId:require('node:crypto').randomUUID()});
    return await sameSession()&&groupBound(applied)&&applied.applied===true&&applied.groupEnabled===true?{ok:true,advertisingPrepared:true}:{ok:false,reason:'group_on_unconfirmed'};
   }catch{return {ok:false,reason:'campaign_on_unconfirmed'};}
  },
  async arm(value){
   const ticket=startTickets.get(value.input.operationId),key=campaignKey(value.input);
   if(campaignOnly&&(stoppingCampaigns.has(key)||ticket&&(ticket.key!==key||ticket.version!==(campaignVersions.get(key)??0)))){
    // A delayed start response must never re-arm after a later manual OFF.
    // If OFF has completed, stop only the exact newly started generation.
    if(!stoppingCampaigns.has(key)){try{const s=await bridgeOptions.getSession(),expected=value.response?.state;if(s?.actorId===value.session.actorId&&s?.sessionId===value.session.sessionId){const actual=await control('status',{connectionId:value.input.connectionId,productId:value.input.productId});if(validExecutionControlState(actual,now())&&actual.running&&['ruleId','ruleVersion','controlVersion','settingsFingerprint'].every(k=>actual[k]===expected?.[k]))await control('stop',{connectionId:value.input.connectionId,productId:value.input.productId,ruleId:actual.ruleId,expectedRuleVersion:actual.ruleVersion,expectedControlVersion:actual.controlVersion,operationId:randomUUID()});}}catch{}}
    return {ok:false,reason:'campaign_stopped'};
   }
   const p=await readProfile({scope:scope(value.input),profileId:value.input.profileId});if(p?.status!=='ready'||p.actorId!==value.session.actorId||p.sessionId!==value.session.sessionId||keys.some(k=>p[k]!==value.input[k]))return {ok:false,reason:'profile_unavailable'};const registered=await host.armAfterVerifiedUserStart({...value,input:{...scope(value.input),profileId:value.input.profileId,expectedProfileRevision:value.input.expectedProfileRevision,operationId:value.input.operationId,reservationOnly:value.input.reservationOnly===true},profile:p.item});if(!registered.ok)return registered;await host.runNow();const actual=host.status().records.find(r=>r.armId===registered.armId);return {ok:!!actual&&['running','off_confirmed'].includes(actual.phase),armId:registered.armId,phase:actual?.phase??null,reason:actual?.reason??null};},
  disarm:input=>{if(campaignOnly&&input.campaignId){const key=campaignKey(input);campaignVersions.set(key,(campaignVersions.get(key)??0)+1);}return host.disarm(input);},
  dispose(){active=false;host.stop();profileBridge();controlBridge();groupBridge();campaignBridge();resumeClient.dispose();preflight();}
 });
}
module.exports={createAdvertisingScheduleRuntime};
