'use strict';
const {validAdvertisingScheduleRecord}=require('./advertising-schedule-host.cjs');
const HOUR=3600000,DAY=24*HOUR,KST=9*HOUR;
const scheduledNote='예약 등록 기록과 겹치는 시간만 표시합니다. 실제 광고 노출을 입증하는 기록은 아닙니다. 분 단위 경계는 해당 1시간 전체 통계가 포함됩니다. 일별 전체 실적은 예약 시간 실적으로 환산하지 않습니다.';
function scheduledReportSlots({records,actorId,connectionId,productId,report}){
 if(!Array.isArray(records)||records.length>1000)throw Error('schedule_unavailable');
 const relevant=records.filter(r=>validAdvertisingScheduleRecord(r)&&r.actorId===actorId&&r.scope.connectionId===connectionId&&r.scope.productId===productId);
 // A later registration in the same group supersedes the previous timetable.
 const intervals=[];
 for(const r of relevant){
  const next=records.filter(n=>validAdvertisingScheduleRecord(n)&&n.actorId===actorId&&n.scope.connectionId===connectionId&&n.scope.groupId===r.scope.groupId&&n.armedAtMs>r.armedAtMs).reduce((end,n)=>Math.min(end,n.armedAtMs),report.generatedAtMs);
  const end=Math.min(next,['disarmed','hold'].includes(r.phase)?r.updatedAtMs:report.generatedAtMs);
  for(let base=Date.parse(report.metrics.since+'T00:00:00Z')-KST;base<=Date.parse(report.metrics.until+'T00:00:00Z')-KST;base+=DAY){
   const d=new Date(base+KST),date=d.toISOString().slice(0,10),day=(d.getUTCDay()+6)%7;
   if(r.schedule.mode==='dated'&&(date<r.schedule.startDate||date>r.schedule.endDate))continue;
   for(const w of r.windows)if(w.day===day){const start=Math.max(base+w.startMinute*60000,r.armedAtMs),until=Math.min(base+w.endMinute*60000,end);if(start<until)intervals.push([start,until]);}
  }
 }
 return report.metrics.slots.filter(slot=>{const start=Date.parse(slot.date+'T00:00:00Z')-KST+slot.hour*HOUR;return intervals.some(([a,b])=>a<start+HOUR&&b>start);}).map(slot=>({...slot}));
}
function summarizeScheduledSlots(slots){
 const sum=key=>slots.length&&slots.every(s=>s.observed&&s[key]!==null)?slots.reduce((n,s)=>n+s[key],0):null;
 const safe=x=>x!==null&&Number.isFinite(x)&&x<=Number.MAX_SAFE_INTEGER?x:null;
 const cost=safe(sum('cost')),purchaseRevenue=safe(sum('purchaseRevenue'));
 return {expectedHours:slots.length,observedHours:slots.filter(s=>s.observed).length,cost,purchaseRevenue,roas:cost>0&&purchaseRevenue!==null?safe(purchaseRevenue/cost*100):null};
}
module.exports={scheduledReportSlots,summarizeScheduledSlots,scheduledNote};
