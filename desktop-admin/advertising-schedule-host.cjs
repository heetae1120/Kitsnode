'use strict';
const {createHash,randomUUID}=require('node:crypto');
const {validExecutionControlState}=require('./execution-control-bridge.cjs');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const whole=(x,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const time=x=>whole(x,0,8640000000000000-10*86400000);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const scopeKeys=['connectionId','campaignId','groupId','productId'];
const validScope=x=>exact(x,scopeKeys)&&uuid(x.connectionId)&&['campaignId','groupId','productId'].every((k,i)=>typeof x[k]==='string'&&new RegExp('^'+['cmp','grp','nad'][i]+'-[A-Za-z0-9-]{1,100}$').test(x[k]));
const canonical=x=>Array.isArray(x)?x.map(canonical):object(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const pick=(x,keys)=>Object.fromEntries(keys.map(k=>[k,x[k]]));
const profileKeys=['id','revision','selected','settings','schedule','representativeKeyword','device','searchSurface'];
const advertisingScheduleProfileFingerprint=p=>createHash('sha256').update(JSON.stringify(canonical(pick(p,profileKeys)))).digest('hex');
const validDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const validWindows=x=>Array.isArray(x)&&x.length>=1&&x.length<=42&&x.every(w=>exact(w,['day','startMinute','endMinute'])&&whole(w.day,0,6)&&whole(w.startMinute,0,1439)&&whole(w.endMinute,w.startMinute+1,1440));
const validSchedule=x=>exact(x,['mode','startDate','endDate','endAction'])&&x.endAction==='stop_ad'&&(x.mode==='weekly'?x.startDate===null&&x.endDate===null:x.mode==='dated'&&validDate(x.startDate)&&validDate(x.endDate)&&x.startDate<=x.endDate);
const validProfile=p=>object(p)&&uuid(p.id)&&whole(p.revision,1)&&p.selected===true&&p.device==='pc'&&p.searchSurface==='shopping'&&typeof p.representativeKeyword==='string'&&p.representativeKeyword===p.representativeKeyword.trim().normalize('NFC')&&p.representativeKeyword.length>0&&p.representativeKeyword.length<=100&&!/[\u0000-\u001f\u007f]/.test(p.representativeKeyword)&&object(p.settings)&&Array.isArray(p.settings.windows)&&validWindows(p.settings.windows.map(w=>pick(w,['day','startMinute','endMinute'])))&&validSchedule(p.schedule);
const advertisingSchedulePhases=Object.freeze(['initializing','bootstrap_stopped','running','stop_sending','stopped','off_sending','off_confirmed','campaign_on_sending','on_sending','on_confirmed','resume_sending','disarmed','hold']);
const advertisingScheduleReasons=Object.freeze(['manual_disarmed','superseded','session_changed','profile_changed','control_changed','group_changed','profile_unavailable','control_unavailable','group_unavailable','campaign_unavailable','campaign_busy','campaign_on_unconfirmed','in_flight_timeout','write_result_unknown','journal_unavailable','clock_unavailable','resume_unconfirmed','boundary_changed','invalid_record','expired_schedule','budget_unavailable','budget_reached','daily_budget_reached','unavailable']);
const recordKeys=['schemaVersion','armId','actorId','sessionId','scope','profileId','profileRevision','profileFingerprint','ruleId','ruleVersion','controlVersion','settingsFingerprint','windows','schedule','phase','reason','armedAtMs','updatedAtMs','lastBoundaryAtMs','pendingOperationId'];
function validAdvertisingScheduleRecord(r){
 return (exact(r,recordKeys)||exact(r,[...recordKeys,'creativeOffOwned'])&&typeof r.creativeOffOwned==='boolean')&&r.schemaVersion===1&&[r.armId,r.actorId,r.sessionId,r.profileId,r.ruleId].every(uuid)&&validScope(r.scope)&&whole(r.profileRevision,1)&&whole(r.ruleVersion)&&whole(r.controlVersion)&&hash(r.profileFingerprint)&&hash(r.settingsFingerprint)&&validWindows(r.windows)&&validSchedule(r.schedule)&&advertisingSchedulePhases.includes(r.phase)&&(r.reason===null||advertisingScheduleReasons.includes(r.reason))&&time(r.armedAtMs)&&time(r.updatedAtMs)&&r.updatedAtMs>=r.armedAtMs&&(r.lastBoundaryAtMs===null||time(r.lastBoundaryAtMs)&&r.lastBoundaryAtMs<=r.updatedAtMs)&&(r.pendingOperationId===null||uuid(r.pendingOperationId))&&(!r.phase.endsWith('_sending')||uuid(r.pendingOperationId));
}
function schedulePosition(r,at){
 const shifted=new Date(at+32400000),midnight=Date.parse(shifted.toISOString().slice(0,10)+'T00:00:00Z')-32400000,intervals=[];
 const first=r.schedule.mode==='dated'?Math.max(midnight,Date.parse(r.schedule.startDate+'T00:00:00Z')-32400000):midnight;
 for(let n=-1;n<=8;n++){const base=first+n*86400000,d=new Date(base+32400000),date=d.toISOString().slice(0,10),day=(d.getUTCDay()+6)%7;if(r.schedule.mode==='dated'&&(date<r.schedule.startDate||date>r.schedule.endDate))continue;for(const w of r.windows)if(w.day===day)intervals.push([base+w.startMinute*60000,base+w.endMinute*60000]);}
 intervals.sort((a,b)=>a[0]-b[0]);const merged=[];for(const v of intervals){const last=merged.at(-1);if(last&&v[0]<=last[1])last[1]=Math.max(last[1],v[1]);else merged.push([...v]);}
 const current=merged.find(v=>v[0]<=at&&at<v[1]);return {inside:!!current,nextBoundaryAtMs:current?.[1]??merged.find(v=>v[0]>at)?.[0]??null};
}

/** Main-only authenticated orchestration. This host owns no transport, API keys,
 * ad collector or raw file access. Durable journal writes precede every mutation.
 * All sending states recovered after a crash are held, never replayed. */
function createAdvertisingScheduleHost({enabled=false,campaignOnly=false,autoRecover=false,getSession,subscribeSession,readProfile,readControl,stopBid,readGroup,updateGroup,readCampaign,updateCampaign,resumeProfile,checkStartBudget,ensureTargetFresh,journal,now=Date.now,timers={}}={}){
 const disabled={enabled:false,busy:false,state:'disabled',records:[]};
 if(enabled!==true)return Object.freeze({start:()=>false,stop(){},runNow:async()=>disabled,status:()=>disabled,armAfterVerifiedUserStart:async()=>({ok:false,reason:'disabled'}),disarm:async()=>({ok:false,reason:'disabled'})});
 const setTimer=timers.setTimer??setTimeout,clearTimer=timers.clearTimer??clearTimeout;
 if(![getSession,subscribeSession,readProfile,readControl,stopBid,readGroup,updateGroup,readCampaign,updateCampaign,resumeProfile,journal?.load,journal?.save,now,setTimer,clearTimer].every(x=>typeof x==='function')||checkStartBudget!==undefined&&typeof checkStartBudget!=='function'||ensureTargetFresh!==undefined&&typeof ensureTargetFresh!=='function')throw TypeError('invalid_configuration');
 const records=new Map(),loaded=new Set(),cancelled=new Set(),providerChecked=new Map(),budgetStopChecked=new Map(),recoveryChecked=new Map();let active=false,busy=false,epoch=0,credentialEpoch=0,refreshing=null,owner=null,timer=null,unsubscribe=null,lastTime=-1,queue=Promise.resolve(),hostState='stopped';
 const clock=()=>{const t=now();if(!time(t)||t<lastTime)throw Error('clock_unavailable');lastTime=t;return t;};
 const sessionOK=s=>uuid(s?.actorId)&&uuid(s.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token)&&time(s.expiresAtMs)&&s.expiresAtMs>clock();
 const groupKey=r=>[r.actorId,r.scope.connectionId,r.scope.groupId].join(':');
 const snapshot=()=>({enabled:true,busy,state:hostState,records:[...records.values()].map(r=>structuredClone(r))});
 const enqueue=fn=>{const task=queue.then(fn,fn);queue=task.catch(()=>{});return task;};
 const clear=()=>{if(timer!==null){clearTimer(timer);timer=null;}};
 const persist=async r=>{if(!validAdvertisingScheduleRecord(r))throw Error('invalid_record');if((await journal.save(structuredClone(r)))?.ok!==true)throw Error('journal_unavailable');records.set(r.armId,r);return r;};
 const phase=async(r,next,reason=null,extra={})=>persist({...r,...extra,phase:next,reason,updatedAtMs:clock()});
 const hold=async(r,why)=>{hostState='attention';return phase(r,'hold',advertisingScheduleReasons.includes(why)?why:'unavailable');};
 const sameOwner=(a,b)=>a&&b&&a.actorId===b.actorId&&a.sessionId===b.sessionId;
 const defer=()=>{const error=Error('refresh_pending');error.readOnlyDefer=true;return error;};
 const current=async(r,ticket)=>{if(!active||ticket!==epoch||cancelled.has(groupKey(r)))return false;if(sameOwner(refreshing,r))throw defer();const credentials=credentialEpoch,s=await getSession();if(!active||ticket!==epoch||cancelled.has(groupKey(r)))return false;if(credentials!==credentialEpoch||sameOwner(refreshing,r))throw defer();return sessionOK(s)&&sameOwner(s,r);};
 const read=async(r,ticket,fn)=>{if(!await current(r,ticket))throw Error('session_changed');const credentials=credentialEpoch;let value,error;try{value=await fn();}catch(e){error=e;}if(!await current(r,ticket))throw Error('session_changed');if(credentials!==credentialEpoch)throw defer();if(error)throw error;return value;};
 async function load(actorId){if(loaded.has(actorId))return;const rows=await journal.load(actorId);if(!Array.isArray(rows)||rows.length>1000||rows.some(r=>!validAdvertisingScheduleRecord(r)||r.actorId!==actorId)||new Set(rows.map(r=>r.armId)).size!==rows.length)throw Error('invalid_record');for(const original of rows){let r=structuredClone(original);if(r.phase.endsWith('_sending')||['initializing','bootstrap_stopped','on_confirmed'].includes(r.phase))r=await phase(r,'hold','write_result_unknown');records.set(r.armId,r);}loaded.add(actorId);}
 const sameControl=(r,s,running,allowInFlight=false)=>validExecutionControlState(s,clock())&&s.ruleId===r.ruleId&&s.ruleVersion===r.ruleVersion&&s.controlVersion===r.controlVersion&&s.settingsFingerprint===r.settingsFingerprint&&s.running===running&&(allowInFlight||!s.inFlight);
 // A quarantined bid auto-stop is not a user cancellation. Retain the approved
 // end obligation for diagnosis, but neither absorb its version nor replay ON,
 // bidding or OFF while the provider write remains unresolved.
 const uncertainBidStop=(r,s)=>validExecutionControlState(s,clock())&&s.ruleId===r.ruleId&&s.ruleVersion===r.ruleVersion&&s.settingsFingerprint===r.settingsFingerprint&&s.controlVersion===r.controlVersion+1&&s.running===false&&s.inFlight===true&&s.blockReason==='unresolved_attempt'&&s.stopReason==='other';
 const budgetStopped=(r,s)=>validExecutionControlState(s,clock())&&s.ruleId===r.ruleId&&s.ruleVersion===r.ruleVersion&&s.settingsFingerprint===r.settingsFingerprint&&s.controlVersion===r.controlVersion+1&&!s.running&&s.stopReason==='daily_budget_reached';
 const profileMatches=(r,p)=>validProfile(p)&&p.id===r.profileId&&p.revision===r.profileRevision&&advertisingScheduleProfileFingerprint(p)===r.profileFingerprint;
 async function checkedProfile(r,ticket){if(ensureTargetFresh){const fresh=await read(r,ticket,()=>ensureTargetFresh({scope:structuredClone(r.scope),session:{actorId:r.actorId,sessionId:r.sessionId},profileId:r.profileId,profileRevision:r.profileRevision}));if(fresh?.ok!==true)throw Error('profile_unavailable');}const s=await read(r,ticket,()=>readProfile({scope:structuredClone(r.scope),profileId:r.profileId}));if(s?.status!=='ready'||s.actorId!==r.actorId||s.sessionId!==r.sessionId||scopeKeys.some(k=>s[k]!==r.scope[k])||!profileMatches(r,s.item))throw Error(s?.status==='ready'?'profile_changed':'profile_unavailable');return s.item;}
 async function checkedControl(r,ticket,running,allowInFlight=false){const s=await read(r,ticket,()=>readControl(pick(r.scope,['connectionId','productId'])));if(!sameControl(r,s,running,allowInFlight))throw Error(uncertainBidStop(r,s)?'control_unavailable':validExecutionControlState(s,clock())?'control_changed':'control_unavailable');return s;}
 const groupObserved=(r,g)=>g?.status==='ready'&&g.actorId===r.actorId&&g.sessionId===r.sessionId&&scopeKeys.every(k=>g[k]===r.scope[k])&&typeof g.groupEnabled==='boolean'&&g.writeEnabled===true&&typeof g.automationRunning==='boolean'&&typeof g.inFlight==='boolean';
 const groupValid=(r,g)=>groupObserved(r,g)&&!g.automationRunning&&!g.inFlight;
 const campaignObserved=(r,c)=>c?.status==='ready'&&c.actorId===r.actorId&&c.sessionId===r.sessionId&&c.connectionId===r.scope.connectionId&&c.campaignId===r.scope.campaignId&&typeof c.campaignEnabled==='boolean'&&typeof c.automationRunning==='boolean'&&typeof c.inFlight==='boolean';
 async function checkedStartBudget(r,ticket,transaction){
  if(!checkStartBudget)return; // Legacy hosts; the installed runtime always supplies this gate.
  transaction.budgets??=new Map();
  const peers=campaignOnly?[...records.values()].filter(p=>p.actorId===r.actorId&&p.scope.connectionId===r.scope.connectionId&&p.scope.campaignId===r.scope.campaignId&&!['hold','disarmed','running'].includes(p.phase)&&schedulePosition(p,clock()).inside):[r];
  for(const peer of peers){
   const checked=transaction.budgets.get(peer.armId),t=clock();
   if(checked!==undefined&&t>=checked&&t-checked<60000&&new Date(t+32400000).toISOString().slice(0,10)===new Date(checked+32400000).toISOString().slice(0,10))continue;
   await checkedProfile(peer,ticket);
   const budget=await read(peer,ticket,()=>checkStartBudget({scope:structuredClone(peer.scope),profileId:peer.profileId,profileRevision:peer.profileRevision}));
   if(budget?.ok!==true)throw Error(budget?.reason==='budget_reached'?'budget_reached':'budget_unavailable');
   transaction.budgets.set(peer.armId,t);
  }
 }
 async function ensureCampaign(r,ticket,transaction){
  await checkedProfile(r,ticket);await checkedControl(r,ticket,false);
  const c=await read(r,ticket,()=>readCampaign(pick(r.scope,['connectionId','campaignId'])));if(!campaignObserved(r,c))throw Error('campaign_unavailable');
  if(campaignOnly&&Array.isArray(c.enabledGroups)){
   const owned=new Set([...records.values()].filter(p=>p.actorId===r.actorId&&p.scope.connectionId===r.scope.connectionId&&p.scope.campaignId===r.scope.campaignId&&!['hold','disarmed'].includes(p.phase)&&schedulePosition(p,clock()).inside).map(p=>p.scope.groupId));
   if(c.enabledGroups.some(group=>!owned.has(group?.groupId)))throw Error('campaign_busy');
  }
  if(c.campaignEnabled)return r;
  await checkedStartBudget(r,ticket,transaction);
  if(c.automationRunning||c.inFlight)throw Error('campaign_busy');if(c.writeEnabled!==true)throw Error('campaign_unavailable');
  const previous=r.phase;transaction.before=r;r=await phase(r,'campaign_on_sending',null,{pendingOperationId:randomUUID()});
  await checkedProfile(r,ticket);await checkedControl(r,ticket,false);
  if(!await current(r,ticket)||!schedulePosition(r,clock()).inside)throw Error('boundary_changed');
  transaction.writeIssued=true;const credentials=credentialEpoch,value=await updateCampaign({...pick(r.scope,['connectionId','campaignId']),enabled:true,operationId:r.pendingOperationId});
  if(credentials!==credentialEpoch||!await current(r,ticket)||!campaignObserved(r,value)||value.applied!==true||!value.campaignEnabled)throw Error('campaign_on_unconfirmed');
  r=await phase(r,previous,null,{pendingOperationId:null});transaction.before=null;transaction.writeIssued=false;return r;
 }
 async function switchRegisteredTarget(r,ticket,enabled,target,transaction){
  await checkedProfile(r,ticket);await checkedControl(r,ticket,false);
  const g=await read(r,ticket,()=>readGroup(structuredClone(r.scope))),field=target==='ad'?'adEnabled':'groupEnabled';
  if(!groupValid(r,g)||typeof g[field]!=='boolean')throw Error('group_unavailable');
  if(transaction.cancelGuard&&(enabled||g.campaignEnabled!==false||!await transaction.cancelGuard()))throw Error('group_changed');
  if(g[field]===enabled)return r;
  if(enabled)await checkedStartBudget(r,ticket,transaction);
  if(!transaction.budgetStop&&schedulePosition(r,clock()).inside!==enabled)throw Error('boundary_changed');
  const previous=r.phase,reason=r.reason;transaction.before=r;
  r=await phase(r,enabled?'on_sending':'off_sending',reason,{pendingOperationId:randomUUID(),...(target==='ad'&&!enabled?{creativeOffOwned:true}:{})});
  await checkedProfile(r,ticket);await checkedControl(r,ticket,false);
  if(!await current(r,ticket)||!transaction.budgetStop&&schedulePosition(r,clock()).inside!==enabled)throw Error('boundary_changed');
  if(transaction.cancelGuard&&!await transaction.cancelGuard())throw Error('session_changed');
  transaction.writeIssued=true;const credentials=credentialEpoch,value=await updateGroup({...r.scope,enabled,operationId:r.pendingOperationId,...(target==='ad'?{target:'ad'}:{})});
  if(credentials!==credentialEpoch||!await current(r,ticket)||!groupValid(r,value)||value.applied!==true||value[field]!==enabled)throw Error('write_result_unknown');
  const confirmed=await phase(r,previous,reason,{pendingOperationId:null});
  transaction.before=null;transaction.writeIssued=false;return confirmed;
 }
 async function switchCampaignOff(r,ticket,transaction){
  const budgetStop=r.reason==='daily_budget_reached';transaction.budgetStop=budgetStop;
  const peers=[...records.values()].filter(p=>p.actorId===r.actorId&&p.scope.connectionId===r.scope.connectionId&&p.scope.campaignId===r.scope.campaignId&&!['disarmed','hold'].includes(p.phase));
  // One parent switch requires a single campaign timetable. Never pause an
  // unrelated peer with a different boundary or silently expose it out of hours.
  for(const peer of peers)if(!same(peer.schedule,r.schedule)||!same([...peer.windows].sort((a,b)=>a.day-b.day||a.startMinute-b.startMinute),[...r.windows].sort((a,b)=>a.day-b.day||a.startMinute-b.startMinute))||!budgetStop&&schedulePosition(peer,clock()).inside)throw Error('campaign_busy');
  for(let peer of peers){
   await checkedProfile(peer,ticket);
   if(peer.armId===r.armId)continue;
   let state=await read(peer,ticket,()=>readControl(pick(peer.scope,['connectionId','productId'])));
   if(budgetStop&&budgetStopped(peer,state))peer=await phase(peer,'stopped',r.reason,{controlVersion:state.controlVersion,lastBoundaryAtMs:r.lastBoundaryAtMs});
   if(!sameControl(peer,state,state?.running,true))throw Error('control_changed');
   if(state.running){transaction.before=peer;peer=await phase(peer,'stop_sending',r.reason,{pendingOperationId:randomUUID(),lastBoundaryAtMs:budgetStop?r.lastBoundaryAtMs:clock()});transaction.writeIssued=true;const credentials=credentialEpoch;state=await stopBid({scope:structuredClone(peer.scope),ruleId:peer.ruleId,expectedRuleVersion:peer.ruleVersion,expectedControlVersion:peer.controlVersion,operationId:peer.pendingOperationId});if(credentials!==credentialEpoch||!await current(peer,ticket)||!validExecutionControlState(state,clock())||state.running||state.ruleId!==peer.ruleId||state.ruleVersion!==peer.ruleVersion||state.settingsFingerprint!==peer.settingsFingerprint||state.controlVersion!==peer.controlVersion+1)throw Error('write_result_unknown');peer=await phase(peer,'stopped',r.reason,{controlVersion:state.controlVersion,pendingOperationId:null});transaction.before=null;transaction.writeIssued=false;}
   if(state.inFlight){if(clock()-peer.updatedAtMs>=60000)throw Error('in_flight_timeout');return r;}
  }
  await checkedProfile(r,ticket);await checkedControl(r,ticket,false);
  const c=await read(r,ticket,()=>readCampaign(pick(r.scope,['connectionId','campaignId'])));
  if(!campaignObserved(r,c)||c.automationRunning||c.inFlight||c.writeEnabled!==true)throw Error('campaign_busy');
  if(c.campaignEnabled&&Array.isArray(c.enabledGroups)&&c.enabledGroups.some(group=>!peers.some(peer=>peer.scope.groupId===group?.groupId)))throw Error('campaign_busy');
  if(c.campaignEnabled){transaction.before=r;r=await phase(r,'off_sending',r.reason,{pendingOperationId:randomUUID()});await checkedProfile(r,ticket);await checkedControl(r,ticket,false);if(!await current(r,ticket)||!budgetStop&&schedulePosition(r,clock()).inside)throw Error('boundary_changed');transaction.writeIssued=true;const credentials=credentialEpoch,value=await updateCampaign({...pick(r.scope,['connectionId','campaignId']),enabled:false,operationId:r.pendingOperationId});if(credentials!==credentialEpoch||!await current(r,ticket)||!campaignObserved(r,value)||value.applied!==true||value.campaignEnabled)throw Error('write_result_unknown');}
  // Only registered peers are direct targets. The parent is already OFF before
  // lowering either child switch, and no record is confirmed until all agree.
  if(r.phase==='off_sending'){r=await phase(r,'stopped',r.reason,{pendingOperationId:null});transaction.before=null;transaction.writeIssued=false;}
  for(const old of peers){let peer=records.get(old.armId);peer=await switchRegisteredTarget(peer,ticket,false,'group',transaction);await switchRegisteredTarget(peer,ticket,false,'ad',transaction);}
  for(const old of peers){const peer=records.get(old.armId);await checkedProfile(peer,ticket);await checkedControl(peer,ticket,false);const g=await read(peer,ticket,()=>readGroup(structuredClone(peer.scope)));if(!groupValid(peer,g)||g.groupEnabled!==false||g.adEnabled!==false||g.campaignEnabled!==false)throw Error('write_result_unknown');}
  for(const old of peers){
   const peer=records.get(old.armId);
   await phase(peer,budgetStop?'disarmed':'off_confirmed',r.reason,{pendingOperationId:null,...(budgetStop?{lastBoundaryAtMs:r.lastBoundaryAtMs}:{})});
  }
  r=records.get(r.armId);transaction.before=null;transaction.writeIssued=false;
  return r;
 }
 async function switchGroup(r,ticket,enabled,transaction){
  if(campaignOnly&&!enabled)return switchCampaignOff(r,ticket,transaction);
  if(enabled){
   await checkedStartBudget(r,ticket,transaction);
   if(campaignOnly&&r.phase==='off_confirmed'&&r.creativeOffOwned===true){r=await switchRegisteredTarget(r,ticket,true,'ad',transaction);r=await phase(r,'off_confirmed',null,{creativeOffOwned:false,pendingOperationId:null});transaction.before=null;transaction.writeIssued=false;}
   const ad=await read(r,ticket,()=>readGroup(structuredClone(r.scope)));if(!groupObserved(r,ad)||ad.adEnabled===false)throw Error('group_unavailable');r=await ensureCampaign(r,ticket,transaction);
  }
  await checkedProfile(r,ticket);await checkedControl(r,ticket,false);
  const g=await read(r,ticket,()=>readGroup(structuredClone(r.scope)));if(!groupValid(r,g))throw Error('group_unavailable');
  // A fresh provider fingerprint must not absorb an external control change.
  await checkedControl(r,ticket,false);await checkedProfile(r,ticket);
  if(schedulePosition(r,clock()).inside!==enabled)throw Error('boundary_changed');
  if(g.groupEnabled===enabled)return phase(r,enabled?'on_confirmed':'off_confirmed',null,{pendingOperationId:null});
  transaction.before=r;r=await phase(r,enabled?'on_sending':'off_sending',null,{pendingOperationId:randomUUID()});
  await checkedProfile(r,ticket);await checkedControl(r,ticket,false);
  if(!await current(r,ticket)||schedulePosition(r,clock()).inside!==enabled)throw Error('write_result_unknown');
  transaction.writeIssued=true;const credentials=credentialEpoch,applied=await updateGroup({...r.scope,enabled,operationId:r.pendingOperationId});
  if(credentials!==credentialEpoch)throw Error('write_result_unknown');
  if(!await current(r,ticket)||!groupValid(r,applied)||applied.applied!==true||applied.groupEnabled!==enabled)throw Error('write_result_unknown');
  r=await phase(r,enabled?'on_confirmed':'off_confirmed',null,{pendingOperationId:null});transaction.before=null;transaction.writeIssued=false;return r;
 }
 async function processRecord(original,ticket){let r=original;const transaction={before:null,writeIssued:false};
  try{
   if(!await current(r,ticket))return hold(r,'session_changed');
   const pos=schedulePosition(r,clock());let bootstrap=false;
   if(campaignOnly&&['running','initializing'].includes(r.phase)&&(!pos.inside||clock()-(budgetStopChecked.get(r.armId)??-Infinity)>=15000)){
    budgetStopChecked.set(r.armId,clock());
    let state;
    try{state=await read(r,ticket,()=>readControl(pick(r.scope,['connectionId','productId'])));}
    catch(error){if(error?.readOnlyDefer||error?.message==='session_changed'||!pos.inside)throw error;}
    if(budgetStopped(r,state))r=await phase(r,'stopped','daily_budget_reached',{controlVersion:state.controlVersion,lastBoundaryAtMs:clock()});
   }
   if(r.phase==='running'&&pos.inside){
    if(journal.provider&&clock()-(providerChecked.get(r.armId)??-Infinity)>=60000){
     let observation=null;try{observation=await read(r,ticket,()=>readGroup(structuredClone(r.scope)));if(!groupObserved(r,observation)||observation.automationRunning!==true)observation=null;}catch(error){if(error?.readOnlyDefer||error?.message==='session_changed')throw error;}
     await journal.provider(r,observation);providerChecked.set(r.armId,clock());
    }return;
   }
   if(r.phase==='off_confirmed'&&!pos.inside)return;
   if(r.phase==='initializing'&&pos.inside){
    await checkedProfile(r,ticket);await checkedControl(r,ticket,true,true);
    const g=await read(r,ticket,()=>readGroup(structuredClone(r.scope)));if(!groupObserved(r,g)||!g.automationRunning)throw Error('group_unavailable');
    await checkedControl(r,ticket,true,true);await checkedProfile(r,ticket);
    const c=await read(r,ticket,()=>readCampaign(pick(r.scope,['connectionId','campaignId'])));if(!campaignObserved(r,c))throw Error('campaign_unavailable');
    if(c.campaignEnabled&&g.groupEnabled&&schedulePosition(r,clock()).inside){const running=await phase(r,'running');if(journal.provider){await journal.provider(running,g);providerChecked.set(r.armId,clock());}return;}
    bootstrap=!g.groupEnabled||!c.campaignEnabled;
   }
   if(r.phase==='running'||r.phase==='initializing'){
    // Stopping this already-owned rule must not depend on catalog/profile TTL.
    // Provider switching still requires fresh exact profile/hierarchy below.
    await checkedControl(r,ticket,true,true);
    if(!bootstrap&&schedulePosition(r,clock()).inside)return;
    transaction.before=r;r=await phase(r,'stop_sending',null,{pendingOperationId:randomUUID(),lastBoundaryAtMs:clock()});
    if(!await current(r,ticket)||!bootstrap&&schedulePosition(r,clock()).inside)throw Error('write_result_unknown');
    transaction.writeIssued=true;const credentials=credentialEpoch,s=await stopBid({scope:structuredClone(r.scope),ruleId:r.ruleId,expectedRuleVersion:r.ruleVersion,expectedControlVersion:r.controlVersion,operationId:r.pendingOperationId});
    if(credentials!==credentialEpoch)throw Error('write_result_unknown');
    if(!await current(r,ticket)||!validExecutionControlState(s,clock())||s.running||s.ruleId!==r.ruleId||s.ruleVersion!==r.ruleVersion||s.settingsFingerprint!==r.settingsFingerprint||s.controlVersion!==r.controlVersion+1)throw Error('write_result_unknown');
    r=await phase(r,bootstrap?'bootstrap_stopped':'stopped',null,{controlVersion:s.controlVersion,pendingOperationId:null});transaction.before=null;transaction.writeIssued=false;
   }
   if(r.phase==='bootstrap_stopped'){
    await checkedProfile(r,ticket);const s=await checkedControl(r,ticket,false,true);
    if(s.inFlight){if(clock()-r.updatedAtMs>=60000)return await hold(r,'in_flight_timeout');return;}
    if(!schedulePosition(r,clock()).inside)return await switchGroup(r,ticket,false,transaction);
    r=await switchGroup(r,ticket,true,transaction);
   }
   if(r.phase==='stopped'){
    await checkedProfile(r,ticket);const s=await checkedControl(r,ticket,false,true);
    if(s.inFlight){if(clock()-r.updatedAtMs>=60000)return await hold(r,'in_flight_timeout');return;}
    if(r.reason!=='daily_budget_reached'&&schedulePosition(r,clock()).inside)throw Error('boundary_changed');return await switchGroup(r,ticket,false,transaction);
   }
   if(r.phase==='off_confirmed'){
    r=await switchGroup(r,ticket,true,transaction);
   }
   if(r.phase==='on_confirmed'){
    if(!schedulePosition(r,clock()).inside)return await switchGroup(r,ticket,false,transaction);
    r=await ensureCampaign(r,ticket,transaction);
    await checkedProfile(r,ticket);await checkedControl(r,ticket,false);
    const g=await read(r,ticket,()=>readGroup(structuredClone(r.scope)));if(!groupValid(r,g)||!g.groupEnabled)throw Error('group_changed');
    await checkedControl(r,ticket,false);await checkedProfile(r,ticket);
    if(!schedulePosition(r,clock()).inside)throw Error('boundary_changed');
    transaction.before=r;r=await phase(r,'resume_sending',null,{pendingOperationId:randomUUID(),lastBoundaryAtMs:clock()});
    await checkedProfile(r,ticket);await checkedControl(r,ticket,false);
    if(!await current(r,ticket)||!schedulePosition(r,clock()).inside)throw Error('write_result_unknown');
    transaction.writeIssued=true;const credentials=credentialEpoch,value=await resumeProfile({...r.scope,profileId:r.profileId,expectedProfileRevision:r.profileRevision,operationId:r.pendingOperationId,expectedRuleId:r.ruleId,expectedRuleVersion:r.ruleVersion,expectedControlVersion:r.controlVersion});
    if(credentials!==credentialEpoch)throw Error('write_result_unknown');
    const s=value?.state;if(!await current(r,ticket)||value?.status!=='ready'||value.actorId!==r.actorId||value.sessionId!==r.sessionId||value.connectionId!==r.scope.connectionId||value.productId!==r.scope.productId||value.profileId!==r.profileId||value.profileRevision!==r.profileRevision||value.automationState!=='awaiting_observations'||value.advertisingChanged!==false||!validExecutionControlState(s,clock())||!s.running||s.inFlight||s.ruleId!==r.ruleId||s.ruleVersion!==r.ruleVersion||s.settingsFingerprint!==r.settingsFingerprint||s.controlVersion!==r.controlVersion+1)throw Error('resume_unconfirmed');
    const running=await phase(r,'running',null,{controlVersion:s.controlVersion,pendingOperationId:null});transaction.before=null;transaction.writeIssued=false;if(journal.provider){await journal.provider(running,g);providerChecked.set(r.armId,clock());}
   }
  }catch(error){const latest=records.get(r.armId)??r;if(campaignOnly&&!error?.readOnlyDefer&&(transaction.writeIssued||latest.phase.endsWith('_sending'))){for(const peer of [...records.values()])if(peer.actorId===r.actorId&&peer.scope.connectionId===r.scope.connectionId&&peer.scope.campaignId===r.scope.campaignId&&peer.phase!=='disarmed')await hold(peer,'write_result_unknown');return;}if(error?.readOnlyDefer&&!transaction.writeIssued){if(transaction.before&&latest.phase.endsWith('_sending'))await phase(latest,transaction.before.phase,transaction.before.reason,{pendingOperationId:null,lastBoundaryAtMs:transaction.before.lastBoundaryAtMs});hostState='waiting_auth';return;}if(!latest.phase.endsWith('_sending')&&['profile_changed','control_changed','group_changed'].includes(error?.message))await phase(latest,'disarmed',error.message);else await hold(latest,transaction.writeIssued||latest.phase.endsWith('_sending')?'write_result_unknown':error?.message);}
 }
 function armTimer(){if(!active||busy)return;clear();let wait=5000;const t=clock();for(const r of records.values())if(!['hold','disarmed'].includes(r.phase)){const next=schedulePosition(r,t).nextBoundaryAtMs;if(next!==null&&next>t)wait=Math.min(wait,next-t);}timer=setTimer(()=>{timer=null;void runNow();},wait);timer?.unref?.();}
 async function recoverRecord(original,s,ticket){
  const retryable=['session_changed','profile_unavailable','control_unavailable','group_unavailable','campaign_unavailable','unavailable'];
  if(!autoRecover||original.phase==='disarmed'||original.pendingOperationId||original.phase.endsWith('_sending')||original.phase==='hold'&&!retryable.includes(original.reason))return original;
  if(original.sessionId===s.sessionId&&original.phase!=='hold')return original;
  // A later user registration or cancellation owns this target. Never revive
  // older held schedules, manual stops, edits or an unknown provider write.
  if([...records.values()].some(peer=>peer.armId!==original.armId&&groupKey(peer)===groupKey(original)&&peer.armedAtMs>original.armedAtMs))return original;
  const key=original.armId+':'+s.sessionId;if(clock()-(recoveryChecked.get(key)??-Infinity)<60000)return original;recoveryChecked.set(key,clock());
  const r={...original,sessionId:s.sessionId},reason=original.reason??'session_changed';
  try{
   if(journal.recovery)await journal.recovery(r,'progress',reason);
   await checkedProfile(r,ticket);
   const state=await read(r,ticket,()=>readControl(pick(r.scope,['connectionId','productId'])));
   if(!sameControl(r,state,state?.running,true))throw Error(uncertainBidStop(r,state)?'control_unavailable':validExecutionControlState(state,clock())?'control_changed':'control_unavailable');
   if(state.inFlight)throw Error('control_unavailable');
   const g=await read(r,ticket,()=>readGroup(structuredClone(r.scope)));
   if(!groupObserved(r,g)||g.automationRunning!==state.running)throw Error('group_unavailable');
   if(state.running&&(!g.groupEnabled||g.adEnabled===false||g.campaignEnabled===false))throw Error('group_changed');
   await checkedProfile(r,ticket);await checkedControl(r,ticket,state.running);
   if(!await current(r,ticket))throw Error('session_changed');
   const pos=schedulePosition(r,clock());
   const prepared=campaignOnly&&original.phase==='off_confirmed'&&original.lastBoundaryAtMs===null&&pos.nextBoundaryAtMs!==null&&g.campaignEnabled===false&&g.groupEnabled&&g.adEnabled===true;
   const next=state.running?'running':pos.inside||prepared?'off_confirmed':'stopped';
   const recovered={...r,phase:next,reason:null,updatedAtMs:clock(),pendingOperationId:null};
   if(!validAdvertisingScheduleRecord(recovered)||(await journal.save(recovered,{expectedPreviousSessionId:original.sessionId}))?.ok!==true)throw Error('journal_unavailable');
   records.set(recovered.armId,recovered);
   providerChecked.delete(r.armId);
   if(journal.recovery)await journal.recovery(recovered,'resolved',reason);
   return recovered;
  }catch(error){if(['profile_changed','control_changed','group_changed'].includes(error?.message))return phase(original,'disarmed',error.message);return hold(original,error?.message);}
 }
 async function runNow(){return enqueue(async()=>{if(!active)return snapshot();clear();busy=true;const ticket=epoch;try{const s=await getSession();if(!sessionOK(s)){hostState='waiting_auth';return snapshot();}owner={actorId:s.actorId,sessionId:s.sessionId};await load(s.actorId);hostState='ready';for(const original of [...records.values()])if(original.actorId===s.actorId){const position=schedulePosition(original,clock());if(autoRecover&&original.phase==='off_confirmed'&&!position.inside&&position.nextBoundaryAtMs===null)continue;const r=await recoverRecord(records.get(original.armId)??original,s,ticket);if(!['hold','disarmed'].includes(r.phase))await processRecord(r,ticket);}}catch{hostState='attention';}finally{try{if(journal.observe)await journal.observe([...records.values()],clock());}catch{hostState='attention';}busy=false;try{armTimer();}catch{hostState='attention';}}return snapshot();});}
 // A reviewed future reservation owns the two child switches only. Keep this
 // record inert across crashes until both children and the OFF parent are proven.
 async function prepareReservation(r,ticket){
  const beforeStart=()=>{
   const position=schedulePosition(r,clock());
   if(position.inside||position.nextBoundaryAtMs===null)throw Error('boundary_changed');
  };
  const snapshot=async()=>{
   await checkedProfile(r,ticket);
   await checkedControl(r,ticket,false);
   const group=await read(r,ticket,()=>readGroup(structuredClone(r.scope)));
   if(!groupValid(r,group)||group.campaignEnabled!==false||typeof group.adEnabled!=='boolean')throw Error('group_unavailable');
   beforeStart();
   return group;
  };
  let writing=false;
  try{
   const campaign=await read(r,ticket,()=>readCampaign(pick(r.scope,['connectionId','campaignId'])));
   if(!campaignObserved(r,campaign)||campaign.campaignEnabled||campaign.automationRunning||campaign.inFlight||campaign.writeEnabled!==true)throw Error('campaign_busy');
   for(const target of ['ad','group']){
    const field=target==='ad'?'adEnabled':'groupEnabled',group=await snapshot();
    if(target==='group'&&!group.adEnabled)throw Error('group_changed');
    if(group[field])continue;
    r=await phase(r,'on_sending',null,{pendingOperationId:randomUUID()});
    if(!await current(r,ticket))throw Error('session_changed');
    beforeStart();
    const credentials=credentialEpoch;
    writing=true;
    const value=await updateGroup({...r.scope,enabled:true,operationId:r.pendingOperationId,...(target==='ad'?{target:'ad'}:{})});
    if(credentials!==credentialEpoch||!await current(r,ticket)||!groupValid(r,value)||value.applied!==true||value[field]!==true||value.campaignEnabled!==false)throw Error('write_result_unknown');
    r=await phase(r,'hold','invalid_record',{pendingOperationId:null});
    writing=false;
   }
   const final=await snapshot();
   if(!final.groupEnabled||!final.adEnabled)throw Error('group_changed');
   if(!await current(r,ticket))throw Error('session_changed');
   beforeStart();
   return await phase(r,'off_confirmed',null);
  }catch(error){
   await hold(r,writing?'write_result_unknown':error.message==='boundary_changed'?'boundary_changed':'invalid_record');
   throw error;
  }
 }
 function armAfterVerifiedUserStart({session,input,response,profile}={}){return enqueue(async()=>{try{const s=await getSession();if(!sessionOK(session)||!sessionOK(s)||!same(session,s))return {ok:false,reason:'session_changed'};owner={actorId:s.actorId,sessionId:s.sessionId};const scope=pick(input??{},scopeKeys),state=response?.state;if(!validScope(scope)||!uuid(input.profileId)||!uuid(input.operationId)||!validProfile(profile)||profile.id!==input.profileId||profile.revision!==input.expectedProfileRevision||response?.status!=='ready'||response.actorId!==s.actorId||response.sessionId!==s.sessionId||response.connectionId!==scope.connectionId||response.productId!==scope.productId||response.profileId!==profile.id||response.profileRevision!==profile.revision||!['awaiting_observations','reserved'].includes(response.automationState)||response.advertisingChanged!==false||!validExecutionControlState(state,clock())||!(response.automationState==='awaiting_observations'&&state.running||response.automationState==='reserved'&&!state.running&&!schedulePosition({windows:profile.settings.windows,schedule:profile.schedule},clock()).inside)||state.inFlight||!same(state.settings.windows,profile.settings.windows)||state.settings.minBid!==profile.settings.minBid||state.settings.maxBid!==profile.settings.maxBid||state.settings.maxChange!==profile.settings.maxChange||state.dailyBudgetWon!==profile.settings.dailyBudget)return {ok:false,reason:'invalid_record'};
    await load(s.actorId);const prior=records.get(input.operationId);if(prior)return ['initializing','bootstrap_stopped','running','stopped','off_confirmed'].includes(prior.phase)&&prior.actorId===s.actorId&&prior.sessionId===s.sessionId&&same(prior.scope,scope)&&prior.profileId===profile.id&&prior.profileRevision===profile.revision&&prior.profileFingerprint===advertisingScheduleProfileFingerprint(profile)&&prior.ruleId===state.ruleId&&prior.ruleVersion===state.ruleVersion&&prior.controlVersion===state.controlVersion+(prior.phase==='bootstrap_stopped'?1:0)&&prior.settingsFingerprint===state.settingsFingerprint?{ok:true,armId:prior.armId}:{ok:false,reason:'invalid_record'};if(records.size>=1000)return {ok:false,reason:'invalid_record'};const key=[s.actorId,scope.connectionId,scope.groupId].join(':');for(const old of records.values())if(groupKey(old)===key&&!['hold','disarmed'].includes(old.phase))await phase(old,'disarmed','superseded');const prepare=campaignOnly&&input.reservationOnly===true&&response.automationState==='reserved';const t=clock(),r={schemaVersion:1,armId:input.operationId,actorId:s.actorId,sessionId:s.sessionId,scope,profileId:profile.id,profileRevision:profile.revision,profileFingerprint:advertisingScheduleProfileFingerprint(profile),ruleId:state.ruleId,ruleVersion:state.ruleVersion,controlVersion:state.controlVersion,settingsFingerprint:state.settingsFingerprint,windows:profile.settings.windows.map(w=>pick(w,['day','startMinute','endMinute'])),schedule:structuredClone(profile.schedule),phase:prepare?'hold':response.automationState==='reserved'?'stopped':'initializing',reason:prepare?'invalid_record':null,armedAtMs:t,updatedAtMs:t,lastBoundaryAtMs:null,pendingOperationId:null};if(records.has(r.armId))return {ok:false,reason:'invalid_record'};await persist(r);cancelled.delete(key);if(prepare)await prepareReservation(r,epoch);return {ok:true,armId:r.armId};
   }catch{return {ok:false,reason:'journal_unavailable'};}});}
 // Only the exact idle generation reviewed by the operator may be removed.
 // Serialize with timers so an already-started cycle retains its end handling.
 function cancelWaiting({session,input,guard}={}){
  return enqueue(async()=>{
   const ticket=epoch;
   let r,staged=false;
   const tx={before:null,writeIssued:false};
   const fail=reason=>({ok:false,reason});
   try{
    if(!campaignOnly||!sessionOK(session)||typeof guard!=='function'||!await guard())return fail('session_changed');
    await load(session.actorId);
    const candidates=[...records.values()].filter(item=>item.actorId===session.actorId&&scopeKeys.every(k=>item.scope[k]===input[k])&&item.profileId===input.profileId);
    if(candidates.length!==1&&candidates.some(a=>a.phase==='hold'&&a.pendingOperationId))return fail('write_result_unknown');
    r=candidates.sort((a,b)=>b.armedAtMs-a.armedAtMs)[0];
    if(!r||r.profileRevision!==input.expectedProfileRevision||r.updatedAtMs!==input.expectedUpdatedAtMs||r.sessionId!==session.sessionId)return fail('record_changed');
    if(r.phase!=='off_confirmed'||r.pendingOperationId||schedulePosition(r,clock()).inside)return fail('not_waiting');
    if([...records.values()].some(other=>other.armId!==r.armId&&groupKey(other)===groupKey(r)&&(!['disarmed','hold'].includes(other.phase)||other.pendingOperationId)))return fail('record_changed');
    const verify=async()=>{
     if(!await guard())throw Error('session_changed');
     await checkedProfile(r,ticket);await checkedControl(r,ticket,false);
     const g=await read(r,ticket,()=>readGroup(structuredClone(r.scope)));
     if(!groupValid(r,g)||g.campaignEnabled!==false||typeof g.adEnabled!=='boolean')throw Error('group_unavailable');
     if(schedulePosition(r,clock()).inside||!await guard())throw Error('boundary_changed');
     return g;
    };
    const group=await verify();
    if(group.groupEnabled||group.adEnabled){
     // Inert before the first provider write. A crash cannot resurrect this reservation.
     r=await phase(r,'hold','manual_disarmed');staged=true;
     tx.cancelGuard=guard;
     r=await switchRegisteredTarget(r,ticket,false,'group',tx);
     r=await switchRegisteredTarget(r,ticket,false,'ad',tx);
     const final=await verify();
     if(final.adEnabled||final.groupEnabled)throw Error('write_result_unknown');
    }
    if(!await current(r,ticket)||!await guard()||schedulePosition(r,clock()).inside)throw Error('boundary_changed');
    const record=await phase(r,'disarmed','manual_disarmed',{pendingOperationId:null});
    cancelled.add(groupKey(record));
    return {ok:true,record:structuredClone(record)};
   }catch(error){
    if(staged&&tx.writeIssued){
     try{await hold(records.get(r.armId)??r,'write_result_unknown');}catch{}
     return fail('write_result_unknown');
    }
    return fail(staged?'cancel_unconfirmed':'not_waiting');
   }
  });
 }
 function disarm({actorId,connectionId,productId,profileId,profileRevision,maxProfileRevision}={}){
  if(!uuid(actorId)||!uuid(connectionId)||typeof productId!=='string'||profileId!==undefined&&!uuid(profileId)||profileRevision!==undefined&&!whole(profileRevision,1)||maxProfileRevision!==undefined&&!whole(maxProfileRevision,1))return Promise.resolve({ok:false,reason:'invalid_record'});
  const matches=r=>r.actorId===actorId&&r.scope.connectionId===connectionId&&r.scope.productId===productId&&(!profileId||r.profileId===profileId)&&(profileRevision===undefined||r.profileRevision===profileRevision)&&(maxProfileRevision===undefined||r.profileRevision<=maxProfileRevision);
  for(const r of records.values())if(matches(r)&&!['hold','disarmed'].includes(r.phase))cancelled.add(groupKey(r));
  return enqueue(async()=>{try{await load(actorId);for(const r of records.values())if(matches(r)&&!['hold','disarmed'].includes(r.phase)){cancelled.add(groupKey(r));await phase(r,'disarmed','manual_disarmed');}return {ok:true};}catch{return {ok:false,reason:'journal_unavailable'};}});
 }
 function disarmCampaign({actorId,connectionId,campaignId}={}){
  if(!uuid(actorId)||!uuid(connectionId)||typeof campaignId!=='string'||!/^cmp-[A-Za-z0-9-]{1,100}$/.test(campaignId))return Promise.resolve({ok:false});
  const matches=r=>r.actorId===actorId&&r.scope.connectionId===connectionId&&r.scope.campaignId===campaignId;
  for(const r of records.values())if(matches(r))cancelled.add(groupKey(r));
  return enqueue(async()=>{try{await load(actorId);for(const r of [...records.values()])if(matches(r)){cancelled.add(groupKey(r));if(r.phase!=='disarmed'&&!(r.phase==='hold'&&r.reason==='write_result_unknown'))await phase(r,'disarmed','manual_disarmed');}return {ok:true,records:[...records.values()].filter(matches).map(r=>structuredClone(r))};}catch{return {ok:false};}});
 }
 function start(){if(active)return true;active=true;hostState='waiting';try{unsubscribe=subscribeSession(event=>{if(['refresh_started','refresh_succeeded'].includes(event?.kind)&&sameOwner(event,owner)){credentialEpoch++;refreshing=event.kind==='refresh_started'?{actorId:event.actorId,sessionId:event.sessionId}:null;}else{epoch++;credentialEpoch++;refreshing=null;}clear();if(!busy)timer=setTimer(()=>{timer=null;void runNow();},0);});if(typeof unsubscribe!=='function')throw Error('invalid_subscription');timer=setTimer(()=>{timer=null;void runNow();},0);return true;}catch{active=false;hostState='attention';return false;}}
 function stop(){active=false;epoch++;clear();try{unsubscribe?.();}catch{}unsubscribe=null;hostState='stopped';}
 // Host-only confirmation of an independently recovered OFF. No renderer IPC,
 // provider mutation, bid reconciliation or rule restart is exposed here.
 function confirmRecoveredEnd({armId}={}){return enqueue(async()=>{
  try{
   if(!active||!uuid(armId))throw Error('invalid_record');
   const s=await getSession();if(!sessionOK(s))throw Error('session_changed');await load(s.actorId);
   const original=records.get(armId),ticket=epoch;
   if(!original||original.actorId!==s.actorId||original.pendingOperationId||original.schedule.mode!=='dated'||original.schedule.endAction!=='stop_ad'||original.windows.length!==1||!((original.phase==='disarmed'&&original.reason==='control_changed')||(original.phase==='hold'&&original.reason==='control_unavailable')))throw Error('invalid_record');
   if([...records.values()].some(peer=>peer.armId!==armId&&groupKey(peer)===groupKey(original)&&peer.armedAtMs>original.armedAtMs))throw Error('invalid_record');
   const t=clock(),d=new Date(t+32400000),date=d.toISOString().slice(0,10),w=original.windows[0],midnight=Date.parse(date+'T00:00:00Z')-32400000;
   if(date!==original.schedule.endDate||date<original.schedule.startDate||w.day!==(d.getUTCDay()+6)%7||t<midnight+w.endMinute*60000)throw Error('boundary_changed');
   const r={...original,sessionId:s.sessionId};await checkedProfile(r,ticket);
   const check=async()=>{const state=await read(r,ticket,()=>readControl(pick(r.scope,['connectionId','productId'])));if(!uncertainBidStop(r,state))throw Error('control_changed');const c=await read(r,ticket,()=>readCampaign(pick(r.scope,['connectionId','campaignId']))),g=await read(r,ticket,()=>readGroup(structuredClone(r.scope)));if(!campaignObserved(r,c)||c.campaignEnabled!==false||c.automationRunning!==false||!groupObserved(r,g)||g.automationRunning!==false||g.campaignEnabled!==false||g.groupEnabled!==false||g.adEnabled!==false)throw Error('group_unavailable');};
   await check();await checkedProfile(r,ticket);await check();if(!await current(r,ticket))throw Error('session_changed');
   const recovered={...r,phase:'off_confirmed',reason:null,updatedAtMs:clock(),pendingOperationId:null};
   if(!validAdvertisingScheduleRecord(recovered)||(await journal.save(recovered,{expectedPreviousSessionId:original.sessionId,recoveredEnd:true}))?.ok!==true)throw Error('journal_unavailable');
   records.set(armId,recovered);if(journal.observe)await journal.observe([...records.values()],clock());
   return {ok:true,armId,offConfirmed:true,bidReconciled:false};
  }catch(error){return {ok:false,reason:advertisingScheduleReasons.includes(error?.message)?error.message:'unavailable'};}
 });}
 return Object.freeze({start,stop,runNow,status:snapshot,armAfterVerifiedUserStart,cancelWaiting,disarm,disarmCampaign,confirmRecoveredEnd});
}
module.exports={createAdvertisingScheduleHost,validAdvertisingScheduleRecord,advertisingScheduleProfileFingerprint,advertisingSchedulePhases,advertisingScheduleReasons,schedulePosition,validAdvertisingScheduleProfile:validProfile};
