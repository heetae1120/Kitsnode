'use strict';
// Independent read-only samples. Never publish bidding challenges or change ads.
const {createHash}=require('node:crypto');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(x);
const validSession=(s,t)=>uuid(s?.actorId)&&uuid(s.sessionId)&&typeof s.token==='string'&&Number.isSafeInteger(s.expiresAtMs)&&s.expiresAtMs>t;
const same=(a,b)=>a&&b&&['actorId','sessionId','token','expiresAtMs'].every(k=>a[k]===b[k]);
const bound=(r,s,c)=>r?.status==='ready'&&r.actorId===s.actorId&&r.sessionId===s.sessionId&&(c===undefined||r.connectionId===c);
const profileOK=p=>uuid(p?.id)&&Number.isSafeInteger(p.revision)&&p.revision>0&&['campaignId','groupId','productId'].every((k,i)=>new RegExp('^'+['cmp','grp','nad'][i]+'-[A-Za-z0-9-]{1,100}$').test(p[k]));
function monitorRun(session,scope,profile,at){
 try{
  if(!profileOK(profile)||profile.selected!==true||profile.device!=='pc'||profile.searchSurface!=='shopping'||!uuid(scope.connectionId))return null;
  const keyword=profile.representativeKeyword;
  if(typeof keyword!=='string'||keyword!==keyword.trim().normalize('NFC')||!keyword||keyword.length>100||/[\u0000-\u001f\u007f]/.test(keyword))return null;
  const local=new Date(at+32400000),date=local.toISOString().slice(0,10),weekday=(local.getUTCDay()+6)%7,minute=local.getUTCHours()*60+local.getUTCMinutes(),s=profile.schedule;
  if(!s||!['dated','weekly'].includes(s.mode)||s.mode==='dated'&&!(s.startDate<=date&&date<=s.endDate))return null;
  const windows=profile.settings?.windows;
  if(!Array.isArray(windows))return null;
  const w=windows.find(w=>w.day===weekday&&Number.isInteger(w.startMinute)&&Number.isInteger(w.endMinute)&&w.startMinute>=0&&w.endMinute<=1440&&w.startMinute<=minute&&minute<w.endMinute);
  if(!w)return null;
  const midnight=Date.parse(date+'T00:00:00+09:00'),runStartAtMs=midnight+w.startMinute*60000,runEndAtMs=midnight+w.endMinute*60000;
  return {runId:hash([session.actorId,scope.connectionId,scope.campaignId,scope.groupId,scope.productId,profile.id,keyword,runStartAtMs,runEndAtMs]),runStartAtMs,runEndAtMs,profileId:profile.id,profileRevision:profile.revision};
 }catch{return null;}
}
function createWebExposureMonitor({enabled=false,getSession,subscribeSession,listAccounts,readProfiles,readExecution,collector,onObservation,
 now=Date.now,timers={},intervalMs=30000,maxTargets=7,maxQueries=3,missIntervalMs=120000,confirmedIntervalMs=1200000}={}){
 if(!enabled)return {start:()=>false,stop(){},status:()=>({enabled:false}),acceptObservation(){}};
 if(![getSession,subscribeSession,listAccounts,readProfiles,readExecution,collector?.observe,collector?.ownsSnapshot,onObservation,now].every(f=>typeof f==='function'))throw Error('invalid_monitor_configuration');
 const setTimer=timers.setTimer??setTimeout,clearTimer=timers.clearTimer??clearTimeout;
 let active=false,busy=false,timer=null,off,epoch=0,owner=null,accountCursor=0,lastRunAtMs=null,lastError=null;
 const targets=new Map(),cooldowns=new Map();
 const key=(c,p)=>c+':'+p.id;
 const current=s=>{const a=getSession();return validSession(a,now())&&same(a,s);};
 const arm=(delay=intervalMs)=>{if(active&&!busy&&timer===null){timer=setTimer(()=>{timer=null;void runNow();},delay);timer?.unref?.();}};
 const clear=()=>{if(timer!==null){clearTimer(timer);timer=null;}};
 function acceptObservation(value){
  if(!collector.ownsSnapshot(value?.capture)||value.capture.status!=='observed')return false;
  const r=targets.get(key(value.scope.connectionId,value.profile));
  if(!r||r.profile.representativeKeyword!==value.capture.keyword)return false;
  if(monitorRun(getSession(),value.scope,value.profile,value.capture.observedAtMs)?.runId!==r.run.runId)return false;
  const found=value.capture.ads.some(ad=>ad.adId===r.profile.productId);
  r.state=found?'observed':'not_seen_in_checked_range';r.lastCheckedAtMs=value.capture.observedAtMs;r.reason=null;r.failures=0;
  if(found){r.firstObservedAtMs??=value.capture.observedAtMs;r.misses=0;}else r.misses++;
  r.nextCheckAtMs=value.capture.observedAtMs+(found?confirmedIntervalMs:missIntervalMs);return true;
 }
 function status({connectionId}={}){
  return {version:1,enabled:true,state:busy?'collecting':lastError?'discovery_failed':'waiting',checkedAtMs:now(),lastRunAtMs,lastError,
   intervalMs,missIntervalMs,confirmedIntervalMs,maxTargets,maxQueries,
   targets:[...targets.values()].filter(r=>!connectionId||r.connectionId===connectionId).map(r=>({
    productId:r.profile.productId,profileId:r.profile.id,keyword:r.profile.representativeKeyword,
    runId:r.run.runId,state:r.state,lastCheckedAtMs:r.lastCheckedAtMs,nextCheckAtMs:r.nextCheckAtMs,
    firstObservedAtMs:r.firstObservedAtMs,consecutiveMisses:r.misses,consecutiveFailures:r.failures,reason:r.reason}))};
 }
 async function runNow(){
  if(!active||busy)return status();clear();busy=true;const ticket=epoch;const captures=new Map();
  try{
   const s=getSession();if(!validSession(s,now()))return status();
   const actor=s.actorId+':'+s.sessionId;if(owner!==actor){targets.clear();cooldowns.clear();accountCursor=0;owner=actor;}
   const accounts=await listAccounts();if(ticket!==epoch||!current(s)||!bound(accounts,s)||!Array.isArray(accounts.items)||accounts.items.length>100||accounts.items.some(a=>!uuid(a.scopeId)))return status();
   const allowed=new Set(accounts.items.map(a=>a.scopeId));for(const [k,r] of targets)if(!allowed.has(r.connectionId)||r.run.runEndAtMs<=now())targets.delete(k);
   const batch=accounts.items.slice(accountCursor).concat(accounts.items.slice(0,accountCursor)).slice(0,5);
   if(accounts.items.length)accountCursor=(accountCursor+batch.length)%accounts.items.length;
   for(const a of batch){
    let result;try{result=await readProfiles({connectionId:a.scopeId});}catch{continue;}
    if(ticket!==epoch||!current(s))return status();
    if(!bound(result,s,a.scopeId)||!Array.isArray(result.items)||result.items.length>500)continue;
    const present=new Set();
    for(const p of result.items){
     const scope={connectionId:a.scopeId,campaignId:p.campaignId,groupId:p.groupId,productId:p.productId},run=monitorRun(s,scope,p,now());if(!run)continue;
     const k=key(a.scopeId,p);present.add(k);const old=targets.get(k);
     if(!old||old.run.runId!==run.runId)targets.set(k,{connectionId:a.scopeId,profile:structuredClone(p),run,state:'awaiting_observation',lastCheckedAtMs:null,nextCheckAtMs:now(),firstObservedAtMs:null,misses:0,failures:0,reason:null});
     else old.profile=structuredClone(p);
    }
    for(const [k,r] of targets)if(r.connectionId===a.scopeId&&!present.has(k))targets.delete(k);
   }
   // Take one overdue target per advertiser per round before filling extra slots.
   const due=[...targets.values()].filter(r=>r.nextCheckAtMs<=now()).sort((a,b)=>a.nextCheckAtMs-b.nextCheckAtMs);
   const selected=[];let remaining=due;
   while(remaining.length&&selected.length<maxTargets){const seen=new Set(),next=[];for(const r of remaining){if(selected.length>=maxTargets||seen.has(r.connectionId)){next.push(r);continue;}seen.add(r.connectionId);selected.push(r);}remaining=next;}
   for(const r of selected){
    if(ticket!==epoch||!current(s))break;
    const p=r.profile,scope={connectionId:r.connectionId,campaignId:p.campaignId,groupId:p.groupId,productId:p.productId},query=p.representativeKeyword;
    if((cooldowns.get(query)??0)>now()){r.reason='access_restricted_cooldown';r.nextCheckAtMs=cooldowns.get(query);continue;}
    if(!captures.has(query)&&captures.size>=maxQueries)continue;
    try{
     const before=await readExecution(scope);if(ticket!==epoch||!current(s))break;
     if(!bound(before,s,scope.connectionId)||before.productId!==scope.productId)throw Error('execution_unavailable');
     if(before.state?.running!==true){r.state='not_running';r.nextCheckAtMs=now()+missIntervalMs;continue;}
     if(!captures.has(query))captures.set(query,await collector.observe({keyword:query,device:'PC',surface:'SHOPPING_SEARCH'}));
     const capture=captures.get(query);
     if(!collector.ownsSnapshot(capture)||capture.status!=='observed')throw Error(capture?.reason??'capture_unavailable');
     if(capture.keyword!==query||capture.device!=='PC'||capture.surface!=='SHOPPING_SEARCH'||capture.sourceContract!=='naver_shopping_dom_shp_v1'||!Number.isSafeInteger(capture.observedAtMs)||capture.observedAtMs>now()||now()-capture.observedAtMs>60000)throw Error('untrusted_capture');
     const fresh=await readProfiles({connectionId:scope.connectionId}),latest=fresh?.items?.find(x=>x.id===p.id);
     const after=await readExecution(scope);
     if(ticket!==epoch||!current(s))break;
     if(!bound(fresh,s,scope.connectionId)||!latest||latest.revision!==p.revision||latest.representativeKeyword!==query||!['campaignId','groupId','productId'].every(k=>latest[k]===scope[k])||monitorRun(s,scope,latest,now())?.runId!==r.run.runId||!bound(after,s,scope.connectionId)||after.productId!==scope.productId||after.state?.running!==true)throw Error('target_changed');
     await onObservation({session:s,scope,profile:latest,capture,execution:after.state,...r.run});
     if(ticket!==epoch||!current(s))break;
     acceptObservation({scope,profile:latest,capture});
    }catch(error){
     const reason=['access_restricted','collector_unavailable','busy','timeout','capture_unavailable','execution_unavailable','target_changed','untrusted_capture'].includes(error?.message)?error.message:'collection_failed';
     r.reason=reason;
     if(reason==='busy'){r.nextCheckAtMs=now()+intervalMs;continue;}
     r.state='collection_failed';r.failures++;r.lastCheckedAtMs=now();r.nextCheckAtMs=now()+Math.min(600000,60000*2**Math.min(r.failures-1,4));
     if(reason==='access_restricted'){cooldowns.set(query,now()+600000);r.nextCheckAtMs=now()+600000;}
    }
   }
   lastRunAtMs=now();lastError=null;
  }catch{lastError='source_unavailable';
  }finally{busy=false;arm(ticket===epoch?intervalMs:1000);}
  return status();
 }
 return {runNow,acceptObservation,status,start(){if(active)return true;active=true;off=subscribeSession(()=>{epoch++;clear();arm(1000);});arm(1000);return true;},stop(){active=false;epoch++;clear();off?.();}};
}
module.exports={createWebExposureMonitor,monitorRun};
