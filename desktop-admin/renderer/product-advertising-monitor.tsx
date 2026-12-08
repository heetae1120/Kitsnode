import {advertisingScheduleReasonLabel} from './profile-execution-panel';
import {operationScheduleLabel,type ScheduleDisplay,useAutomationLabelClock} from './automation-running-label';
import {useEffect,useRef,useState} from 'react';
import {GroupAdvertisingPanel,type GroupAdvertisingApi} from './group-advertising-panel';
import {ExposureObservationsPanel,type ExposureObservationsApi} from './exposure-observations-panel';
export type MonitoredProduct={campaignId:string;groupId:string;productId:string;productName?:string;campaignName?:string;groupName?:string};

/** Mounted only for the explicitly selected dashboard product. Reads are fenced
 * by identity and full scope inside each panel; closing unmounts their timers. */
export function ProductAdvertisingMonitor({identity,connectionId,target,schedule,automationState,groupAdvertising,exposureObservations,onClose,onOpenSettings}:{identity:{actorId:string;sessionId:string};connectionId:string;target:MonitoredProduct;schedule?:ScheduleDisplay;automationState?:unknown;groupAdvertising?:GroupAdvertisingApi;exposureObservations?:ExposureObservationsApi;onClose:()=>void;onOpenSettings?:()=>void}){
 useAutomationLabelClock();
 const now=Date.now();
 const [recordsOpen,setRecordsOpen]=useState(false),panel=useRef<HTMLElement>(null);
 useEffect(()=>{panel.current?.scrollIntoView({block:'start'});panel.current?.focus({preventScroll:true});},[]);
 return <section ref={panel} tabIndex={-1} className="product-advertising-monitor" aria-label="선택 상품 광고 상태와 기록">
  <div className="profile-heading"><div><h3>광고 상태·기록</h3><p>{target.productName??target.productId} · {target.campaignName??target.campaignId} / {target.groupName??target.groupId}</p></div><button type="button" onClick={onClose}>상세 닫기</button></div>
  <section aria-label="예약 운영 상태"><h4>예약 운영 상태</h4><p>{schedule?operationScheduleLabel(schedule,automationState,now):'현재 예약 등록 상태를 확인하지 못했습니다. 운영 현황을 새로고침해 주세요.'}</p>{schedule?.reason&&<p>{advertisingScheduleReasonLabel(schedule.reason)}</p>}{schedule&&<p className="scope-note">예약 기록 확인 {new Date(schedule.updatedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}</p>}</section>
  {!groupAdvertising&&<p role="status">광고 상태 조회 기능이 연결되지 않았습니다.</p>}
  <GroupAdvertisingPanel api={groupAdvertising} identity={identity} connectionId={connectionId} {...target} allowControl={false}/>
  <details open={recordsOpen} onToggle={event=>setRecordsOpen(event.currentTarget.open)}><summary>상세 기록 · 첫 광고 노출</summary>{recordsOpen&&<ExposureObservationsPanel expanded api={exposureObservations} identity={identity} scope={{connectionId,campaignId:target.campaignId,groupId:target.groupId,productId:target.productId}}/>}</details>
  <p className="scope-note">예약·자동입찰의 시작과 중지, 광고 스위치 수동 변경은 해당 상품의 운영 설정에서 진행하세요.</p>
  {onOpenSettings&&<button type="button" onClick={onOpenSettings}>이 상품 운영 설정</button>}
 </section>;
}
