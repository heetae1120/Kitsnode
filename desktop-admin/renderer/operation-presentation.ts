import {type ScheduleDisplay} from './automation-running-label';
type State={running:boolean;inFlight:boolean;stopReason?:string|null;blockReason:string;ruleId?:string|null}|null|undefined;
export type OperationStatus='running'|'waiting'|'attention'|'processing'|'stopped'|'completed'|'saved';
export function operationPresentation(schedule:ScheduleDisplay|undefined,state:State,advertising?:{state:string;observedAtMs?:number},now=Date.now()):{key:OperationStatus;label:string;next:string}{
 const next=schedule?.nextStartAtMs&&schedule.nextStartAtMs>now?new Date(schedule.nextStartAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',hour12:false}):'없음';
 const offConfirmed=advertising?.state==='OFF_AIR'&&Number.isSafeInteger(advertising.observedAtMs)&&advertising.observedAtMs!<=now&&!!schedule&&advertising.observedAtMs!>=schedule.updatedAtMs;
 if(state?.inFlight)return {key:'processing',label:'처리 결과 확인 중',next};
 if(!state)return {key:'attention',label:'운영 상태 조회 필요',next:'미확인'};
 if(state.blockReason==='unresolved_attempt')return {key:'attention',label:'입찰 요청 결과 확인 필요',next:'미확인'};
 if(schedule?.phase==='hold')return {key:'attention',label:schedule.reason==='session_changed'?'예약 재등록 필요':'운영 확인 필요',next:'등록 확인 필요'};
 if(schedule?.phase==='disarmed')return state.running?{key:'attention',label:'입찰 중지 확인 필요',next:'등록 확인 필요'}:{key:'stopped',label:'중지',next:'없음'};
 if(schedule?.phase==='completed')return !state.running&&offConfirmed?{key:'completed',label:'종료',next:'없음'}:{key:'attention',label:'광고 종료 확인 필요',next:'미확인'};
 if(schedule?.phase==='off_confirmed'){
  if(state.running||advertising?.state==='ON_AIR')return {key:'attention',label:'예약·광고 상태 확인 필요',next:'미확인'};
  if(schedule.nextStartAtMs!==null&&schedule.nextStartAtMs<=now)return {key:'attention',label:'예약 시작 확인 필요',next:'미확인'};
  return next==='없음'?offConfirmed?{key:'completed',label:'종료',next}:{key:'attention',label:'광고 종료 확인 필요',next:'미확인'}:{key:'waiting',label:'예약 시작 전',next};
 }
 if(schedule?.phase==='running')return state.running&&advertising?.state==='ON_AIR'?{key:'running',label:'광고 중',next:'현재 시간대 운영 중'}:{key:'attention',label:'광고·입찰 상태 확인 필요',next:'미확인'};
 if(schedule&&['campaign_on_sending','on_sending','on_confirmed','resume_sending'].includes(schedule.phase))return {key:'processing',label:'시작 중',next};
 if(schedule&&['stop_sending','stopped','off_sending'].includes(schedule.phase))return {key:'processing',label:'종료 확인 중',next};
 if(schedule&&schedule.phase!=='unregistered')return {key:'processing',label:'예약 등록 확인 중',next};
 if(state.running)return {key:'attention',label:'입찰·예약 연결 확인 필요',next:'등록 확인 필요'};
 if(state.stopReason)return {key:'stopped',label:'중지',next:'없음'};
 return {key:'saved',label:'저장됨 · 등록 전',next:'없음'};
}
