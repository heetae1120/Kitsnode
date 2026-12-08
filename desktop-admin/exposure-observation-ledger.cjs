'use strict';
const {createHash}=require('node:crypto');
const {validExecutionControlState}=require('./execution-control-bridge.cjs');
const {sanitizeShoppingRankSnapshot}=require('./shopping-rank-collector.cjs');
const LABEL='자동입찰 ON 확인 후 첫 광고 노출 관측';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const whole=(x,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const scopeKeys=['connectionId','campaignId','groupId','productId'];
const scopeOK=s=>exact(s,scopeKeys)&&uuid(s.connectionId)&&id(s.campaignId,'cmp')&&id(s.groupId,'grp')&&id(s.productId,'nad');
const scopeFrom=x=>Object.fromEntries(scopeKeys.map(k=>[k,x[k]]));
const sessionOK=(s,time)=>uuid(s?.actorId)&&uuid(s.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token)&&whole(s.expiresAtMs,time+1,8640000000000000);
const stamp=s=>[s.actorId,s.sessionId,s.expiresAtMs,createHash('sha256').update(s.token).digest('hex')].join(':');
const key=(actor,s)=>[actor,s.connectionId,s.campaignId,s.groupId].join(':');
const result=(ok,reason,extra={})=>Object.freeze({ok,...(reason?{reason}:{}),...extra});
const recordKeys=['schemaVersion','label','measurement','episodeId','actorId',...scopeKeys,'profileId','profileRevision','ruleId','ruleVersion','controlVersion','automationOnConfirmedAtMs','startTimeBasis','groupOnConfirmedAtMs','groupServingEligibleAtConfirmation','actualAdvertisingActivatedAtMs','actualFirstImpressionAtMs','firstObservedAtMs','elapsedMs','elapsedFromGroupOnConfirmationMs','keyword','rank','device','surface','sourceContract','observationState','episodeState','endedAtMs'];
const scheduleKeys=['scheduledWindowStartsAtMs','elapsedFromScheduledWindowMs'];
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const settingsJson=x=>JSON.stringify(canonical(x));
function scheduledWindowStart(windows,observedAtMs){
 try{const d=new Date(observedAtMs+32400000),day=(d.getUTCDay()+6)%7,minute=d.getUTCHours()*60+d.getUTCMinutes(),midnight=Date.parse(d.toISOString().slice(0,10)+'T00:00:00Z')-32400000,w=windows.find(w=>w.day===day&&w.startMinute<=minute&&minute<w.endMinute);if(!w)return null;const start=midnight+w.startMinute*60000;return whole(start,0,observedAtMs)?start:null;}catch{return null;}
}
function validExposureObservationRecord(r){
 if(!(exact(r,recordKeys)||exact(r,[...recordKeys,...scheduleKeys]))||r.schemaVersion!==1||r.label!==LABEL||r.measurement!=='first_observed_ad_after_verified_automation_on_confirmation'||!uuid(r.episodeId)||!uuid(r.actorId)||!scopeOK(scopeFrom(r))||!uuid(r.profileId)||!whole(r.profileRevision,1)||!uuid(r.ruleId)||!whole(r.ruleVersion)||!whole(r.controlVersion)||!whole(r.automationOnConfirmedAtMs,0,8640000000000000)||r.startTimeBasis!=='host_received_verified_on_response'||r.actualAdvertisingActivatedAtMs!==null||r.actualFirstImpressionAtMs!==null||r.device!=='PC'||r.surface!=='SHOPPING_SEARCH'||r.sourceContract!=='naver_shopping_dom_shp_v1'||!['awaiting_observation','observed'].includes(r.observationState)||!['active','superseded','stopped','session_invalidated','untracked_restart','group_off_confirmed','disposed'].includes(r.episodeState))return false;
 if(Object.hasOwn(r,scheduleKeys[0])&&(r.observationState!=='observed'||!whole(r.scheduledWindowStartsAtMs,0,r.firstObservedAtMs)||r.elapsedFromScheduledWindowMs!==r.firstObservedAtMs-r.scheduledWindowStartsAtMs))return false;
 if(!(r.groupOnConfirmedAtMs===null||whole(r.groupOnConfirmedAtMs,0,r.automationOnConfirmedAtMs))||![true,false,null].includes(r.groupServingEligibleAtConfirmation)||r.groupOnConfirmedAtMs===null&&r.groupServingEligibleAtConfirmation!==null)return false;
 if(r.episodeState==='active'?r.endedAtMs!==null:!(r.endedAtMs===null||whole(r.endedAtMs,r.automationOnConfirmedAtMs,8640000000000000)))return false;
 if(r.observationState==='awaiting_observation')return r.firstObservedAtMs===null&&r.elapsedMs===null&&r.elapsedFromGroupOnConfirmationMs===null&&r.keyword===null&&r.rank===null;
 return whole(r.firstObservedAtMs,r.automationOnConfirmedAtMs,8640000000000000)&&r.elapsedMs===r.firstObservedAtMs-r.automationOnConfirmedAtMs&&(r.endedAtMs===null||r.firstObservedAtMs<=r.endedAtMs)&&typeof r.keyword==='string'&&r.keyword===r.keyword.trim().normalize('NFC')&&r.keyword.length>0&&r.keyword.length<=100&&!/[\u0000-\u001f\u007f]/.test(r.keyword)&&whole(r.rank,1,100)&&(r.groupOnConfirmedAtMs!==null&&r.groupServingEligibleAtConfirmation===true?r.elapsedFromGroupOnConfirmationMs===r.firstObservedAtMs-r.groupOnConfirmedAtMs:r.elapsedFromGroupOnConfirmationMs===null);
}

/** LOCAL, main-process-only telemetry. Records start *confirmation* time, never
 * actual worker start, provider activation or an actual first impression. Safe
 * company snapshots are intended for the supervisor's existing atomic export.
 * No keys, raw sessions, signatures, nonce, ads arrays or page content are kept. */
function createExposureObservationLedger({enabled=false,ownsSnapshot,subscribeSession,getSession,now=Date.now,maxRecords=2000,maxAgeMs=120000}={}){
 const off=Object.freeze({start:()=>result(false,'disabled'),observe:()=>result(false,'disabled'),stop:()=>result(false,'disabled'),recordAdvertising:()=>result(false,'disabled'),restoreHistory:()=>result(false,'disabled'),snapshotForCompany:()=>[],status:()=>({enabled:false,recordCount:0,activeCount:0}),dispose(){}});if(enabled!==true)return off;
 if(typeof ownsSnapshot!=='function'||typeof subscribeSession!=='function'||typeof now!=='function'||getSession!==undefined&&typeof getSession!=='function'||!whole(maxRecords,1,100000)||!whole(maxAgeMs,1,120000))throw TypeError('invalid_configuration');
 const records=new Map(),active=new Map(),advertising=new Map();let disposed=false,lastClock=-1,refreshIdentity=null;
 const clock=()=>{const t=now();if(!whole(t,0,8640000000000000)||t<lastClock)throw Error('clock_unavailable');lastClock=t;return t;};
 const validSession=(s,t)=>{if(!sessionOK(s,t))return false;if(getSession){const current=getSession();if(!sessionOK(current,t)||stamp(current)!==stamp(s))return false;}return true;};
 function finish(k,why,time){const episodeKey=active.get(k),entry=records.get(episodeKey);if(!entry)return;records.set(episodeKey,{...entry,record:Object.freeze({...entry.record,episodeState:why,endedAtMs:time})});active.delete(k);}
 function invalidate(why='session_invalidated'){refreshIdentity=null;let t=null;try{t=clock();}catch{}for(const k of [...active.keys()])finish(k,why,t);advertising.clear();}
 const unsubscribe=subscribeSession(event=>{
  try{
   if(getSession&&exact(event,['kind','actorId','sessionId'])&&uuid(event.actorId)&&uuid(event.sessionId)){
    const prefix=event.actorId+':'+event.sessionId+':';
    if(event.kind==='refresh_started'&&!refreshIdentity&&[...active.values()].every(k=>records.get(k)?.sessionStamp?.startsWith(prefix))&&[...advertising.values()].every(x=>x.sessionStamp?.startsWith(prefix))){refreshIdentity=prefix;return;}
    if(event.kind==='refresh_succeeded'&&refreshIdentity===prefix){const s=getSession(),t=clock();if(sessionOK(s,t)&&s.actorId===event.actorId&&s.sessionId===event.sessionId){const next=stamp(s);for(const k of active.values()){const entry=records.get(k);if(!entry?.sessionStamp?.startsWith(prefix))throw Error('session_changed');entry.sessionStamp=next;}for(const ad of advertising.values()){if(!ad.sessionStamp?.startsWith(prefix))throw Error('session_changed');ad.sessionStamp=next;}refreshIdentity=null;return;}}
   }
  }catch{}
  invalidate();
 });if(typeof unsubscribe!=='function')throw TypeError('invalid_subscription');
 function start({session,input,response}={}){
  try{
   const t=clock();if(disposed||!validSession(session,t))return result(false,'session_unavailable');
   const inputKeys=[...scopeKeys,'profileId','expectedProfileRevision','operationId'];if(!exact(input,inputKeys)||!scopeOK(scopeFrom(input))||!uuid(input.profileId)||!whole(input.expectedProfileRevision,1)||!uuid(input.operationId))return result(false,'invalid_start');
   if(!object(response)||response.status!=='ready'||response.actorId!==session.actorId||response.sessionId!==session.sessionId||response.connectionId!==input.connectionId||response.productId!==input.productId||response.profileId!==input.profileId||response.profileRevision!==input.expectedProfileRevision||response.automationState!=='awaiting_observations'||response.advertisingChanged!==false||!validExecutionControlState(response.state,t)||response.state.running!==true)return result(false,'unverified_start');
   const scope=scopeFrom(input),groupKey=key(session.actorId,scope),episodeKey=session.actorId+':'+input.operationId,s=response.state,prior=records.get(episodeKey);
   if(prior){const p=prior.record;if(!scopeKeys.every(k=>p[k]===scope[k])||p.profileId!==input.profileId||p.profileRevision!==input.expectedProfileRevision||p.ruleId!==s.ruleId||p.ruleVersion!==s.ruleVersion||p.controlVersion!==s.controlVersion||prior.sessionStamp!==stamp(session))return result(false,'operation_conflict');return result(true,null,{episodeId:p.episodeId,automationOnConfirmedAtMs:p.automationOnConfirmedAtMs,replayed:true});}
   if(records.size>=maxRecords){finish(groupKey,'untracked_restart',t);return result(false,'ledger_full');}
   finish(groupKey,'superseded',t);
   const ad=advertising.get(groupKey),adMatches=ad&&ad.sessionStamp===stamp(session)&&scopeKeys.every(k=>ad.scope[k]===scope[k])&&ad.confirmedAtMs<=t;
   const record=Object.freeze({schemaVersion:1,label:LABEL,measurement:'first_observed_ad_after_verified_automation_on_confirmation',episodeId:input.operationId,actorId:session.actorId,...scope,profileId:input.profileId,profileRevision:input.expectedProfileRevision,ruleId:s.ruleId,ruleVersion:s.ruleVersion,controlVersion:s.controlVersion,automationOnConfirmedAtMs:t,startTimeBasis:'host_received_verified_on_response',groupOnConfirmedAtMs:adMatches?ad.confirmedAtMs:null,groupServingEligibleAtConfirmation:adMatches?ad.servingEligible:null,actualAdvertisingActivatedAtMs:null,actualFirstImpressionAtMs:null,firstObservedAtMs:null,elapsedMs:null,elapsedFromGroupOnConfirmationMs:null,keyword:null,rank:null,device:'PC',surface:'SHOPPING_SEARCH',sourceContract:'naver_shopping_dom_shp_v1',observationState:'awaiting_observation',episodeState:'active',endedAtMs:null});
   records.set(episodeKey,{record,sessionStamp:stamp(session),startSettingsFingerprint:s.settingsFingerprint,startSettingsJson:settingsJson(s.settings)});active.set(groupKey,episodeKey);return result(true,null,{episodeId:record.episodeId,automationOnConfirmedAtMs:t,replayed:false});
  }catch{return result(false,'invalid_start');}
 }
 function observe({session,scope,profile,capture,published,execution}={}){
  try{
   const t=clock();if(disposed||!validSession(session,t)||!scopeOK(scope))return result(false,'session_unavailable');
   if(published!==true||ownsSnapshot(capture)!==true)return result(false,'untrusted_observation');
   const episodeKey=active.get(key(session.actorId,scope)),entry=records.get(episodeKey);if(!entry||entry.sessionStamp!==stamp(session))return result(false,'no_active_episode');const r=entry.record;
   if(!scopeKeys.every(k=>r[k]===scope[k])||!object(profile)||profile.id!==r.profileId||profile.revision!==r.profileRevision||profile.selected!==true||profile.device!=='pc'||profile.searchSurface!=='shopping'||typeof profile.representativeKeyword!=='string')return result(false,'profile_mismatch');
   if(!validExecutionControlState(execution,t)||execution.running!==true||execution.ruleId!==r.ruleId||execution.ruleVersion!==r.ruleVersion||execution.controlVersion!==r.controlVersion)return result(false,'execution_mismatch');
   const snapshot=sanitizeShoppingRankSnapshot(capture,profile.representativeKeyword,capture.observedAtMs);
   if(!snapshot||snapshot.observedAtMs<r.automationOnConfirmedAtMs||snapshot.observedAtMs>t||t-snapshot.observedAtMs>maxAgeMs)return result(false,'observation_not_fresh');
   const ad=snapshot.ads.find(a=>a.adId===scope.productId);if(!ad)return result(false,'target_not_observed');
   if(r.firstObservedAtMs!==null)return result(true,'already_observed',{recorded:false,episodeId:r.episodeId});
   // This is a derived configured window boundary, never an observed ad-start
   // timestamp. Only enrich a new first observation with the exact settings
   // verified for this episode; historical records are never backfilled.
   const windowStart=entry.startSettingsFingerprint===execution.settingsFingerprint&&entry.startSettingsJson===settingsJson(execution.settings)?scheduledWindowStart(execution.settings.windows,snapshot.observedAtMs):null;
   const record=Object.freeze({...r,firstObservedAtMs:snapshot.observedAtMs,elapsedMs:snapshot.observedAtMs-r.automationOnConfirmedAtMs,elapsedFromGroupOnConfirmationMs:r.groupOnConfirmedAtMs!==null&&r.groupServingEligibleAtConfirmation===true?snapshot.observedAtMs-r.groupOnConfirmedAtMs:null,keyword:snapshot.keyword,rank:ad.rank,observationState:'observed',...(windowStart===null?{}:{scheduledWindowStartsAtMs:windowStart,elapsedFromScheduledWindowMs:snapshot.observedAtMs-windowStart})});records.set(episodeKey,{...entry,record});return result(true,null,{recorded:true,episodeId:r.episodeId});
  }catch{return result(false,'untrusted_observation');}
 }
 function stop({session,scope,execution}={}){
  try{const t=clock();if(disposed||!validSession(session,t)||!scopeOK(scope))return result(false,'session_unavailable');const k=key(session.actorId,scope),entry=records.get(active.get(k));if(!entry||entry.sessionStamp!==stamp(session)||!scopeKeys.every(k=>entry.record[k]===scope[k]))return result(false,'no_active_episode');const r=entry.record;if(!validExecutionControlState(execution,t)||execution.running!==false||execution.ruleId!==r.ruleId||execution.ruleVersion!==r.ruleVersion||execution.controlVersion<r.controlVersion)return result(false,'execution_mismatch');finish(k,'stopped',t);return result(true,null,{episodeId:r.episodeId});}catch{return result(false,'unverified_stop');}
 }
 function recordAdvertising({session,scope,response}={}){
  try{const t=clock();if(disposed||!validSession(session,t)||!scopeOK(scope)||!object(response)||response.status!=='ready'||response.actorId!==session.actorId||response.sessionId!==session.sessionId||!scopeKeys.every(k=>response[k]===scope[k])||response.applied!==true||typeof response.groupEnabled!=='boolean'||![true,false,null].includes(response.servingEligible))return result(false,'unverified_advertising');const k=key(session.actorId,scope);if(response.groupEnabled){advertising.set(k,{sessionStamp:stamp(session),scope:{...scope},confirmedAtMs:t,servingEligible:response.servingEligible});}else{advertising.delete(k);finish(k,'group_off_confirmed',t);}return result(true,null,{groupOnConfirmedAtMs:response.groupEnabled?t:null});}catch{return result(false,'unverified_advertising');}
 }
 function restoreHistory(input){
  try{
   const t=clock();if(disposed||!exact(input,['session','connectionId','records'])||!validSession(input.session,t)||!uuid(input.connectionId))return result(false,'session_unavailable');
   if(!Array.isArray(input.records)||input.records.length>maxRecords)return result(false,'invalid_history');
   const incoming=structuredClone(input.records),seen=new Set();
   for(const row of incoming){if(!validExposureObservationRecord(row)||row.actorId!==input.session.actorId||row.connectionId!==input.connectionId||row.automationOnConfirmedAtMs>t||row.firstObservedAtMs!==null&&row.firstObservedAtMs>t||row.endedAtMs!==null&&row.endedAtMs>t||seen.has(row.episodeId))return result(false,'invalid_history');seen.add(row.episodeId);}
   const additions=incoming.filter(row=>!records.has(row.actorId+':'+row.episodeId));if(records.size+additions.length>maxRecords)return result(false,'ledger_full');
   // Restored data is a read-only historical snapshot. It cannot restore an
   // active episode, ad interval, token fingerprint or operation replay proof.
   for(const row of additions){const historical=row.episodeState==='active'?{...row,episodeState:'session_invalidated',endedAtMs:null}:row;records.set(row.actorId+':'+row.episodeId,{record:Object.freeze(historical),sessionStamp:null,restored:true});}
   return result(true,null,{restoredCount:additions.length,skippedCount:incoming.length-additions.length});
  }catch{return result(false,'invalid_history');}
 }
 const snapshotForCompany=({actorId,connectionId}={})=>{if(!uuid(actorId)||!uuid(connectionId))return [];return [...records.values()].map(x=>x.record).filter(r=>r.actorId===actorId&&r.connectionId===connectionId).sort((a,b)=>a.automationOnConfirmedAtMs-b.automationOnConfirmedAtMs||a.episodeId.localeCompare(b.episodeId)).map(r=>({...r}));};
 return Object.freeze({start,observe,stop,recordAdvertising,restoreHistory,snapshotForCompany,status:()=>Object.freeze({enabled:!disposed,recordCount:records.size,activeCount:active.size,maxRecords}),dispose(){if(disposed)return;disposed=true;invalidate('disposed');try{unsubscribe();}catch{}}});
}
module.exports={createExposureObservationLedger,validExposureObservationRecord};
