'use strict';
const {validAdvertisingScheduleRecord,advertisingScheduleProfileFingerprint}=require('./advertising-schedule-host.cjs');
const keys=['connectionId','campaignId','groupId','productId'];
const dayMs=86400000,kst=32400000;
function nextProfileStart(profile,now){
 if(!Number.isSafeInteger(now)||!Array.isArray(profile?.settings?.windows))return null;
 let midnight=Date.parse(new Date(now+kst).toISOString().slice(0,10)+'T00:00:00Z')-kst;
 if(profile.schedule?.mode==='dated'){
  const first=Date.parse(profile.schedule.startDate+'T00:00:00Z')-kst;
  if(!Number.isFinite(first))return null;midnight=Math.max(midnight,first);
 }
 const starts=[];
 for(let n=0;n<8;n++){
  const base=midnight+n*dayMs,d=new Date(base+kst),date=d.toISOString().slice(0,10),day=(d.getUTCDay()+6)%7;
  if(profile.schedule?.mode==='dated'&&(date<profile.schedule.startDate||date>profile.schedule.endDate))continue;
  for(const w of profile.settings.windows)if(w.day===day&&Number.isInteger(w.startMinute)&&w.startMinute>=0&&w.startMinute<1440){const start=base+w.startMinute*60000;if(start>now)starts.push(start);}
 }
 return starts.length?Math.min(...starts):null;
}
/** Read-only presentation. A saved timetable alone never proves an armed host. */
function portfolioSchedules({profiles,snapshot,session,connectionId,items,now=Date.now()}={}){
 if(profiles?.status!=='ready'||profiles.actorId!==session?.actorId||profiles.sessionId!==session?.sessionId||profiles.connectionId!==connectionId||!Array.isArray(profiles.items)||snapshot?.enabled!==true||snapshot.state!=='ready'||!Array.isArray(snapshot.records)||!Array.isArray(items))return null;
 const result=new Map();
 for(const item of items){
  const chosen=profiles.items.filter(p=>p.selected===true&&p.campaignId===item.campaignId&&p.groupId===item.groupId&&p.productId===item.productId);
  if(chosen.length!==1)continue;const p=chosen[0];
  if(typeof p.name!=='string'||!Number.isSafeInteger(p.revision)||p.revision<1||!Array.isArray(p.settings?.windows)||p.device!=='pc'||p.searchSurface!=='shopping'||p.schedule?.endAction!=='stop_ad')continue;
  const records=snapshot.records.filter(r=>validAdvertisingScheduleRecord(r)&&r.actorId===session.actorId&&keys.every(k=>r.scope[k]===(k==='connectionId'?connectionId:item[k]))).sort((a,b)=>b.armedAtMs-a.armedAtMs||b.updatedAtMs-a.updatedAtMs);
  const fingerprint=advertisingScheduleProfileFingerprint(p),latest=records[0];
  const matching=latest&&latest.profileId===p.id&&latest.profileRevision===p.revision&&latest.profileFingerprint===fingerprint?latest:undefined;
  // A changed selected profile is not proof that its previous local arm was
  // removed. Keep exact-scope active/held history visible as uncertainty.
  const changed=matching||latest?.phase==='disarmed'?undefined:latest;
  const r=matching??changed;let phase=changed?'hold':r?.phase??'unregistered',reason=changed?'profile_changed':r?.reason??null;
  if(latest?.phase==='disarmed'){phase=matching?'disarmed':'unregistered';reason=matching?latest.reason:null;}
  else if(r&&r.phase==='hold'&&item.state?.running===false&&item.state.inFlight===false&&item.state.stopReason==='admin_stopped'&&item.state.ruleId===r.ruleId&&item.state.controlVersion>r.controlVersion&&r.reason!=='write_result_unknown'&&item.state.blockReason!=='unresolved_attempt'){phase='disarmed';reason='manual_disarmed';}
  else if(r&&r.sessionId!==session.sessionId){phase='hold';reason='session_changed';}
  else if(r&&!['disarmed','hold'].includes(r.phase)&&(!item.state||item.state.ruleId!==r.ruleId||item.state.ruleVersion!==r.ruleVersion||item.state.controlVersion!==r.controlVersion)){phase='hold';reason='control_changed';}
  const updated=r?.updatedAtMs??Date.parse(p.updatedAt);
  if(!Number.isSafeInteger(updated)||updated<0||updated>now)continue;
  const ended=p.schedule.mode==='dated'&&new Date(now+kst).toISOString().slice(0,10)>p.schedule.endDate;
  if(ended&&!item.state?.running&&!item.state?.inFlight&&reason!=='write_result_unknown'&&item.state?.blockReason!=='unresolved_attempt'){phase='completed';reason='expired_schedule';}
  result.set(item.productId,{profileId:p.id,profileRevision:p.revision,phase,reason,updatedAtMs:updated,nextStartAtMs:['unregistered','disarmed','hold','completed'].includes(phase)?null:nextProfileStart(p,now),profileName:p.name});
 }
 return result;
}
module.exports={portfolioSchedules,nextProfileStart};
