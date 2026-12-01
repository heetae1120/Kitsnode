import {createHash} from 'node:crypto';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const validActor=(a,time)=>uuid(a?.id)&&uuid(a?.sessionId)&&uuid(a?.generation)&&Number.isSafeInteger(a?.expiresAtMs)&&Number.isSafeInteger(time)&&time>=0&&a.expiresAtMs>time;
const same=(a,b)=>a&&b&&['id','sessionId','expiresAtMs','generation'].every(key=>a[key]===b[key]);
const key=t=>`${t.connectionId}/${t.productId}`;
const retryKey=(t,actor)=>createHash('sha256').update(JSON.stringify([actor.generation,...['ownerId','connectionId','productId','campaignId','groupId','customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration'].map(k=>t[k]??null)])).digest('hex');
const target=t=>uuid(t?.connectionId)&&/^nad-[A-Za-z0-9-]{1,100}$/.test(t?.productId)&&/^cmp-[A-Za-z0-9-]{1,100}$/.test(t?.campaignId)&&/^grp-[A-Za-z0-9-]{1,100}$/.test(t?.groupId);
const counters=()=>({attemptedTargets:0,completedTargets:0,failedTargets:0,storedDays:0});
const failed=reason=>({ok:false,reason});

/** One authenticated foreground heartbeat. No timers or tokens survive a tick.
 * Durable observations decide hourly due work; a database lease serializes
 * application instances. Retry cooldown never turns failed collection into 0. */
export function createAutobidPeriodicCollection({enabled=false,verifySession,listTargets,isDue,refreshTarget,collect,acquireLease,checkBudget,now=Date.now,timeoutMs=55000}={}){
 if(enabled!==true)return Object.freeze({tick:async()=>failed('disabled'),close:async()=>{}});
 if(![verifySession,listTargets,isDue,refreshTarget,collect,acquireLease,now].every(f=>typeof f==='function')||checkBudget!==undefined&&typeof checkBudget!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>55000)throw TypeError('invalid_dependencies');
 let closed=false,inflight=null,currentController=null,cursor='',blockedUntil=0,lastClock=0;
 const cooldown=new Map();
 async function run({token,signal:external}={}){
  if(closed)return failed('closed');
  if(typeof token!=='string'||!/^[A-Za-z0-9._-]{1,8192}$/.test(token)||external!==undefined&&!(external instanceof AbortSignal))return failed('invalid_input');
  const controller=new AbortController(),signal=controller.signal;currentController=controller;
  const timer=setTimeout(()=>controller.abort(),timeoutMs),relay=()=>controller.abort();
  external?.addEventListener('abort',relay,{once:true});if(external?.aborted)controller.abort();
  const cancelled=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
  const pending=new Set();
  const call=(fn,drain=false)=>{const operation=Promise.resolve().then(()=>{if(signal.aborted)throw Error('cancelled');return fn();});if(drain){pending.add(operation);operation.then(()=>pending.delete(operation),()=>pending.delete(operation));}return Promise.race([operation,cancelled]);};
  let lease,partial=false,workTargets=0;const counts=counters();
  try{
   const clock=()=>{const time=now();if(!Number.isSafeInteger(time)||time<lastClock||time<0)throw Error('invalid_clock');lastClock=time;return time;};
   const initial=await call(()=>verifySession(token));if(!validActor(initial,clock()))return failed('unauthorized');
   const actor=Object.freeze({...initial});
   const verify=async()=>{const current=await call(()=>verifySession(token));return validActor(current,clock())&&same(actor,current);};
   if(clock()<blockedUntil)return failed('rate_limited');
   const acquiring=Promise.resolve().then(()=>{if(signal.aborted)return null;return acquireLease({signal});});
   acquiring.then(value=>{if(signal.aborted&&value&&value!==lease&&typeof value.release==='function')Promise.resolve(value.release()).catch(()=>{});},()=>{});
   lease=await call(()=>acquiring);if(!lease||typeof lease.release!=='function')return failed('busy');
   const result=await call(()=>listTargets({actor,signal}),true);
   if(result?.ok!==true||!Array.isArray(result.targets)||result.targets.length>1000||!result.targets.every(target)||new Set(result.targets.map(key)).size!==result.targets.length)return failed('unavailable');
   const targets=result.targets.map(t=>Object.freeze(structuredClone(t))).sort((a,b)=>key(a).localeCompare(key(b)));
   const live=new Set(targets.map(t=>retryKey(t,actor)));for(const name of cooldown.keys())if(!live.has(name)||cooldown.get(name)<=clock())cooldown.delete(name);
   const start=targets.findIndex(t=>key(t)>cursor),ordered=start<0?targets:[...targets.slice(start),...targets.slice(0,start)];
   for(const item of ordered.slice(0,20)){
    if(!await verify())return failed('unauthorized');
    cursor=key(item);const retry=retryKey(item,actor);if((cooldown.get(retry)??0)>clock())continue;
    let refreshedForBudget=false,workedThisTarget=false;
    if(checkBudget){
     const budget=await call(()=>checkBudget({actor,target:item,token,signal,refresh:()=>refreshTarget({actor,target:item,token,signal})}),true);
     if(!await verify())return failed('unauthorized');
     if(budget?.worked){workTargets++;workedThisTarget=true;}
     if(budget?.ok!==true){partial=true;cooldown.set(retry,clock()+300000);if(budget?.reason==='access_denied')return failed('unauthorized');if(budget?.reason==='rate_limited'){blockedUntil=clock()+900000;break;}if(workTargets>=5)break;continue;}
     refreshedForBudget=budget.refreshed===true;if(budget.fallback){partial=true;cooldown.set(retry,clock()+300000);if(workTargets>=5)break;continue;}
    }
    const due=await call(()=>isDue({actor,target:item,signal}),true);
    if(due?.ok!==true||typeof due.due!=='boolean')return failed('unavailable');if(!due.due){if(workTargets>=5)break;continue;}
    if(!workedThisTarget)workTargets++;
    counts.attemptedTargets++;
    const refreshed=refreshedForBudget?true:await call(()=>refreshTarget({actor,target:item,token,signal}),true);
    if(!await verify())return failed('unauthorized');
    if(refreshed!==true){counts.failedTargets++;cooldown.set(retry,clock()+300000);if(refreshed?.reason==='rate_limited'){blockedUntil=clock()+900000;break;}if(counts.attemptedTargets>=5||workTargets>=5)break;continue;}
    const outcome=await call(()=>collect({actor:{id:actor.id,sessionId:actor.sessionId,expiresAtMs:actor.expiresAtMs},targets:[{connectionId:item.connectionId,productId:item.productId}],signal}),true);
    if(!await verify())return failed('unauthorized');
    if(outcome?.ok===true&&outcome.status==='completed'&&outcome.completedTargets===1&&Number.isSafeInteger(outcome.storedDays)&&outcome.storedDays>=0&&outcome.storedDays<=7){
     counts.completedTargets++;counts.storedDays+=outcome.storedDays;
     if(outcome.partialTargets>0){partial=true;cooldown.set(retry,clock()+300000);}
    }else{
     counts.failedTargets++;cooldown.set(retry,clock()+300000);
     if(outcome?.reason==='access_denied')return failed('unauthorized');
     if(outcome?.reason==='rate_limited'){blockedUntil=clock()+900000;break;}
     if(['history_unavailable','timeout','cancelled','invalid_clock'].includes(outcome?.reason))break;
    }
    if(counts.attemptedTargets>=5||workTargets>=5)break;
   }
   if(!await verify())return failed('unauthorized');
   return {ok:true,status:partial||counts.failedTargets?'partial':workTargets?'completed':'idle',...counts};
  }catch{return failed(signal.aborted?'cancelled':'unavailable');}
  finally{controller.abort();clearTimeout(timer);external?.removeEventListener('abort',relay);if(lease){await Promise.allSettled([...pending]);try{await lease.release();}catch{}}currentController=null;}
 }
 return Object.freeze({
  tick(input){if(inflight)return Promise.resolve(failed('busy'));if(closed)return Promise.resolve(failed('closed'));const promise=run(input);inflight=promise.finally(()=>{inflight=null;});return inflight;},
  async close(){closed=true;currentController?.abort();if(inflight)await inflight;cooldown.clear();},
 });
}
