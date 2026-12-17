import {timeStartStep} from './autobid-start-timing.mjs';
import {preparationReads} from './autobid-preparation-reads.mjs';
import {createHash} from 'node:crypto';
import {validProductDraft} from './autobid-product-draft-http.mjs';
import {validRulePreparationState} from './autobid-rule-preparation-store.mjs';
import {validExecutionControlState} from './autobid-execution-control-store.mjs';
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const operation=(id,stage)=>{const b=createHash('sha256').update(id+':'+stage).digest().subarray(0,16);b[6]=(b[6]&15)|80;b[8]=(b[8]&63)|128;const h=b.toString('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;};
/** A user Start action applies the exact saved settings under the existing
 * advertiser standing authorization. No separate evidence or approval input.
 * Every mutation still uses the session, connection and rule-version fences. */
export function createAutobidSavedSettingsStart({drafts,authorize,preparation,readObservation,control,prepareTarget,refreshBudget,ensureIndividual=async()=>({ok:true}),beforeStart=async()=>true,now=Date.now}={}){
 if(![drafts?.read,authorize,preparation?.call,readObservation,control?.control,prepareTarget,refreshBudget,ensureIndividual,beforeStart,now].every(x=>typeof x==='function'))throw TypeError('invalid_dependencies');
 const pending=new Set();
 return async args=>{
  const {actor,connectionId,productId,operationId,expectedRevision,settings,signal,token}=args,key=`${actor?.id}:${connectionId}:${productId}`;
  if(pending.has(key)||!validProductDraft(settings)||!(settings.dailyBudget>0))return null;
  pending.add(key);
  try{
   const active=()=>!signal?.aborted&&now()<actor.expiresAtMs;
   const target={actor,connectionId,productId,signal};
   const prepare=input=>timeStartStep('rule_'+input.action,()=>preparation.call(input));
   const authorizationRead=input=>timeStartStep('authorization',()=>authorize(input));
   if(!active())return null;
   const authorization=await authorizationRead(target);if(!authorization||!active())return null;
   if(!await timeStartStep('target_prepare',()=>prepareTarget({...target,token}))||!active())return null;
   const [draft,initialContext]=await preparationReads([()=>drafts.read(target),()=>prepare({...target,action:'context'})]);if(draft?.ok!==true||draft.revision!==expectedRevision||!same(draft.settings,settings)||!active())return null;
   let context=initialContext;
   if(context?.draftRevision!==expectedRevision||context.draftGeneration!==draft.generation||!active())return null;
   const setup=await ensureIndividual({...target,context,settings});if(!setup?.ok)return {error:setup?.error??'individual_bid_setup_unavailable'};if(!active())return null;
   let observation=await timeStartStep('provider_observation',()=>readObservation({context,signal}));if(!observation||!active())return null;
   let state=await prepare({...target,action:'prepare',observation});
   const expected={minBid:settings.minBid,maxBid:settings.maxBid,maxChange:settings.maxChange,dailyBudgetWon:settings.dailyBudget,windows:settings.windows,singleWriterAgreement:true};
   const matches=s=>validRulePreparationState(s,now())&&s.draftRevision===expectedRevision&&s.draftGeneration===draft.generation&&same(s.settings,expected)&&active();
   if(!matches(state)||state.stage!=='prepared')return null;
   const preparationId=state.preparationId,settingsFingerprint=state.settingsFingerprint;
   context=await prepare({...target,action:'context',input:{preparationId}});observation=await timeStartStep('provider_observation',()=>readObservation({context,signal}));if(!observation||!active())return null;
   state=await prepare({...target,action:'save',observation,input:{preparationId,settingsFingerprint,singleWriterAgreement:true,operationId:operation(operationId,'save')}});
   if(!matches(state)||state.stage!=='saved')return null;
   const [current,approvalContext]=await preparationReads([()=>authorizationRead(target),()=>prepare({...target,action:'context',input:{preparationId}})]);if(!same(current,authorization)||!active())return null;
   context=approvalContext;observation=await timeStartStep('provider_observation',()=>readObservation({context,signal}));if(!observation||!active())return null;
   state=await prepare({...target,action:'approve',observation,input:{preparationId,settingsFingerprint,operationId:operation(operationId,'apply'),ruleId:state.ruleId,ruleVersion:state.ruleVersion,controlVersion:state.controlVersion,evidenceRef:authorization.reference,termsVersion:authorization.termsVersion,expiresAtMs:Math.min(authorization.expiresAtMs,state.approvalExpiresAtMaxMs),confirmed:true}});
   if(!matches(state)||state.stage!=='approved')return null;
   if(args.registerOnly!==true){await timeStartStep('budget_refresh',()=>refreshBudget({...target,token}));if(!active())return null;}
   const status=await control.control({...target,action:'status'});
   if(!validExecutionControlState(status,now())||!active()||status.ruleId!==state.ruleId||status.ruleVersion!==state.ruleVersion||status.settingsFingerprint!==state.settingsFingerprint)return null;
   if(args.registerOnly!==true&&!status.startAllowed)return status;
   if(args.registerOnly===true&&(status.running||status.inFlight||!['none','budget_unavailable','budget_reached'].includes(status.blockReason)))return null;
   if(await beforeStart({...args,state,status})!==true||!active())return null;
   const latest=await drafts.read(target);if(latest?.revision!==expectedRevision||!same(latest.settings,settings)||!active())return null;
   if(args.registerOnly===true)return status;
   const review=Object.fromEntries(['ruleId','ruleVersion','controlVersion','settingsFingerprint','date','spendWon','observedAtMs'].map(k=>[k,status[k]]));
   return await control.control({...target,action:'start',operationId,review});
  }catch{return null;}finally{pending.delete(key);}
 };
}
