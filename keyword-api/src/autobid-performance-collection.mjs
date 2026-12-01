import {createAutobidPerformanceReportService} from './autobid-performance-report.mjs';

const DAY=86400000,KST=32400000,MAX_TIME=8640000000000000-KST;
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const stamp=value=>Number.isSafeInteger(value)&&value>=0&&value<=MAX_TIME;
const counts=()=>({attemptedTargets:0,completedTargets:0,partialTargets:0,failedTargets:0,storedDays:0,skippedTargets:0});
const summary=(ok,status,counters,reason)=>({ok,status,...counters,...(reason?{reason}:{})});

/** Explicit bounded collection tick for an authenticated foreground caller.
 * Construction never schedules work, discovers targets or opens a transport.
 * A separate host must supply the currently authorized targets and session. */
export function createAutobidPerformanceCollectionService({enabled=false,resolveTarget,readerForTarget,history,now=Date.now,maxTargets=5,timeoutMs=60000}={}){
 if(enabled!==true)return Object.freeze({collect:async()=>summary(false,'disabled',counts(),'disabled')});
 if(![resolveTarget,readerForTarget,now].every(value=>typeof value==='function')||!history||![history.readDays,history.saveDay].every(value=>typeof value==='function')||!Number.isInteger(maxTargets)||maxTargets<1||maxTargets>20||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw TypeError('invalid_dependencies');
 let running=false;
 return Object.freeze({collect:async input=>{
  const counters=counts();
  if(running)return summary(false,'rejected',counters,'busy');
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['actor','targets','signal'].includes(key))||!exact(input.actor,['id','sessionId','expiresAtMs'])||!uuid(input.actor.id)||!uuid(input.actor.sessionId)||!stamp(input.actor.expiresAtMs)||!Array.isArray(input.targets)||input.targets.length<1||input.targets.length>maxTargets||input.signal!==undefined&&!(input.signal instanceof AbortSignal))return summary(false,'rejected',counters,'invalid_input');
  const actor=Object.freeze({...input.actor}),targets=[];
  for(const value of input.targets){
   if(!exact(value,['connectionId','productId'])||!uuid(value.connectionId)||typeof value.productId!=='string'||!/^nad-[A-Za-z0-9-]{1,100}$/.test(value.productId))return summary(false,'rejected',counters,'invalid_input');
   const target=Object.freeze({connectionId:value.connectionId.toLowerCase(),productId:value.productId});
   if(targets.some(previous=>previous.connectionId===target.connectionId&&previous.productId===target.productId))return summary(false,'rejected',counters,'invalid_input');
   targets.push(target);
  }
  counters.skippedTargets=targets.length;
  if(input.signal?.aborted)return summary(false,'stopped',counters,'cancelled');
  let started;try{started=now();}catch{return summary(false,'stopped',counters,'invalid_clock');}
  if(!stamp(started))return summary(false,'stopped',counters,'invalid_clock');
  if(started>=actor.expiresAtMs)return summary(false,'stopped',counters,'access_denied');
  running=true;let active=true,timedOut=false,lastClock=started;
  const controller=new AbortController(),signal=controller.signal;
  const timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
  const cancelled=new Promise(resolve=>signal.addEventListener('abort',()=>resolve(null),{once:true}));
  const relay=()=>controller.abort();input.signal?.addEventListener('abort',relay,{once:true});if(input.signal?.aborted)controller.abort();
  const cancelledReason=()=>timedOut?'timeout':'cancelled';
  try{
   const boundedHistory={readDays:value=>history.readDays(value),saveDay:async value=>{
    if(!active||signal.aborted)return null;
    let result;try{result=await history.saveDay(value);}catch{return null;}
    if(active&&!signal.aborted&&result?.ok===true&&result.stored===true)counters.storedDays++;
    return result;
   }};
   for(const target of targets){
    if(signal.aborted)return summary(false,'stopped',counters,cancelledReason());
    const current=now();if(!stamp(current)||current<lastClock)return summary(false,'stopped',counters,'invalid_clock');lastClock=current;
    if(current>=actor.expiresAtMs)return summary(false,'stopped',counters,'access_denied');
    if(current-started>=timeoutMs){timedOut=true;controller.abort();return summary(false,'stopped',counters,'timeout');}
    const today=new Date(current+KST).toISOString().slice(0,10),since=new Date(Date.parse(today+'T00:00:00Z')-6*DAY).toISOString().slice(0,10);
    const generate=createAutobidPerformanceReportService({enabled:true,resolveTarget,readerForTarget,history:boundedHistory,now,timeoutMs:Math.min(30000,Math.max(1,timeoutMs-(current-started)))});
    counters.attemptedTargets++;counters.skippedTargets--;
    const result=await Promise.race([generate({actor,...target,since,until:today,signal}),cancelled]);
    if(signal.aborted)return summary(false,'stopped',counters,cancelledReason());
    if(!result.ok){
     counters.failedTargets++;
     if(['access_denied','history_unavailable','timeout','cancelled','invalid_clock'].includes(result.reason))return summary(false,'stopped',counters,result.reason);
     continue;
    }
    counters.completedTargets++;if(result.report.sources.some(value=>value.status==='unavailable'))counters.partialTargets++;
    if(result.report.sources.some(value=>value.reason==='rate_limited'))return summary(false,'stopped',counters,'rate_limited');
   }
   const finalTime=now();if(!stamp(finalTime)||finalTime<lastClock)return summary(false,'stopped',counters,'invalid_clock');
   if(finalTime>=actor.expiresAtMs)return summary(false,'stopped',counters,'access_denied');
   return summary(counters.failedTargets===0,'completed',counters);
  }catch{return summary(false,'stopped',counters,signal.aborted?cancelledReason():'unavailable');}
  finally{active=false;controller.abort();clearTimeout(timer);input.signal?.removeEventListener('abort',relay);running=false;}
 }});
}
