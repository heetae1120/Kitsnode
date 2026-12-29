import {timeStartStep} from './autobid-start-timing.mjs';
import {preparationReads} from './autobid-preparation-reads.mjs';
import {isFutureAdvertisingReservation} from './autobid-profile-start-timing.mjs';
import {createHash} from 'node:crypto';
import {validAdvertisingProfileData,validAdvertisingProfileScope,profileUuid} from './autobid-advertising-profiles.mjs';
import {validExecutionControlState} from './autobid-execution-control-store.mjs';
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const pick=(x,keys)=>Object.fromEntries(keys.map(k=>[k,x[k]]));
const scopeKeys=['connectionId','campaignId','groupId','productId'];
export function validProfileExecutionInput(x){const keys=['action',...scopeKeys,'profileId','expectedProfileRevision','operationId',...(x?.action==='resume'?['expectedRuleId','expectedRuleVersion','expectedControlVersion']:x?.action==='start'&&x.reservationOnly===true?['reservationOnly']:[])];return x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k))&&['start','resume'].includes(x.action)&&validAdvertisingProfileScope(x)&&profileUuid(x.profileId)&&profileUuid(x.operationId)&&Number.isSafeInteger(x.expectedProfileRevision)&&x.expectedProfileRevision>0&&(x.action!=='resume'||profileUuid(x.expectedRuleId)&&['expectedRuleVersion','expectedControlVersion'].every(k=>Number.isSafeInteger(x[k])&&x[k]>=0));}
const stopOperation=id=>{const bytes=createHash('sha256').update('profile-start-stop:'+id).digest().subarray(0,16);bytes[6]=(bytes[6]&15)|80;bytes[8]=(bytes[8]&63)|128;const h=bytes.toString('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;};
/** Starts only automatic bid management. Advertising switches remain separate.
 * The injected saved-start path owns existing consent/preparation/approval,
 * budget, hierarchy and durable control checks. A DB start trigger consumes the
 * exact current cross-exclusion attestation immediately before running=true. */
export function createAutobidProfileStart({enabled=false,profiles,drafts,prepareTarget,resolveTarget,startSaved,control,verifyCrossProfile,rankSourceReady,refreshBudget,now=Date.now}={}){
 if(enabled!==true)return async()=>({ok:false,reason:'disabled'});
 if(![profiles?.call,drafts?.read,prepareTarget,resolveTarget,startSaved,control?.control,verifyCrossProfile,rankSourceReady,now].every(x=>typeof x==='function'))throw TypeError('invalid_dependencies');
 const pending=new Set();
 return async({actor,input,token,signal}={})=>{
  try{actor=structuredClone(actor);input=structuredClone(input);}catch{return {ok:false,reason:'invalid_input'};}
  if(!validProfileExecutionInput(input)||!profileUuid(actor?.id)||!profileUuid(actor.sessionId)||!Number.isSafeInteger(actor.expiresAtMs))return {ok:false,reason:'invalid_input'};
  const key=input.connectionId+':'+input.groupId;if(pending.has(key))return {ok:false,reason:'group_busy'};pending.add(key);
  let started=null;
  const active=()=>!signal?.aborted&&now()<actor.expiresAtMs;
  const target={actor,connectionId:input.connectionId,productId:input.productId,signal};
  const readProfile=()=>timeStartStep('profile_read',()=>profiles.call({actor,input:{action:'read',...pick(input,scopeKeys),profileId:input.profileId}}));
  const valid=p=>p?.id===input.profileId&&p.revision===input.expectedProfileRevision&&p.selected===true&&p.device==='pc'&&p.searchSurface==='shopping'&&p.representativeKeyword!==null&&validAdvertisingProfileData(pick(p,['name','settings','representativeKeyword','searchSurface','device','schedule']));
  const expected=s=>s.ruleId===input.expectedRuleId&&s.ruleVersion===input.expectedRuleVersion&&s.controlVersion===input.expectedControlVersion;
  const stop=async()=>{if(!started?.ruleId)return;try{await control.control({...target,signal:undefined,action:'stop',operationId:stopOperation(input.operationId),ruleId:started.ruleId,...(input.action==='resume'?{expectedRuleVersion:started.ruleVersion,expectedControlVersion:started.controlVersion}:{})});}catch{}};
  try{
   if(!active()||await rankSourceReady()!==true)return {ok:false,reason:'rank_source_not_ready'};
   if(!await timeStartStep('target_prepare',()=>prepareTarget({...target,token}))||!active())return {ok:false,reason:'target_unavailable'};
   const bound=await timeStartStep('target_read',()=>resolveTarget(target));if(!bound||scopeKeys.some(k=>bound[k]!==input[k]))return {ok:false,reason:'target_unavailable'};
   const [initial,draft,initialControl]=await preparationReads([readProfile,()=>timeStartStep('draft_read',()=>drafts.read(target)),()=>timeStartStep('control_read',()=>control.control({...target,action:'status'}))]),p=initial?.item;if(initial?.ok!==true||!valid(p))return {ok:false,reason:'profile_changed'};
   const reserved=input.action==='start'&&isFutureAdvertisingReservation(p,now());
   if(input.reservationOnly===true&&!reserved)return {ok:false,reason:'reservation_time_passed'};
   if(draft?.ok!==true||!Number.isSafeInteger(draft.revision)||draft.revision<1||!same(draft.settings,p.settings))return {ok:false,reason:'profile_not_applied'};
   let current=initialControl;if(!validExecutionControlState(current,now()))return {ok:false,reason:'control_unavailable'};if(current.running||current.inFlight)return {ok:false,reason:'group_busy'};
   if(input.action==='resume'){
    if(!expected(current))return {ok:false,reason:'control_changed'};
    if(typeof refreshBudget!=='function')return {ok:false,reason:'control_unavailable'};
    await refreshBudget({...target,token});
    current=await control.control({...target,action:'status'});
    if(!active()||!validExecutionControlState(current,now()))return {ok:false,reason:'control_unavailable'};
    if(!expected(current)||current.running||current.inFlight)return {ok:false,reason:'control_changed'};
    if(!current.startAllowed||current.dailyBudgetWon!==p.settings.dailyBudget||!same(current.settings,{...pick(p.settings,['minBid','maxBid','maxChange','windows']),singleWriterAgreement:true}))return {ok:false,reason:'resume_not_ready'};
   }
   const cross=await timeStartStep('cross_verify',()=>verifyCrossProfile({actor,...pick(input,scopeKeys),profileId:p.id,profileRevision:p.revision}));if(cross?.ok!==true||!active())return {ok:false,reason:'cross_exclusion_not_ready'};
   if(input.reservationOnly===true&&!isFutureAdvertisingReservation(p,now()))return {ok:false,reason:'reservation_time_passed'};
   const state=input.action==='resume'?await control.control({...target,action:'start',operationId:input.operationId,review:pick(current,['ruleId','ruleVersion','controlVersion','settingsFingerprint','date','spendWon','observedAtMs'])}):await timeStartStep('saved_settings',()=>startSaved({...target,token,operationId:input.operationId,expectedRevision:draft.revision,settings:p.settings,registerOnly:reserved,profileContext:{...pick(input,scopeKeys),profileId:p.id,profileRevision:p.revision}}));
   if(!validExecutionControlState(state,now())||state.running!==!reserved||state.inFlight)return {ok:false,reason:'start_unconfirmed'};if(!reserved)started=state;
   if(input.action==='resume'&&(state.ruleId!==input.expectedRuleId||state.ruleVersion!==input.expectedRuleVersion||state.controlVersion!==input.expectedControlVersion+1)){await stop();return {ok:false,reason:'start_unconfirmed'};}
   const [final,latestDraft,status,latestTarget]=await preparationReads([readProfile,()=>timeStartStep('draft_read',()=>drafts.read(target)),()=>timeStartStep('control_read',()=>control.control({...target,action:'status'})),()=>timeStartStep('target_read',()=>resolveTarget(target))]);
   if(!active()||await rankSourceReady()!==true||final?.ok!==true||!valid(final.item)||!same(final.item,p)||latestDraft?.revision!==draft.revision||!same(latestDraft.settings,p.settings)||!validExecutionControlState(status,now())||status.running!==!reserved||status.inFlight||reserved&&!isFutureAdvertisingReservation(p,now())||status.ruleId!==state.ruleId||status.ruleVersion!==state.ruleVersion||status.controlVersion!==state.controlVersion||status.settingsFingerprint!==state.settingsFingerprint||!latestTarget||scopeKeys.some(k=>latestTarget[k]!==input[k])){await stop();return {ok:false,reason:'start_unconfirmed'};}
   return {ok:true,profileId:p.id,profileRevision:p.revision,state:status,automationState:reserved?'reserved':'awaiting_observations',advertisingChanged:false};
  }catch{await stop();return {ok:false,reason:'start_unconfirmed'};}finally{pending.delete(key);}
 };
}
