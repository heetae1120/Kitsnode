'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto');
const {directory}=require('./advertising-schedule-journal.cjs');
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const day=86400000,kst=32400000,date=t=>new Date(t+kst).toISOString().slice(0,10);
function windowsBetween(r,from,to){
 const midnight=Date.parse(date(from)+'T00:00:00Z')-kst,rows=[];
 for(let base=midnight-day;base<=to+8*day;base+=day){const d=date(base),weekday=(new Date(base+kst).getUTCDay()+6)%7;
  if(r.schedule.mode==='dated'&&(d<r.schedule.startDate||d>r.schedule.endDate))continue;
  for(const w of r.windows)if(w.day===weekday)rows.push([base+w.startMinute*60000,base+w.endMinute*60000]);}
 rows.sort((a,b)=>a[0]-b[0]);const merged=[];for(const row of rows){const last=merged.at(-1);if(last&&date(last[0])===date(row[0])&&row[0]<=last[1])last[1]=Math.max(last[1],row[1]);else merged.push(row);}
 const relevant=merged.filter(([s,e])=>e>=from&&s<=to),next=merged.find(([s])=>s>to);if(next)relevant.push(next);return relevant;
}
function continuesAt(r,at){const d=new Date(at+kst),weekday=(d.getUTCDay()+6)%7,minute=d.getUTCHours()*60+d.getUTCMinutes();return (r.schedule.mode==='weekly'||date(at)>=r.schedule.startDate&&date(at)<=r.schedule.endDate)&&r.windows.some(w=>w.day===weekday&&w.startMinute<=minute&&minute<w.endMinute);}
/** Local, identity-only outbox. No credentials, ad writes or transport. */
function createScheduleOccurrenceJournal({root,now=Date.now,campaignOnly=false}={}){
 const activatedAtMs=now();
 let queue=Promise.resolve();const serial=fn=>{const task=queue.then(fn,fn);queue=task.catch(()=>{});return task;};
 async function file(r,parts){const dir=await directory(path.join(root,r.actorId,'업체-'+r.scope.connectionId,'실행기록','광고회차',...parts.slice(0,-1)));const target=path.join(dir,parts.at(-1));try{const stat=await fs.lstat(target);if(!stat.isFile()||stat.isSymbolicLink())throw Error('unsafe_occurrence_file');}catch(e){if(e.code!=='ENOENT')throw e;}return target;}
 async function read(target){try{const stat=await fs.stat(target);if(stat.size>65536)throw Error('occurrence_too_large');return JSON.parse(await fs.readFile(target,'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
 async function write(target,value){const tmp=target+'.'+randomUUID()+'.tmp';let handle;try{handle=await fs.open(tmp,'wx',0o600);await handle.writeFile(JSON.stringify(value,null,2)+'\n');await handle.sync();await handle.close();handle=null;await fs.rename(tmp,target);}finally{await handle?.close();await fs.unlink(tmp).catch(()=>{});}}
 async function heartbeat(r,at){const target=await file(r,['상태.json']),previous=await read(target);if(!previous||previous.observedAtMs<=at)await write(target,{schemaVersion:1,actorId:r.actorId,connectionId:r.scope.connectionId,observedAtMs:at});}
 async function update(r,provider,at){
  const marker=await file(r,['등록-'+r.armId+'.json']),old=await read(marker);
  if(old&&(old.actorId!==r.actorId||old.connectionId!==r.scope.connectionId||old.armId!==r.armId))throw Error('occurrence_scope_mismatch');
  if(old?.terminal===true&&(['hold','disarmed'].includes(r.phase)||old.tracked===false)){await heartbeat(r,at);return;}
  const inactive=['hold','disarmed'].includes(r.phase);
  const budgetEnded=r.phase==='disarmed'&&r.reason==='daily_budget_reached';
  // Installing the recorder must not turn old cancelled/held registrations
  // into new failures. Also retire markers produced by the previous recorder.
  if(inactive&&!budgetEnded&&((!old&&r.armedAtMs<activatedAtMs)||(old&&!Object.hasOwn(old,'tracked')&&r.updatedAtMs<old.activatedAtMs))){
   await write(marker,{schemaVersion:1,actorId:r.actorId,connectionId:r.scope.connectionId,armId:r.armId,activatedAtMs:old?.activatedAtMs??at,observedAtMs:at,terminal:true,tracked:false});await heartbeat(r,at);return;
  }
  const baseline=old?.activatedAtMs??at,from=Math.max(r.armedAtMs,baseline,(old?.observedAtMs??at)-day,at-31*day);
  // A recovered OFF observation can confirm only its nearest ended window;
  // it cannot retroactively prove every window crossed while the app was off.
  const confirmedWindow=windowsBetween(r,r.updatedAtMs-day,r.updatedAtMs).filter(([,end])=>end<=r.updatedAtMs).at(-1);
  let gapRecorded=false;
  const candidates=windowsBetween(r,from,at);
  const current=candidates.find(([start,end])=>start<=at&&at<end)??candidates.filter(([start])=>start<=at).at(-1)??candidates[0];
  const budgetWindow=budgetEnded&&windowsBetween(r,r.lastBoundaryAtMs-day,r.lastBoundaryAtMs)
   .filter(([start])=>start<=r.lastBoundaryAtMs).at(-1);
  const relevant=budgetEnded?(budgetWindow?[budgetWindow]:[]):inactive?(current?[current]:[]):candidates;
  for(const [start,end] of relevant){
   if(end<=baseline||end<=r.armedAtMs)continue;
   const occurrenceId=digest([r.actorId,r.scope,r.armId,r.profileId,r.profileRevision,start,end]);
   const target=await file(r,[date(start),occurrenceId+'.json']);let value=await read(target);
   if(value&&(value.id!==occurrenceId||value.actorId!==r.actorId||value.armId!==r.armId))throw Error('occurrence_scope_mismatch');
   const previousValue=JSON.stringify(value);
   value??={schemaVersion:1,kind:'schedule_occurrence',id:occurrenceId,actorId:r.actorId,connectionId:r.scope.connectionId,...r.scope,armId:r.armId,profileId:r.profileId,profileRevision:r.profileRevision,endAction:r.schedule.endAction,scheduledStartAtMs:start,scheduledEndAtMs:end,createdAtMs:at,observedAtMs:at,phase:'waiting',events:[]};
   const add=(type,stage,reason=null,evidence=null,eventAtMs=at)=>{const id=digest([occurrenceId,type,stage,reason]);if(!value.events.some(e=>e.id===id))value.events.push({id,type,stage,reason,evidence,eventAtMs});};
   const started=()=>value.events.some(e=>e.type==='started'),ended=()=>value.events.some(e=>e.type==='ended');
   if(!gapRecorded&&old&&at-old.observedAtMs>31*day&&end>at){add('failed','schedule','observation_gap');gapRecorded=true;}
   if(budgetEnded){
    if(!ended()){
     // Confirmed switch reads are sufficient to report the real shutdown,
     // even if the web monitor missed the earlier start.
     add('ended','end','daily_budget_reached','campaign_group_ad_off_confirmed',Math.max(value.createdAtMs,r.updatedAtMs));
     value.phase='ended';
    }
   }else if(start<=at&&at<end){
    if(provider!==undefined&&r.phase==='running'){
     if(provider?.servingEligible===true){add('started','start',null,'provider_eligible_and_bid_running');value.phase='running';}
     else {const reason=provider?.servingEligible===false?'ad_not_eligible':'advertising_state_unverified';add('failed',started()?'runtime':'start',reason,typeof provider?.adStatus==='string'&&/^[A-Z_]{1,80}$/.test(provider.adStatus)?provider.adStatus:null);value.phase='attention';}
    }
    if(['hold','disarmed'].includes(r.phase)){const cancelled=r.phase==='disarmed'&&['manual_disarmed','superseded'].includes(r.reason);add(cancelled?'cancelled':'failed',started()?'runtime':'start',r.reason??'unavailable');value.phase=cancelled?'cancelled':'attention';}
   }else if(at>=end){
    const continuous=continuesAt(r,end);
    if(continuous&&started()&&r.phase==='running'&&provider?.servingEligible===true&&at-end<=180000){add('ended','end',null,'continuing_ad_unchanged');value.phase='ended';}
    else if((r.phase==='off_confirmed'||r.phase==='bid_stopped'&&r.schedule.endAction==='bid_only')&&r.updatedAtMs>=end&&confirmedWindow?.[0]===start&&confirmedWindow?.[1]===end){
     if(started()){add('ended','end',null,r.schedule.endAction==='bid_only'?'bid_stopped_ad_unchanged':campaignOnly?'campaign_off_confirmed':'group_off_confirmed');value.phase='ended';}
     else{add('failed','end',r.schedule.endAction==='bid_only'?'start_unconfirmed_bid_stopped':'start_unconfirmed_off_confirmed');value.phase='attention';}
    }
    else if(!ended()&&(at>=end+(continuous?180000:90000)||['hold','disarmed'].includes(r.phase))){add('failed','end',r.reason??(continuous?'boundary_unverified':'end_unconfirmed'));value.phase='attention';}
    if(!started()&&!value.events.some(e=>e.stage==='start'))add('failed','start','missed_start');
   }else if(['hold','disarmed'].includes(r.phase)){
    add(r.reason==='manual_disarmed'||r.reason==='superseded'?'cancelled':'failed','schedule',r.reason??'unavailable');value.phase=r.phase==='disarmed'?'cancelled':'attention';
   }
   if(value.events.length>100)throw Error('occurrence_event_limit');if(JSON.stringify(value)!==previousValue){value.observedAtMs=at;await write(target,value);}
  }
  await write(marker,{schemaVersion:1,actorId:r.actorId,connectionId:r.scope.connectionId,armId:r.armId,activatedAtMs:baseline,observedAtMs:at,terminal:inactive,tracked:true});
  await heartbeat(r,at);
 }
 return Object.freeze({observe:(records,at=now())=>serial(async()=>{for(const r of records)await update(r,undefined,at);}),provider:(r,g)=>serial(()=>update(r,g,now())),
  recovery:(r,step,reason)=>serial(async()=>{
   if(!['progress','resolved'].includes(step))throw Error('invalid_recovery_step');
   const at=now(),windows=windowsBetween(r,at-day,at),window=windows.find(([start,end])=>start<=at&&at<end)??windows.filter(([,end])=>end<=at).at(-1)??windows[0];if(!window)return;
   const [start,end]=window,id=digest([r.actorId,r.scope,r.armId,r.profileId,r.profileRevision,start,end]);
   const target=await file(r,[date(start),id+'.json']),value=await read(target);if(!value||value.armId!==r.armId)return;
   const eventId=digest([id,'recovery',step,r.sessionId]);
   if(!value.events.some(e=>e.id===eventId)){if(value.events.length>=100)throw Error('occurrence_event_limit');value.events.push({id:eventId,type:'failed',stage:'runtime',reason,evidence:step==='progress'?'recovery_progress':'recovery_resolved',eventAtMs:at});value.observedAtMs=at;await write(target,value);}
   await heartbeat(r,at);
  }),
  observeBidOnly:({actorId,connectionId,profiles,products,observedAtMs:at})=>serial(async()=>{
   for(const p of profiles.filter(p=>p.selected&&p.schedule.endAction==='bid_only')){
    const product=products.find(x=>x.productId===p.productId),s=product?.execution;
    const scope={connectionId,campaignId:p.campaignId,groupId:p.groupId,productId:p.productId};
    const seed={actorId,scope},target=await file(seed,['입찰예약-'+p.id+'.json']),prior=await read(target);
    if(prior&&(prior.actorId!==actorId||prior.scope.connectionId!==connectionId||prior.profileId!==p.id))throw Error('occurrence_scope_mismatch');
    if(!prior&&s?.running!==true)continue;
    let r=prior;
    if(!r||r.phase==='disarmed'&&s?.running===true||r.profileRevision!==p.revision){
     if(r&&r.phase!=='disarmed')await update({...r,phase:'disarmed',reason:'profile_changed',updatedAtMs:at},undefined,at);
     r={actorId,scope,armId:digest([p.id,p.revision,at]).slice(0,32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5'),profileId:p.id,profileRevision:p.revision,armedAtMs:at,updatedAtMs:at,windows:p.settings.windows,schedule:p.schedule,phase:'running',reason:null};
    }
    r={...r,updatedAtMs:at,phase:!s?'hold':s.running===false?'disarmed':s.blockReason==='outside_window'&&s.inFlight===false?'bid_stopped':'running',reason:!s?'control_unavailable':s.running===false?'manual_disarmed':null};
    await update(r,undefined,at);
    if(r.phase==='running')await update(r,product?.advertising?{servingEligible:product.advertising.state==='ON_AIR',adStatus:product.advertising.reason}:null,at);
    await write(target,r);
   }
  })});
}
module.exports={createScheduleOccurrenceJournal,windowsBetween};
