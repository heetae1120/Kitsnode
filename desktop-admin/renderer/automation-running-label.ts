import {useEffect,useState} from 'react';
import {validTimeWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';

const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
/** Display only: an enabled rule inside its window is not proof of a bid or impression. */
export function automationRunningLabel(state:unknown,nowMs:number):string{
 if(!object(state)||typeof state.running!=='boolean'||typeof state.inFlight!=='boolean')return '상태 확인 필요';
 if(state.inFlight)return '처리 중';
 if(!state.running)return '중지';
 const settings=state.settings;
 if(!object(settings)||typeof settings.minBid!=='number'||typeof settings.maxBid!=='number'||!validTimeWindows(settings.windows,settings.minBid,settings.maxBid)||!Number.isSafeInteger(nowMs)||nowMs<0||nowMs>8640000000000000-32400000)return '상태 확인 필요';
 // Same validated weekly contract as bid calculation: Monday=0, UTC+09,
 // start inclusive and end exclusive. No local-machine timezone is used.
 const local=new Date(nowMs+32400000),day=(local.getUTCDay()+6)%7,minute=local.getUTCHours()*60+local.getUTCMinutes();
 const windows=settings.windows as {day:number;startMinute:number;endMinute:number}[];
 return windows.some(w=>w.day===day&&w.startMinute<=minute&&minute<w.endMinute)?'실행 중':'예약 대기';
}

/** Refresh labels at minute boundaries without adding provider/status requests. */
export function useAutomationLabelClock(now:()=>number=Date.now):number{
 const [time,setTime]=useState(now);
 useEffect(()=>{let timer:ReturnType<typeof setTimeout>,active=true;const arm=()=>{const current=now();if(Number.isSafeInteger(current)){setTime(current);timer=setTimeout(()=>{if(active)arm();},60000-current%60000+1);}};arm();return()=>{active=false;clearTimeout(timer);};},[now]);
 return time;
}

/** Local authenticated schedule metadata is separate from stopped bid execution. */
export type ScheduleDisplay={profileId:string;profileRevision:number;profileName:string;phase:string;reason:string|null;updatedAtMs:number;nextStartAtMs:number|null};
export function validScheduleDisplay(value:unknown,nowMs:number):value is ScheduleDisplay{
 if(!object(value))return false;
 return Object.keys(value).length===7&&typeof value.profileId==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value.profileId)&&Number.isSafeInteger(value.profileRevision)&&Number(value.profileRevision)>0&&typeof value.profileName==='string'&&value.profileName.length>0&&value.profileName.length<=120&&typeof value.phase==='string'&&['completed','unregistered','initializing','bootstrap_stopped','running','stop_sending','stopped','off_sending','off_confirmed','campaign_on_sending','on_sending','on_confirmed','resume_sending','disarmed','hold'].includes(value.phase)&&(value.reason===null||typeof value.reason==='string'&&/^[a-z_]{1,60}$/.test(value.reason))&&Number.isSafeInteger(value.updatedAtMs)&&Number(value.updatedAtMs)>=0&&Number(value.updatedAtMs)<=nowMs&&(value.nextStartAtMs===null||Number.isSafeInteger(value.nextStartAtMs)&&Number(value.nextStartAtMs)>=0);
}
export function operationScheduleLabel(schedule:unknown,state:unknown,nowMs:number):string{
 if(!validScheduleDisplay(schedule,nowMs))return automationRunningLabel(state,nowMs)+' · 예약 상태 미확인';
 if(schedule.phase==='completed')return '기간 종료';
 if(schedule.phase==='off_confirmed'){
  if(schedule.nextStartAtMs===null)return '예약 켜짐 · 다음 일정 없음';
  if(schedule.nextStartAtMs<=nowMs)return '예약 켜짐 · 시작 처리 확인 필요';
  const when=new Date(schedule.nextStartAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
  return `예약 켜짐 · ${when} 시작 예정`;
 }
 if(schedule.phase==='running')return '운영 켜짐 · '+automationRunningLabel(state,nowMs);
 if(schedule.phase==='hold')return '예약 확인 필요';
 if(schedule.phase==='disarmed'||schedule.phase==='unregistered')return '예약 꺼짐';
 return '예약 켜짐 · 전환 처리 중';
}
