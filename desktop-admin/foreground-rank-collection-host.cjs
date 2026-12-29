'use strict';
const {createHash}=require('node:crypto');
const {shoppingRankCollectorReasons,shoppingRankFailureReason}=require('./shopping-rank-collector.cjs');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const whole=(x,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const scopeKeys=['connectionId','campaignId','groupId','productId'];
const sessionOK=(s,time)=>uuid(s?.actorId)&&uuid(s.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token)&&whole(s.expiresAtMs,time+1,8640000000000000);
const stamp=s=>[s.actorId,s.sessionId,s.expiresAtMs,createHash('sha256').update(s.token).digest('hex')].join(':');
const bound=(x,s,connectionId)=>object(x)&&x.status==='ready'&&x.actorId===s.actorId&&x.sessionId===s.sessionId&&(connectionId===undefined||x.connectionId===connectionId);
const rankCollectionReasons=Object.freeze([...new Set([...shoppingRankCollectorReasons,'insufficient_coverage','access_restricted_cooldown','source_unavailable','accounts_unavailable','profiles_unavailable','context_changed','account_capacity','target_capacity','outside_window','capture_unavailable','profile_changed','telemetry_unavailable','target_not_observed','refresh_cadence_exceeds_freshness','paired_refresh_cadence_exceeds_freshness','observation_stale_at_cycle_end','observation_timeout','subscription_unavailable','profile_not_selected','rule_not_prepared','rule_profile_mismatch','collector_rate_limit','challenge_unavailable','invalid_response','untrusted_capture','challenge_used','signing_unavailable','write_result_unknown'])]);
const rankReasonSet=new Set(rankCollectionReasons);
const sanitizeRankCollectionReason=value=>rankReasonSet.has(value)?value:'source_unavailable';
const reason=sanitizeRankCollectionReason;
const accessRestrictedCooldownMs=10*60*1000;
const captureTargetKey=(connectionId,p)=>JSON.stringify([connectionId,p.campaignId,p.groupId,p.productId,p.id,p.representativeKeyword,p.device,p.searchSurface]);
const validDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
function scheduled(p,time){
 try{
  if(!object(p.schedule)||!['bid_only','stop_ad'].includes(p.schedule.endAction)||!object(p.settings)||!Array.isArray(p.settings.windows)||p.settings.windows.length<1||p.settings.windows.length>42)return false;
  const d=new Date(time+32400000),date=d.toISOString().slice(0,10),day=(d.getUTCDay()+6)%7,minute=d.getUTCHours()*60+d.getUTCMinutes();
  if(p.schedule.mode==='dated'){if(!validDate(p.schedule.startDate)||!validDate(p.schedule.endDate)||p.schedule.startDate>p.schedule.endDate||date<p.schedule.startDate||date>p.schedule.endDate)return false;}
  else if(p.schedule.mode!=='weekly'||p.schedule.startDate!==null||p.schedule.endDate!==null)return false;
  return p.settings.windows.some(w=>object(w)&&whole(w.day,0,6)&&whole(w.startMinute,0,1439)&&whole(w.endMinute,w.startMinute+1,1440)&&w.day===day&&w.startMinute<=minute&&minute<w.endMinute);
 }catch{return false;}
}
const validProfile=p=>object(p)&&uuid(p.id)&&whole(p.revision,1)&&id(p.campaignId,'cmp')&&id(p.groupId,'grp')&&id(p.productId,'nad')&&typeof p.selected==='boolean';
const supports=p=>p.device==='pc'&&p.searchSurface==='shopping'&&typeof p.representativeKeyword==='string'&&p.representativeKeyword===p.representativeKeyword.trim().normalize('NFC')&&p.representativeKeyword.length>0&&p.representativeKeyword.length<=100&&!/[\u0000-\u001f\u007f]/.test(p.representativeKeyword);

/** Foreground sampling only, OFF by default. It never clicks an ad, changes an
 * ad switch, prepares rules, starts bidding or raises budgets. Each target gets
 * a bounded sample batch per cycle; two independent fresh samples remain necessary
 * for a worker decision. Coverage describes the finite batch, not every group. */
function createForegroundRankCollectionHost({enabled=false,getSession,subscribeSession,listAccounts,readProfiles,publisher,collector,onObservation,now=Date.now,timers={},maxTargets=5,intervalMs=60000,timeoutMs=45000,samplesPerTarget=1,beforeBoundaryMs=0}={}){
 const disabled=Object.freeze({state:'disabled',busy:false,coverage:'unknown',accountCount:0,accountsDiscovered:0,eligibleCount:0,attemptedCount:0,publishedCount:0,observedCount:0,deferredCount:0,lastRunAtMs:null,gaps:[]});
 if(enabled!==true)return Object.freeze({start:()=>false,stop(){},runNow:async()=>disabled,status:()=>disabled});
 const setTimer=timers.setTimer??setTimeout,clearTimer=timers.clearTimer??clearTimeout;
 if(![getSession,subscribeSession,listAccounts,readProfiles,now,setTimer,clearTimer,publisher?.issue,publisher?.ingest,collector?.observe,collector?.ownsSnapshot].every(x=>typeof x==='function')||onObservation!==undefined&&typeof onObservation!=='function'||!whole(maxTargets,1,20)||!whole(intervalMs,15000,3600000)||!whole(timeoutMs,1,60000)||!whole(samplesPerTarget,1,2)||!whole(beforeBoundaryMs,0,119999)||beforeBoundaryMs>=intervalMs)throw TypeError('invalid_configuration');
 let active=false,busy=false,epoch=0,timer=null,unsubscribe=null,accountCursor=0,lastClock=-1,lastRunAtMs=null,state='stopped',cooldownOwner=null,sessionRefreshPending=false,report={...disabled,state:'stopped'},retryBoundary=null,retryCount=0;const targetCursors=new Map(),restrictedTargets=new Map();
 const clock=()=>{const t=now();if(!whole(t,0,8640000000000000-32400000)||t<lastClock)throw Error('clock_unavailable');lastClock=t;return t;};
 const clear=()=>{if(timer!==null){clearTimer(timer);timer=null;}};
 const view=()=>Object.freeze({...report,state,busy,lastRunAtMs,maxTargets,intervalMs,sampleMode:samplesPerTarget===2?'paired_per_target_per_cycle':'one_per_target_per_cycle',gaps:Object.freeze(report.gaps.map(g=>Object.freeze({...g})))});
 const arm=delay=>{if(active&&!busy){const ticket=epoch;timer=setTimer(()=>{timer=null;if(active&&ticket===epoch)void runNow();},delay);timer?.unref?.();}};
 const nextDelay=()=>{if(!beforeBoundaryMs)return intervalMs;const t=clock();return (Math.floor((t+beforeBoundaryMs)/intervalMs)+1)*intervalMs-beforeBoundaryMs-t;};
 // A transient connection or incomplete rank range can recover on a fresh capture. Permit at most
 // two fresh collection cycles before the same worker boundary, never replaying
 // ingest requests or changing a bidding slot. Restriction cooldowns stay intact.
 const afterCycleDelay=(result,started)=>{
  const normal=nextDelay();if(!beforeBoundaryMs||started===null||started%intervalMs<intervalMs-beforeBoundaryMs)return normal;
  const boundary=(Math.floor(started/intervalMs)+1)*intervalMs;
  if(retryBoundary!==boundary){retryBoundary=boundary;retryCount=0;}
  const delay=2000*(retryCount+1),remaining=boundary-clock()-delay;
  const transient=result.gaps.some(g=>['busy','collector_unavailable','timeout','collection_unavailable','insufficient_coverage'].includes(g.reason));
  if(!transient||retryCount>=2||remaining<60000)return normal;
  retryCount++;return Math.min(normal,delay);
 };
 let clockRecoveryAttempts=0;
 const scheduleNext=delay=>{
  if(!active)return;
  try{const ms=delay();clockRecoveryAttempts=0;arm(ms);}
  catch{state='attention';report={...report,gaps:[...report.gaps.filter(g=>g.reason!=='clock_unavailable'),{connectionId:null,profileId:null,reason:'clock_unavailable'}]};if(clockRecoveryAttempts<12){clockRecoveryAttempts++;arm(5000);}}
 };
 const changed=event=>{sessionRefreshPending=event?.kind==='refresh_started'&&uuid(event.actorId)&&uuid(event.sessionId)&&cooldownOwner===event.actorId+':'+event.sessionId;epoch++;accountCursor=0;targetCursors.clear();clear();state='waiting';report={...disabled,state:'waiting'};if(!busy)scheduleNext(()=>beforeBoundaryMs?nextDelay():0);};
 async function runNow(){
  if(!active||busy)return view();clear();busy=true;state='collecting';const ticket=epoch;let identity=null;
  const result={accountCount:0,accountsDiscovered:0,eligibleCount:0,attemptedCount:0,publishedCount:0,observedCount:0,deferredCount:0,coverage:'unknown',cycleDurationMs:null,potentialRefreshIntervalMs:null,gaps:[]},published=[];let cycleStartedAtMs=null;
  const gap=(connectionId,profileId,why)=>{if(result.gaps.length<2000)result.gaps.push({connectionId,profileId,reason:reason(why)});};
  const deadline=async fn=>{let timeout;try{return await Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{timeout=setTimer(()=>reject(Error('observation_timeout')),timeoutMs);})]);}finally{clearTimer(timeout);}};
  const current=async()=>{if(!active||ticket!==epoch)return false;const s=await deadline(getSession);return sessionOK(s,clock())&&stamp(s)===identity;};
  try{
   const session=await deadline(getSession);cycleStartedAtMs=clock();if(!sessionOK(session,cycleStartedAtMs)){if(!sessionRefreshPending){restrictedTargets.clear();cooldownOwner=null;}state='waiting_auth';report={...disabled,state:'waiting_auth'};return Object.freeze({...view(),busy:false});}identity=stamp(session);
   const owner=session.actorId+':'+session.sessionId;if(cooldownOwner!==owner){restrictedTargets.clear();cooldownOwner=owner;}
   for(const [key,until] of restrictedTargets)if(until<=cycleStartedAtMs)restrictedTargets.delete(key);
   const accounts=await deadline(listAccounts);if(!await current()||!bound(accounts,session)||!Array.isArray(accounts.items)||accounts.items.length>100||accounts.items.some(a=>!uuid(a.scopeId))||new Set(accounts.items.map(a=>a.scopeId)).size!==accounts.items.length)throw Error('accounts_unavailable');
   result.accountCount=accounts.items.length;const batch=accounts.items.slice(accountCursor).concat(accounts.items.slice(0,accountCursor)).slice(0,5);if(accounts.items.length)accountCursor=(accountCursor+(batch.length===accounts.items.length?1:Math.max(1,Math.min(batch.length,maxTargets))))%accounts.items.length;
   for(const a of accounts.items)if(!batch.some(b=>b.scopeId===a.scopeId))gap(a.scopeId,null,'account_capacity');
   const buckets=[];
   for(const account of batch){
    if(!await current())throw Error('context_changed');
    try{const response=await deadline(()=>readProfiles({connectionId:account.scopeId}));if(!await current())throw Error('context_changed');if(!bound(response,session,account.scopeId)||!Array.isArray(response.items)||response.items.length>500||response.items.some(p=>!validProfile(p))||new Set(response.items.map(p=>p.id)).size!==response.items.length)throw Error('profiles_unavailable');
     result.accountsDiscovered++;const eligible=[];for(const p of response.items){if(!p.selected||!scheduled(p,clock()))continue;if(!supports(p)){gap(account.scopeId,p.id,'unsupported_context');continue;}eligible.push(structuredClone(p));}eligible.sort((a,b)=>a.id.localeCompare(b.id));result.eligibleCount+=eligible.length;
     // Exclude waiting targets before capacity allocation so another account or
     // profile can use this cycle. Token renewal within one session preserves it.
     const available=eligible.filter(p=>{if((restrictedTargets.get(captureTargetKey(account.scopeId,p))??0)>clock()){gap(account.scopeId,p.id,'access_restricted_cooldown');return false;}return true;});buckets.push({connectionId:account.scopeId,profiles:available,used:0});
    }catch(error){if(!await current())throw Error('context_changed');gap(account.scopeId,null,error?.message);}
   }
   const targets=[];let progress=true;while(targets.length<maxTargets&&progress){progress=false;for(const b of buckets){if(targets.length>=maxTargets)break;if(b.used>=b.profiles.length)continue;const cursor=targetCursors.get(b.connectionId)??0,p=b.profiles[cursor%b.profiles.length];targetCursors.set(b.connectionId,cursor+1);b.used++;targets.push({connectionId:b.connectionId,profile:p});progress=true;}}
   for(const b of buckets)for(const p of b.profiles)if(!targets.some(t=>t.connectionId===b.connectionId&&t.profile.id===p.id)){result.deferredCount++;gap(b.connectionId,p.id,'target_capacity');}
   targetsLoop: for(const target of targets){
    for(let sample=0;sample<samplesPerTarget;sample++){
    if(!await current())throw Error('context_changed');const p=target.profile,scope={connectionId:target.connectionId,campaignId:p.campaignId,groupId:p.groupId,productId:p.productId};
    if(!scheduled(p,clock())){gap(scope.connectionId,p.id,'outside_window');continue targetsLoop;}
    const targetKey=captureTargetKey(scope.connectionId,p);
    if((restrictedTargets.get(targetKey)??0)>clock()){gap(scope.connectionId,p.id,'access_restricted_cooldown');continue targetsLoop;}
    result.attemptedCount++;
    try{
     const issued=await deadline(()=>publisher.issue({scope,profile:p}));if(!await current())throw Error('context_changed');if(issued?.ok!==true||!object(issued.challenge)){gap(scope.connectionId,p.id,issued?.reason);continue targetsLoop;}
     const captureStartedAtMs=clock(),capture=await deadline(()=>collector.observe({keyword:p.representativeKeyword,device:'PC',surface:'SHOPPING_SEARCH'}));if(!await current())throw Error('context_changed');
     if(collector.ownsSnapshot(capture)!==true){const why=shoppingRankFailureReason(capture);if(why==='access_restricted'){if(restrictedTargets.size>=1000&&!restrictedTargets.has(targetKey))throw Error('source_unavailable');restrictedTargets.set(targetKey,clock()+accessRestrictedCooldownMs);}gap(scope.connectionId,p.id,why);continue targetsLoop;}
     if(!whole(capture?.observedAtMs,captureStartedAtMs,clock())||clock()-capture.observedAtMs>120000){gap(scope.connectionId,p.id,'capture_unavailable');continue targetsLoop;}
     const fresh=await deadline(()=>readProfiles({connectionId:scope.connectionId}));if(!await current())throw Error('context_changed');const latest=bound(fresh,session,scope.connectionId)&&Array.isArray(fresh.items)?fresh.items.find(x=>x.id===p.id):null;
     if(!validProfile(latest)||!latest.selected||latest.revision!==p.revision||latest.representativeKeyword!==p.representativeKeyword||!['campaignId','groupId','productId'].every(k=>latest[k]===scope[k])||!supports(latest)||!scheduled(latest,clock())){gap(scope.connectionId,p.id,'profile_changed');continue targetsLoop;}
     const saved=await deadline(()=>publisher.ingest({challenge:issued.challenge,capture}));if(!await current())throw Error('context_changed');if(saved?.ok!==true||saved.status!=='published'){gap(scope.connectionId,p.id,saved?.reason);continue targetsLoop;}result.publishedCount++;
     published.push({connectionId:scope.connectionId,profileId:p.id,observedAtMs:capture.observedAtMs});
     if(onObservation){const final=await deadline(()=>readProfiles({connectionId:scope.connectionId}));if(!await current())throw Error('context_changed');const latest=bound(final,session,scope.connectionId)&&Array.isArray(final.items)?final.items.find(x=>x.id===p.id):null;if(!validProfile(latest)||!latest.selected||latest.revision!==p.revision||latest.representativeKeyword!==p.representativeKeyword||!['campaignId','groupId','productId'].every(k=>latest[k]===scope[k])||!supports(latest)||!scheduled(latest,clock())){gap(scope.connectionId,p.id,'profile_changed');continue targetsLoop;}try{await deadline(()=>onObservation({session:{...session},scope:{...scope},profile:structuredClone(latest),capture,published:true}));}catch{gap(scope.connectionId,p.id,'telemetry_unavailable');}if(!await current())throw Error('context_changed');}
     if(Array.isArray(capture.ads)&&capture.ads.some(a=>a.adId===scope.productId))result.observedCount++;else gap(scope.connectionId,p.id,'target_not_observed');
    }catch(error){if(!await current())throw Error('context_changed');gap(scope.connectionId,p.id,error?.message);continue targetsLoop;}
   }
   }
   if(!await current())throw Error('context_changed');lastRunAtMs=clock();result.cycleDurationMs=lastRunAtMs-cycleStartedAtMs;
   // A cycle is not a per-target revisit when capacity/account rotation defers
   // targets. This is a bounded planning estimate, never freshness evidence.
   const cycleInterval=beforeBoundaryMs?intervalMs:result.cycleDurationMs+intervalMs,accountRounds=Math.max(1,Math.ceil(result.accountCount/Math.min(5,maxTargets)));let maxRevisit=0;
   for(const bucket of buckets){if(!bucket.profiles.length)continue;const rounds=accountRounds*Math.ceil(bucket.profiles.length/Math.max(1,bucket.used)),revisit=Math.min(Number.MAX_SAFE_INTEGER,rounds*cycleInterval);maxRevisit=Math.max(maxRevisit,revisit);if(!beforeBoundaryMs&&revisit>120000)gap(bucket.connectionId,null,'refresh_cadence_exceeds_freshness');if(samplesPerTarget===1&&revisit*2>120000)gap(bucket.connectionId,null,'paired_refresh_cadence_exceeds_freshness');}
   result.potentialRefreshIntervalMs=maxRevisit||cycleInterval;
   for(const item of published)if(lastRunAtMs-item.observedAtMs>120000)gap(item.connectionId,item.profileId,'observation_stale_at_cycle_end');result.coverage=result.accountCount===0?'none':result.gaps.length||result.accountsDiscovered<result.accountCount||result.publishedCount<result.eligibleCount?'partial':result.eligibleCount?'current_batch':'none';report=result;state=result.gaps.length?'attention':'ready';
  }catch(error){if(active&&ticket===epoch){gap(null,null,error?.message);report=result;report.coverage='partial';state='attention';}}
  finally{busy=false;scheduleNext(()=>ticket===epoch?afterCycleDelay(result,cycleStartedAtMs):beforeBoundaryMs?nextDelay():0);}
  return view();
 }
 function start(){if(active)return true;active=true;clockRecoveryAttempts=0;state='waiting';try{unsubscribe=subscribeSession(changed);if(typeof unsubscribe!=='function')throw Error('subscription_unavailable');scheduleNext(()=>beforeBoundaryMs?nextDelay():0);return true;}catch{active=false;state='attention';return false;}}
 function stop(){active=false;epoch++;clear();try{unsubscribe?.();}catch{}unsubscribe=null;state='stopped';}
 return Object.freeze({start,stop,runNow,status:view});
}
module.exports={createForegroundRankCollectionHost,rankCollectionReasons,sanitizeRankCollectionReason};
