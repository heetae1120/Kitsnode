import {isFutureAdvertisingReservation} from './autobid-profile-start-timing.mjs';
import {validAdvertisingProfileData,validAdvertisingProfileScope,profileUuid} from './autobid-advertising-profiles.mjs';
import {validExecutionControlState} from './autobid-execution-control-store.mjs';
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const scopeKeys=['connectionId','campaignId','groupId','productId'];
const pick=(x,keys)=>Object.fromEntries(keys.map(k=>[k,x[k]]));
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const fail=reason=>({ok:false,reason});
/** Advisory read-only check, never a start approval. No writer, preparation,
 * refresh or provider-change dependency is accepted or invoked. Callers must
 * still perform their existing authority/version checks immediately at start. */
export function createAutobidProfilePreflight({enabled=false,profiles,drafts,resolveTarget,authorize,readContext,readObservation,readBudget,readControl,rankSourceReady,now=Date.now,maxObservationAgeMs=60000}={}){
 if(!enabled)return async()=>fail('disabled');
 if(![profiles?.call,drafts?.read,resolveTarget,authorize,readContext,readObservation,readBudget,readControl,rankSourceReady,now].every(f=>typeof f==='function')||!integer(maxObservationAgeMs)||maxObservationAgeMs<1)throw TypeError('invalid_dependencies');
 return async({actor,input,signal}={})=>{
  try{actor=structuredClone(actor);input=structuredClone(input);}catch{return fail('invalid_input');}
  if(!profileUuid(actor?.id)||!profileUuid(actor.sessionId)||!integer(actor.expiresAtMs)||!input||Object.keys(input).length!==6||![...scopeKeys,'profileId','expectedProfileRevision'].every(k=>Object.hasOwn(input,k))||!validAdvertisingProfileScope(input)||!profileUuid(input.profileId)||!Number.isSafeInteger(input.expectedProfileRevision)||input.expectedProfileRevision<1||signal!==undefined&&!(signal instanceof AbortSignal))return fail('invalid_input');
  let last=-1;
  const clock=()=>{const t=now();if(!integer(t)||t<last)throw Error('clock_unavailable');last=t;return t;};
  const active=()=>{if(signal?.aborted)throw Error('cancelled');const t=clock();if(t>=actor.expiresAtMs)throw Error('authority_changed');return t;};
  const target={actor,connectionId:input.connectionId,productId:input.productId,signal};
  const readProfile=()=>profiles.call({actor,input:{action:'read',...pick(input,scopeKeys),profileId:input.profileId}});
  const fresh=t=>integer(t)&&t<=active()&&active()-t<=maxObservationAgeMs;
  const profileValid=p=>p?.id===input.profileId&&p.revision===input.expectedProfileRevision&&p.selected===true&&p.device==='pc'&&p.searchSurface==='shopping'&&typeof p.representativeKeyword==='string'&&p.representativeKeyword.trim().length>0&&validAdvertisingProfileData(pick(p,['name','settings','representativeKeyword','searchSurface','device','schedule']));
  const budgetValid=(b,p)=>b?.ok===true&&b.date===new Date(active()+32400000).toISOString().slice(0,10)&&integer(b.spendWon)&&fresh(b.observedAtMs)&&['under_budget','not_configured'].includes(b.status)&&b.spendWon<p.settings.dailyBudget;
  try{
   active();if(await rankSourceReady()!==true)return fail('rank_source_not_ready');active();
   const authority=await authorize(target);active();if(!authority||!integer(authority.expiresAtMs)||authority.expiresAtMs<=active())return fail('permission_required');
   const binding=await resolveTarget(target);active();if(!binding||scopeKeys.some(k=>binding[k]!==input[k]))return fail('target_unavailable');
   // Independent reads start only after authority and exact target validation.
   const [first,draft,state,context]=await Promise.all([readProfile(),drafts.read(target),readControl(target),readContext(target)]);active();
   const p=first?.item;if(first?.ok!==true||!profileValid(p))return fail('profile_changed');
   if(draft?.ok!==true||!Number.isSafeInteger(draft.revision)||draft.revision<1||!same(draft.settings,p.settings))return fail('profile_not_applied');
   if(!validExecutionControlState(state,clock()))return fail('control_unavailable');if(state.running||state.inFlight)return fail('group_busy');
   if(!['none','not_configured','approval_required','agreement_required','budget_unavailable','budget_reached'].includes(state.blockReason))return fail(state.blockReason);
   if(!context||context.draftRevision!==draft.revision||context.draftGeneration!==draft.generation||!context.binding)return fail('target_unavailable');
   const reserved=isFutureAdvertisingReservation(p,active());
   const [observation,budget]=await Promise.all([readObservation({context,signal}),reserved?null:readBudget({...target,binding})]);active();
   if(!observation||!(observation.source==='naver_searchad'||observation.source==='naver_searchad_inspection'&&observation.inspectionOnly===true)||!same(observation.binding,context.binding)||!fresh(observation.observedAtMs)||!integer(observation.bid)||observation.bid<50||observation.bid>100000||observation.bid%10!==0||typeof observation.useGroupBid!=='boolean')return fail('target_unavailable');
   // Group-bid conversion is a write and remains a later explicit start step.
   if(!reserved&&!budgetValid(budget,p))return fail(budget?.status==='reached'||integer(budget?.spendWon)&&budget.spendWon>=p.settings.dailyBudget?'budget_reached':'budget_unavailable');
   const [finalProfile,finalDraft,finalState]=await Promise.all([readProfile(),drafts.read(target),readControl(target)]);active();
   const [finalAuthority,finalBinding]=await Promise.all([authorize(target),resolveTarget(target)]);active();
   if(finalProfile?.ok!==true||!profileValid(finalProfile.item)||!same(finalProfile.item,p)||!same(finalDraft,draft))return fail('profile_changed');
   if(!same(finalAuthority,authority)||finalAuthority.expiresAtMs<=active()||!same(finalBinding,binding)||await rankSourceReady()!==true)return fail('authority_changed');
   if(!validExecutionControlState(finalState,clock())||!same(finalState,state))return fail('control_changed');
   if(!fresh(observation.observedAtMs))return fail('target_unavailable');if(!reserved&&!budgetValid(budget,p))return fail('budget_unavailable');
   if(reserved&&!isFutureAdvertisingReservation(p,active()))return fail('budget_unavailable');
   return {ok:true,mode:'read_only',profileId:p.id,profileRevision:p.revision,checkedAtMs:active(),individualBidSetupRequired:observation.useGroupBid};
  }catch(error){return fail(['cancelled','authority_changed','clock_unavailable'].includes(error?.message)?error.message:'preflight_unavailable');}
 };
}
