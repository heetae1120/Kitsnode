const DAY=86400000,KST=32400000;
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000-KST;
const day=x=>new Date(x+KST).toISOString().slice(0,10);
const failed=reason=>({ok:false,reason});
/** Server-only reported-cost monitor. Cached cost can stop, never restart, a
 * rule. A missing amount is not zero and the provider's coverage stays unknown. */
export function createAutobidDailyBudgetMonitor({enabled=false,store,readerForTarget,now=Date.now,intervalMs=600000}={}){
 if(enabled!==true)return Object.freeze({check:async()=>failed('disabled')});
 if(![store?.enforceCached,store?.recordObservation,readerForTarget,now].every(f=>typeof f==='function')||!Number.isSafeInteger(intervalMs)||intervalMs<60000||intervalMs>DAY)throw TypeError('invalid_dependencies');
 return Object.freeze({async check({actor,target,signal,refresh}={}){
  let start;try{start=now();}catch{return failed('invalid_clock');}
  if(!stamp(start)||typeof refresh!=='function'||signal?.aborted)return failed(signal?.aborted?'cancelled':'invalid_input');
  let trustedActor,binding;try{trustedActor=Object.freeze({...actor});binding=Object.freeze(structuredClone(target));}catch{return failed('invalid_input');}
  const active=()=>{const time=now();return !signal?.aborted&&stamp(time)&&time>=start&&day(time)===day(start)&&Number.isSafeInteger(trustedActor.expiresAtMs)&&trustedActor.expiresAtMs>time;};
  const stateOK=value=>value?.ok===true&&value.date===day(start)&&['under_budget','reached','unavailable','not_configured'].includes(value.status)
   &&Number.isInteger(value.configuredRules)&&value.configuredRules>=0&&Number.isInteger(value.stoppedRules)&&value.stoppedRules>=0
   &&(value.spendWon===null||Number.isSafeInteger(value.spendWon)&&value.spendWon>=0)
   &&(value.observedAtMs===null||stamp(value.observedAtMs)&&value.observedAtMs<=now()&&day(value.observedAtMs)===day(start));
  let worked=false;
  const cached=async()=>{if(!active())return null;const value=await store.enforceCached({actor:trustedActor,binding,signal});return active()&&stateOK(value)?value:null;};
  try{
   const previous=await cached();if(!previous)return failed('access_denied');
   if(previous.status==='not_configured'||previous.budgetWon===0||previous.observedAtMs!==null&&now()-previous.observedAtMs<intervalMs)return {ok:true,worked:false,refreshed:false,state:previous};
   worked=true;
   const proof=await refresh();if(!active())return failed('cancelled');
   if(proof?.reason==='access_denied')return {...failed('access_denied'),worked};
   if(proof!==true){const state=await cached();return proof?.reason==='rate_limited'?{...failed('rate_limited'),worked,state}:state?{ok:true,worked,refreshed:false,fallback:true,state}:{...failed('access_denied'),worked};}
   const reader=await readerForTarget(binding,{actor:trustedActor,signal});if(!active())return failed('cancelled');
   const result=typeof reader?.readToday==='function'?await reader.readToday({targetId:binding.productId,signal}):null;
   if(!active())return failed('cancelled');
   if(result?.status!=='observed'){
    const state=await cached();
    if(result?.reason==='access_denied')return {...failed('access_denied'),worked};
    if(result?.reason==='rate_limited')return {...failed('rate_limited'),worked,state};
    return state?{ok:true,worked,refreshed:true,fallback:true,state}:{...failed('access_denied'),worked};
   }
   const value=await store.recordObservation({actor:trustedActor,binding,result,signal});
   if(!active())return failed('cancelled');
   return stateOK(value)?{ok:true,worked,refreshed:true,state:value}:{...failed('budget_unavailable'),worked};
  }catch{return {...failed(signal?.aborted?'cancelled':'budget_unavailable'),worked};}
 }});
}
