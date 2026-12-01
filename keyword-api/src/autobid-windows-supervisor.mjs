import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';

const serverEntry=fileURLToPath(new URL('../admin-server.mjs',import.meta.url));
const states=['idle','starting','checking','running','backoff','stopping','stopped','attention'];
const reasons=['none','supervisor_locked','previous_child_unconfirmed','status_unavailable','clock_unavailable','health_conflict','health_unavailable','health_timeout','startup_failed','child_error','child_exit','restart_limit','spawn_outcome_unconfirmed','child_stop_unconfirmed','manual_stop'];
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const time=value=>Number.isSafeInteger(value)&&value>=0;
export function validSupervisorRecord(value){return exact(value,['version','state','generation','restarts','updatedAtMs','childMayBeAlive','reason'])&&value.version===1&&states.includes(value.state)&&Number.isSafeInteger(value.generation)&&value.generation>=0&&Number.isInteger(value.restarts)&&value.restarts>=0&&value.restarts<=3&&time(value.updatedAtMs)&&typeof value.childMayBeAlive==='boolean'&&reasons.includes(value.reason)&&(!['starting','checking','running'].includes(value.state)||value.childMayBeAlive===true)&&(!['idle','backoff','stopped'].includes(value.state)||value.childMayBeAlive===false);}
const healthy=value=>exact(value,['ok','mode','executionEnabled'])&&value.ok===true&&value.mode==='configuration_only'&&value.executionEnabled===false;
const absent=value=>exact(value,['status'])&&value.status==='absent';

/** Configuration-only process supervision. No credentials are discovered, no
 * scheduler starts, and no OS service/task is registered. Dependencies are
 * trusted main/server code, never renderer or HTTP input. A prior unresolved
 * child record blocks startup; a PID is never used to guess process ownership.
 * statusStore.write must flush and acknowledge {ok:true} before spawning.
 */
export function createWindowsAdminSupervisor({enabled=false,command,env,spawnProcess=spawn,acquireLease,statusStore,probeHealth,
 now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout,healthIntervalMs=1000,healthTimeoutMs=3000,startupTimeoutMs=15000,stopTimeoutMs=5000,stableMs=30000}={}){
 if(enabled!==true)return Object.freeze({start:async()=>({ok:false,state:'disabled'}),stop:async()=>({ok:true,state:'disabled'}),status:()=>({state:'disabled'})});
 if(typeof command!=='string'||!path.isAbsolute(command)||path.basename(command).toLowerCase()!=='node.exe'||!env||typeof env!=='object'||Array.isArray(env)||![spawnProcess,acquireLease,probeHealth,now,setTimer,clearTimer].every(value=>typeof value==='function')||typeof statusStore?.read!=='function'||typeof statusStore?.write!=='function'||![healthIntervalMs,healthTimeoutMs,startupTimeoutMs,stopTimeoutMs,stableMs].every(value=>Number.isSafeInteger(value)&&value>=1&&value<=60000))throw TypeError('invalid_supervisor_dependencies');
 const launchEnv={...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only',KITS_ADMIN_RETENTION_ENABLED:'false'};
 for(const key of ['NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','KITS_ADMIN_STANDALONE_ENABLED','KITS_ADMIN_STANDALONE_APPLY','KITS_ADMIN_RUNTIME_CREDENTIALS_ENABLED'])delete launchEnv[key];
 let state='idle',reason='none',generation=0,restarts=0,lastTime=-1,owned=null,release=null,unknownChild=false,unconfirmedEntry=null;
 let stopped=false,started=false,queue=Promise.resolve(),monitorTimer=null,restartTimer=null,probeAbort=null,monitorQueued=false,stopTask=null;
 const status=()=>Object.freeze({state,reason,restarts,childMayBeAlive:unknownChild||Boolean(owned&&!owned.closed)});
 const clock=()=>{const current=now();if(!time(current)||current<lastTime)throw Error('clock_unavailable');lastTime=current;return current;};
 const enqueue=work=>{const next=queue.then(work);queue=next.catch(()=>{});return next;};
 const cancelTimers=()=>{for(const timer of [monitorTimer,restartTimer])if(timer!==null)try{clearTimer(timer);}catch{}monitorTimer=null;restartTimer=null;};
 async function persist(next,nextReason,childMayBeAlive){
  state=next;reason=nextReason;
  const record={version:1,state,generation,restarts,updatedAtMs:clock(),childMayBeAlive,reason};
  if(!validSupervisorRecord(record)||(await statusStore.write(record))?.ok!==true)throw Error('status_unavailable');
 }
 async function releaseLease(){const held=release;release=null;if(held)try{await held();}catch{state='attention';reason='status_unavailable';}}
 async function probe(){
  const controller=new AbortController();probeAbort=controller;let timer,abortListener;
  try{
   const result=await Promise.race([
    Promise.resolve().then(()=>probeHealth({signal:controller.signal})).then(value=>({kind:'value',value}),()=>({kind:'failure'})),
    new Promise(resolve=>{timer=setTimer(()=>{resolve({kind:'timeout'});controller.abort();},healthTimeoutMs);}),
    new Promise(resolve=>{abortListener=()=>resolve({kind:'cancelled'});controller.signal.addEventListener('abort',abortListener,{once:true});}),
   ]);
   return result;
  }finally{if(timer!==undefined)try{clearTimer(timer);}catch{}if(abortListener)controller.signal.removeEventListener('abort',abortListener);if(probeAbort===controller)probeAbort=null;}
 }
 async function drain(entry){
  if(!entry||entry.closed)return true;
  let timer;
  try{
   try{entry.child.kill('SIGTERM');}catch{}
   return await Promise.race([entry.closedPromise.then(()=>true),new Promise(resolve=>{timer=setTimer(()=>resolve(false),stopTimeoutMs);})]);
  }finally{if(timer!==undefined)try{clearTimer(timer);}catch{}}
 }
 async function attention(cause,{terminate=true}={}){
  generation++;cancelTimers();probeAbort?.abort();
  if(terminate&&owned&&!owned.closed){const drained=await drain(owned);if(!drained){unknownChild=true;unconfirmedEntry=owned;cause='child_stop_unconfirmed';}}
  if(owned?.closed)owned=null;
  if(release)try{await persist('attention',cause,unknownChild||Boolean(owned&&!owned.closed));}catch{state='attention';reason=cause==='clock_unavailable'?cause:'status_unavailable';}
  else{state='attention';reason=cause;}
  if(!unknownChild&&!owned)await releaseLease();
  return {ok:false,...status()};
 }
 function scheduleMonitor(entry){
  if(stopped||owned!==entry||entry.closed||monitorTimer!==null)return;
  const token=generation;
  try{monitorTimer=setTimer(()=>{
   monitorTimer=null;if(stopped||generation!==token||owned!==entry||entry.closed||monitorQueued)return;
   monitorQueued=true;void enqueue(async()=>{try{await monitor(entry,token);}catch{await attention('status_unavailable');}finally{monitorQueued=false;}});
  },healthIntervalMs);}catch{void enqueue(()=>attention('status_unavailable'));}
 }
 async function monitor(entry,token){
  if(stopped||generation!==token||owned!==entry||entry.closed)return;
  const result=await probe();
  if(stopped||generation!==token||owned!==entry||entry.closed||result.kind==='cancelled')return;
  if(result.kind==='timeout'){await attention('health_timeout');return;}
  if(result.kind!=='value'){await attention('health_unavailable');return;}
  const current=clock();
  if(healthy(result.value)){
   entry.wasHealthy=true;if(entry.healthySince===null)entry.healthySince=current;
   if(current-entry.healthySince>=stableMs)restarts=0;
   await persist('running','none',true);scheduleMonitor(entry);return;
  }
  entry.healthySince=null;
  if(absent(result.value)&&!entry.wasHealthy&&current-entry.startedAt<startupTimeoutMs){scheduleMonitor(entry);return;}
  await attention(entry.wasHealthy?'health_unavailable':'startup_failed');
 }
 async function childClosed(entry,token){
  if(owned!==entry)return;
  owned=null;
  if(unconfirmedEntry===entry){
   unknownChild=false;unconfirmedEntry=null;
   try{await persist(stopped?'stopped':'attention',stopped?'manual_stop':'child_exit',false);await releaseLease();if(stopped)stopTask=null;}catch{state='attention';reason='status_unavailable';}
   return;
  }
  if(stopped)return;
  if(generation!==token)return;
  if(!entry.wasHealthy){await attention('startup_failed',{terminate:false});return;}
  if(restarts>=3){await attention('restart_limit',{terminate:false});return;}
  restarts++;const delay=Math.min(1000*2**(restarts-1),8000);
  await persist('backoff','child_exit',false);const restartGeneration=++generation;
  try{restartTimer=setTimer(()=>{restartTimer=null;if(stopped||generation!==restartGeneration||owned)return;void enqueue(async()=>{if(stopped||generation!==restartGeneration||owned)return;try{await launch();}catch{await attention('status_unavailable');}});},delay);}catch{await attention('status_unavailable');}
 }
 async function launch(){
  if(stopped||owned||unknownChild)return;
  const check=await probe();if(stopped||check.kind==='cancelled')return;
  if(check.kind!=='value'){await attention(check.kind==='timeout'?'health_timeout':'health_unavailable');return;}
  if(healthy(check.value)){await attention('health_conflict',{terminate:false});return;}
  if(!absent(check.value)){await attention('health_unavailable',{terminate:false});return;}
  await persist('starting','none',true);
  if(stopped){await persist('stopped','manual_stop',false);return;}
  const startedAt=clock();let child;
  try{child=spawnProcess(command,[serverEntry],{env:{...launchEnv},windowsHide:true,stdio:'ignore',shell:false});}
  catch{unknownChild=true;await attention('spawn_outcome_unconfirmed',{terminate:false});return;}
  if(!child||typeof child.once!=='function'||typeof child.kill!=='function'){unknownChild=true;await attention('spawn_outcome_unconfirmed',{terminate:false});return;}
  let closedResolve;
  const entry={child,closed:false,closedPromise:new Promise(resolve=>closedResolve=resolve),wasHealthy:false,healthySince:null,startedAt};
  owned=entry;const token=generation;
  child.once('close',()=>{if(entry.closed)return;entry.closed=true;closedResolve();void enqueue(async()=>{try{await childClosed(entry,token);}catch{await attention('status_unavailable');}});});
  child.once('error',()=>{void enqueue(()=>owned===entry&&!stopped?attention('child_error'):undefined);});
  if(stopped)return;
  await persist('checking','none',true);scheduleMonitor(entry);
 }
 return Object.freeze({
  start(){
   if(started||stopped)return Promise.resolve({ok:false,...status()});started=true;
   return enqueue(async()=>{
    let readConfirmed=false;
    try{
     const held=await acquireLease();if(typeof held!=='function'){state='attention';reason='supervisor_locked';return {ok:false,...status()};}release=held;
     if(stopped){await releaseLease();state='stopped';reason='manual_stop';return {ok:false,...status()};}
     const previous=await statusStore.read();
     if(previous!==null&&!validSupervisorRecord(previous)){unknownChild=true;return attention('status_unavailable',{terminate:false});}
     readConfirmed=true;
     if(previous){generation=previous.generation+1;restarts=previous.restarts;lastTime=previous.updatedAtMs;if(previous.childMayBeAlive){unknownChild=true;return attention('previous_child_unconfirmed',{terminate:false});}}
     await launch();return {ok:['checking','running'].includes(state),...status()};
    }catch(error){if(release&&!readConfirmed)unknownChild=true;return attention(error?.message==='clock_unavailable'?'clock_unavailable':'status_unavailable');}
   });
  },
  stop(){
   if(stopTask)return stopTask;
   stopped=true;generation++;cancelTimers();probeAbort?.abort();
   stopTask=enqueue(async()=>{
    if(!release&&!owned&&!unknownChild){state='stopped';reason='manual_stop';return {ok:true,...status()};}
    try{await persist('stopping','manual_stop',unknownChild||Boolean(owned&&!owned.closed));}catch{state='attention';reason='status_unavailable';}
    if(owned&&!owned.closed&&!await drain(owned)){unknownChild=true;unconfirmedEntry=owned;return attention('child_stop_unconfirmed',{terminate:false});}
    if(owned?.closed)owned=null;
    if(unknownChild)return attention('child_stop_unconfirmed',{terminate:false});
    try{await persist('stopped','manual_stop',false);}catch{return attention('status_unavailable',{terminate:false});}
    await releaseLease();return {ok:state==='stopped',...status()};
   });
   return stopTask;
  },status,
 });
}
