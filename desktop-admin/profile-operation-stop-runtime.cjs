'use strict';
const {installAdvertisingProfilesBridge}=require('./advertising-profiles-bridge.cjs');
const {installExecutionControlBridge}=require('./execution-control-bridge.cjs');
const {installGroupAdvertisingBridge}=require('./group-advertising-bridge.cjs');
const {installProfileOperationStopBridge}=require('./profile-operation-stop-bridge.cjs');
/** Each active target owns private bridge cancellation/proof state. All private
 * subscriptions are released when that operation settles or runtime is disposed. */
function installProfileOperationStopRuntime({bridgeOptions,disarm,now=Date.now,onStopped,onApplied,stopCampaign}={}){
 const lanes=new Map();let active=true;
 const key=input=>typeof input?.connectionId==='string'&&typeof input?.productId==='string'?input.connectionId+':'+input.productId:null;
 const event=()=>({sender:bridgeOptions.webContents,senderFrame:bridgeOptions.webContents.mainFrame});
 const createLane=()=>{
  const controls=new Map(),groups=new Map(),disposers=[],registration=map=>({handle:(name,fn)=>map.set(name,fn),removeHandler:name=>map.delete(name)});let disposed=false;
  try{
   const profiles=installAdvertisingProfilesBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}}});disposers.push(profiles);
   disposers.push(installExecutionControlBridge({...bridgeOptions,ipcMain:registration(controls),now,onState:value=>{if(value.action==='stop')onStopped?.(value);}}));
   disposers.push(installGroupAdvertisingBridge({...bridgeOptions,ipcMain:registration(groups),now,onApplied}));
   const control=async(action,input)=>{const x=await controls.get('execution-control:'+action)(event(),input),s=await bridgeOptions.getSession();if(x?.status!=='ready'||x.actorId!==s?.actorId||x.sessionId!==s?.sessionId||x.connectionId!==input.connectionId||x.productId!==input.productId)throw Error('control_unavailable');return x.state;};
   return {refs:0,profiles,control,groups,dispose(){if(disposed)return;disposed=true;for(const dispose of disposers.reverse())try{dispose();}catch{}controls.clear();groups.clear();}};
  }catch(error){for(const dispose of disposers.reverse())try{dispose();}catch{}throw error;}
 };
 const laneFor=input=>{const lane=lanes.get(key(input));if(!active||!lane)throw Error('operation_unavailable');return lane;};
 const ipcMain={handle:(name,handler)=>bridgeOptions.ipcMain.handle(name,async(e,input,...rest)=>{
  if(!active)return {status:'unavailable'};
  // Reject foreign frames before allocating any private subscriptions.
  if(e?.sender!==bridgeOptions.webContents||e.senderFrame!==bridgeOptions.webContents.mainFrame||e.senderFrame?.url!=='kitsadmin://ui/index.html')return {status:'unavailable'};
  const target=key(input);let lane;
  try{if(target){lane=lanes.get(target);if(!lane){lane=createLane();lanes.set(target,lane);}lane.refs++;}return await handler(e,input,...rest);}
  catch{return {status:'unavailable'};}
  finally{if(lane&&--lane.refs===0){if(lanes.get(target)===lane)lanes.delete(target);lane.dispose();}}
 }),removeHandler:name=>bridgeOptions.ipcMain.removeHandler(name)};
 const stop=installProfileOperationStopBridge({...bridgeOptions,ipcMain,now,disarm,stopCampaign,
  readProfile:async input=>{const row=await laneFor(input).profiles.request(event(),{action:'overview',connectionId:input.connectionId});if(row?.status!=='ready')return row;const item=row.items.find(x=>x.id===input.profileId&&['campaignId','groupId','productId'].every(k=>x[k]===input[k]));return item?{status:'ready',actorId:row.actorId,sessionId:row.sessionId,...input,item}:{status:'unavailable'};},
  ensureTargetFresh:bridgeOptions.ensureTargetFresh,
  readControl:input=>laneFor(input).control('status',input),
  stopBid:input=>laneFor(input.scope).control('stop',{connectionId:input.scope.connectionId,productId:input.scope.productId,ruleId:input.ruleId,expectedRuleVersion:input.expectedRuleVersion,expectedControlVersion:input.expectedControlVersion,operationId:input.operationId}),
  readGroup:input=>laneFor(input).groups.get('group-advertising:request')(event(),{action:'read',...input}),
  updateGroup:input=>laneFor(input).groups.get('group-advertising:request')(event(),{action:'update',...input})
 });
 return()=>{if(!active)return;active=false;stop();for(const lane of lanes.values())lane.dispose();lanes.clear();};
}
module.exports={installProfileOperationStopRuntime};
