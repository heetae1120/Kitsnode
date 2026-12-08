import {ProductAdvertisingMonitor,type MonitoredProduct} from './product-advertising-monitor';
import type {GroupAdvertisingApi} from './group-advertising-panel';
import type {ExposureObservationsApi} from './exposure-observations-panel';
import type {ProfileExecutionApi} from './profile-execution-panel';
import {automationRunningLabel,operationScheduleLabel,validScheduleDisplay,type ScheduleDisplay,useAutomationLabelClock} from './automation-running-label';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {validProductSettings,type ProductSettings} from '../../src/components/agency/autobid-product-settings-panel';

export type PortfolioApi={list:(input:{connectionId:string})=>Promise<unknown>};
type Identity={actorId:string;sessionId:string};
type Item={schedule?:ScheduleDisplay;campaignId?:string|null;groupId?:string|null;advertising?:{state:'ON_AIR'|'OFF_AIR'|'CHECK_REQUIRED';reason:string;observedAtMs:number};productId:string;name:string;campaignName:string;groupName:string;currentBid:number|null;providerStatus:string|null;draft:ProductSettings|null;state:{running:boolean;inFlight:boolean;blockReason:string;stopReason:string|null;spendWon:number|null;dailyBudgetWon:number|null;observedAtMs:number|null;settings:Omit<ProductSettings,'dailyBudget'>|null}|null};
type Snapshot={items:Item[];unavailableProducts:string[];observedAtMs:number};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const money=(x:number|null|undefined)=>x==null?'확인 불가':`${x.toLocaleString('ko-KR')}원`;
const reasons:Record<string,string>={none:'대기',not_configured:'실행 설정 전',execution_disabled:'실행 비활성',permission_required:'권한 확인 필요',target_unverified:'대상 확인 필요',approval_required:'설정 승인 필요',agreement_required:'운영 동의 필요',budget_unavailable:'광고비 확인 필요',budget_reached:'예산 도달',unresolved_attempt:'입찰 요청 확인 필요',already_running:'실행 중',authority_changed:'권한 변경',daily_budget_reached:'예산 도달',admin_stopped:'관리자 중지',review_required:'검토 필요',other:'중지'};
const clock=(n:number)=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
function parse(value:unknown,identity:Identity,connectionId:string):Snapshot|null{
 if(!object(value)||value.status!=='ready'||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId||value.connectionId!==connectionId||!Array.isArray(value.items)||value.items.length>1000||!Array.isArray(value.unavailableProducts)||!Number.isSafeInteger(value.observedAtMs))return null;
 const ids=new Set();
 for(const item of value.items){
  if(!object(item)||typeof item.productId!=='string'||!/^nad-[A-Za-z0-9-]{1,100}$/.test(item.productId)||ids.has(item.productId)||!['name','campaignName','groupName'].every(k=>typeof item[k]==='string')||!(item.currentBid===null||Number.isSafeInteger(item.currentBid)&&Number(item.currentBid)>=0)||!(item.draft===null||validProductSettings(item.draft)))return null;
  if(item.state!==null&&(!object(item.state)||typeof item.state.running!=='boolean'||typeof item.state.inFlight!=='boolean'||typeof item.state.blockReason!=='string'))return null;
  if(item.schedule!==undefined&&!validScheduleDisplay(item.schedule,Date.now()))return null;
  ids.add(item.productId);
 }
 return value as unknown as Snapshot;
}
/** This component is keyed by actor/session/connection. Account switches unmount
 * dialogs and discard every pending response, including A → B → A switches. */
export function RegisteredProducts({identity,connectionId,advertiserName,api,session,reportMode=false,dashboardMode=false,onOpenProduct,groupAdvertising,exposureObservations,initialMonitoringTarget,onMonitoringClosed}:{identity:Identity;connectionId:string;advertiserName:string;api?:PortfolioApi;profileExecution?:ProfileExecutionApi;session:{status:()=>Promise<unknown>};reportMode?:boolean;dashboardMode?:boolean;groupAdvertising?:GroupAdvertisingApi;exposureObservations?:ExposureObservationsApi;initialMonitoringTarget?:MonitoredProduct|null;onMonitoringClosed?:()=>void;onOpenProduct?:(target:{campaignId:string;groupId:string;productId:string;productName?:string;campaignName?:string;groupName?:string})=>void}){
 const [open,setOpen]=useState(false),[snapshot,setSnapshot]=useState<Snapshot|null>(null),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false),[refresh,setRefresh]=useState(0),[failureMessage,setFailureMessage]=useState('현황을 확인하지 못했습니다.');
 const [monitorTarget,setMonitorTarget]=useState<MonitoredProduct|null>(null),monitorTrigger=useRef<HTMLButtonElement|null>(null);
 const validTarget=(value:MonitoredProduct)=>/^cmp-[A-Za-z0-9-]{1,100}$/.test(value.campaignId)&&/^grp-[A-Za-z0-9-]{1,100}$/.test(value.groupId)&&/^nad-[A-Za-z0-9-]{1,100}$/.test(value.productId);
 useEffect(()=>{if(initialMonitoringTarget&&validTarget(initialMonitoringTarget)){monitorTrigger.current=null;setMonitorTarget(initialMonitoringTarget);}},[initialMonitoringTarget?.campaignId,initialMonitoringTarget?.groupId,initialMonitoringTarget?.productId]);
 const targetOf=(item:Item):MonitoredProduct|null=>{const target={campaignId:item.campaignId??'',groupId:item.groupId??'',productId:item.productId,productName:item.name,campaignName:item.campaignName,groupName:item.groupName};return validTarget(target)?target:null;};
 const dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement>(null);
 const activeView=open||reportMode||dashboardMode;
 useAutomationLabelClock();
 const labelNow=Date.now();
 useEffect(()=>{
  if(!activeView||!api)return;
  let active=true,busy=false;
  const timeout=45000;
  const authorized=async()=>{const s=await session.status();return object(s)&&s.status==='authenticated'&&s.actorId===identity.actorId&&s.sessionId===identity.sessionId;};
  const load=async()=>{
   if(busy)return;busy=true;setBusy(true);setFailed(false);
   try{if(!await authorized())throw Error();if(!active)return;let deadline:ReturnType<typeof setTimeout>|undefined;let value:unknown;try{value=await Promise.race([api.list({connectionId}),new Promise((_,reject)=>{deadline=setTimeout(()=>reject(Error('timeout')),timeout);})]);}finally{clearTimeout(deadline);}if(object(value)&&value.status==='unavailable'&&value.reason==='timeout')throw Error('timeout');if(!active)return;const result=parse(value,identity,connectionId);if(!await authorized()||!result)throw Error();if(active)setSnapshot(result);}
   catch(error){if(active){setSnapshot(null);setFailed(true);setFailureMessage(error instanceof Error&&error.message==='timeout'?'현황 조회 시간이 초과됐습니다. 다시 조회해 주세요.':'현황을 확인하지 못했습니다. 다시 조회해 주세요.');}}
   finally{busy=false;if(active)setBusy(false);}
  };
  void load();const timer=setInterval(()=>{if(document.visibilityState==='visible')void load();},dashboardMode?15000:60000);
  return()=>{active=false;clearInterval(timer);};
 },[activeView,api,session,identity.actorId,identity.sessionId,connectionId,refresh,dashboardMode]);
 useEffect(()=>{if(open)dialog.current?.showModal();else if(dialog.current?.open)dialog.current.close();},[open]);
 const close=()=>{setOpen(false);trigger.current?.focus();};
 const providerStatus:Record<string,string>={ELIGIBLE:'집행 가능',PAUSED:'일시 중지',DELETED:'삭제',LIMITED:'노출 제한',PENDING:'검토 중'};
 const table=<>
  <div className="portfolio-toolbar"><p>{advertiserName} · 등록 품목 {snapshot?.items.length??'—'}개</p><button type="button" disabled={busy||!api} onClick={()=>setRefresh(n=>n+1)}>새로고침</button></div>
  <p className="scope-note">60초마다 갱신합니다. 광고 ON은 집행 가능 상태이며 실제 노출 성공을 뜻하지 않습니다.</p>
  {busy?<p role="status">등록 품목을 확인하고 있습니다…</p>:failed?<p role="alert">조회에 실패했습니다. 연결 권한을 확인한 뒤 다시 조회해 주세요.</p>:!api?<p role="status">등록 품목 조회 기능이 연결되지 않았습니다.</p>:snapshot?<>
   <p className="scope-note">최근 조회: {new Date(snapshot.observedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})} · 한국 시간</p>
   <div className="report-table-wrap"><table className="portfolio-table"><thead><tr>{['품목 / 캠페인·그룹','저장 입찰 범위 / 예산','목표 순위 / 운영 시간','현재 입찰가','실행 상태','당일 광고비 / 실행 예산','설정 반영'].map(x=><th key={x} scope="col">{x}</th>)}</tr></thead><tbody>
   {snapshot.items.map(item=>{
    const s=item.state,d=item.draft;
    const matches=d&&s?.settings&&JSON.stringify({minBid:d.minBid,maxBid:d.maxBid,maxChange:d.maxChange,windows:d.windows})===JSON.stringify({minBid:s.settings.minBid,maxBid:s.settings.maxBid,maxChange:s.settings.maxChange,windows:s.settings.windows})&&d.dailyBudget===s.dailyBudgetWon;
    return <tr key={item.productId}><th scope="row">{item.name}<small>{item.campaignName} / {item.groupName}</small><small>{item.productId}</small></th>
     <td>{d?`${money(d.minBid)} ~ ${money(d.maxBid)}`:'저장 초안 없음'}<small>참고 예산 {money(d?.dailyBudget)}</small><small>1회 최대 변경 {money(d?.maxChange)}</small></td>
     <td>{(d?.windows??s?.settings?.windows??[]).map((w,i)=><div key={i}>{'월화수목금토일'[w.day]} {clock(w.startMinute)}~{clock(w.endMinute)}<small>PC {w.pcRank}위 · 모바일 {w.mobileRank}위 / 상한 {money(w.maxBid)}</small></div>)}</td>
     <td>{money(item.currentBid)}<small>실측 순위: 상품 관리에서 확인</small><small className={`advertising-air-state ${item.advertising?.state==='ON_AIR'?'is-on':item.advertising?.state==='OFF_AIR'?'is-off':'is-unknown'}`}>{item.advertising?.state==='ON_AIR'?'● 광고 ON · 집행 가능':item.advertising?.state==='OFF_AIR'?'● 광고 OFF · 집행 중지':'● 광고 상태 확인 필요'}</small><small>광고 상태: {item.providerStatus?(providerStatus[item.providerStatus]??item.providerStatus):'확인 불가'}</small></td>
     <td>{item.schedule?operationScheduleLabel(item.schedule,s,labelNow):!s?'확인 불가':s.inFlight||s.running?automationRunningLabel(s,labelNow):reasons[s.stopReason??s.blockReason]??'상태 확인 필요'}</td>
     <td>{money(s?.spendWon)} / {money(s?.dailyBudgetWon)}<small>광고비 수집 {s?.observedAtMs?new Date(s.observedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'확인 불가'}</small></td>
     <td>{matches?'실행 설정과 일치':d&&s?.settings?'초안과 실행 설정 다름':s?.settings?'실행 설정 있음':'실행 설정 전'}</td></tr>;
   })}</tbody></table></div>
   {snapshot.items.length===0?<p>조회된 상품 중 등록된 자동입찰 설정이 없습니다.</p>:null}
   <p className="scope-note">공급자 목록의 전체 포함 여부는 확인되지 않았습니다.{snapshot.unavailableProducts.length?` ${snapshot.unavailableProducts.length}개 품목은 설정을 확인하지 못했습니다.`:''} 상세 입찰 성공·실패 이력은 현재 조회 API가 제공하지 않아 표시하지 않습니다.</p>
  </>:null}
 </>;
 const activeItems=(snapshot?.items??[]).filter(item=>item.advertising?.state==='ON_AIR'&&item.state?.running===true&&(!item.schedule||item.schedule.phase==='running'));
 const waitingItems=(snapshot?.items??[]).filter(item=>item.schedule?.phase==='off_confirmed');
 const attentionItems=(snapshot?.items??[]).filter(item=>item.advertising?.state==='CHECK_REQUIRED'||item.state===null||item.schedule?.phase==='hold');
 const spendKnown=!!snapshot&&snapshot.items.length>0&&snapshot.items.every(item=>item.state?.spendWon!=null);
 const monitoredItem=snapshot?.items.find(item=>item.productId===monitorTarget?.productId&&item.campaignId===monitorTarget?.campaignId&&item.groupId===monitorTarget?.groupId);
 const dashboard=dashboardMode?<>
  <dl className="advertiser-summary"><div><dt> 연결 상태</dt><dd>{failed?'조회 확인 필요':snapshot?'연결됨':busy?'확인 중':'확인 필요'}</dd></div><div><dt>운영 중 광고</dt><dd>{snapshot?`${activeItems.length}개`:'—'}</dd></div><div><dt>입찰 조정 ON</dt><dd>{snapshot&&snapshot.items.every(item=>item.state!==null)?`${snapshot.items.filter(item=>item.state?.running).length}개`:'—'}</dd></div><div><dt>예약 대기</dt><dd>{snapshot&&snapshot.items.every(item=>item.schedule!==undefined)?`${waitingItems.length}개`:'확인 필요'}</dd></div><div><dt>등록 설정 당일 광고비</dt><dd>{spendKnown?money(snapshot!.items.reduce((total,item)=>total+(item.state?.spendWon??0),0)):'—'}</dd></div></dl>
  <div className="portfolio-toolbar"><p>운영 중·예약 대기·중지된 등록 상품을 함께 표시합니다.</p><button type="button" disabled={busy||!api} onClick={()=>setRefresh(n=>n+1)}>현황 새로고침</button></div>
  {busy?<p role="status">현황 조회 중…</p>:failed?<p role="alert">{failureMessage}<button type="button" onClick={()=>setRefresh(n=>n+1)}>다시 조회</button></p>:null}
  {snapshot?<>
   {snapshot.items.length===0&&<div className="empty-operation"><h4>등록된 광고 운영 설정이 없습니다.</h4><p>상품을 선택하고 운영 조건과 시간표를 저장해 주세요.</p><button type="button" className="primary-action" onClick={()=>document.querySelector<HTMLButtonElement>('button[data-section="bidding"]')?.click()}>자동입찰 설정으로 이동</button></div>}
   {attentionItems.length>0&&<p role="alert">{attentionItems.length}개 설정은 운영 상태를 확인해야 합니다. 상품의 광고 상태·기록에서 확인해 주세요.</p>}
   <div className="advertiser-group-cards">{snapshot.items.map(item=>{const target=targetOf(item);return <article key={item.productId}>
    <div className="profile-heading"><strong>{item.groupName}</strong><span className={`advertising-air-state ${item.advertising?.state==='ON_AIR'?'is-on':item.advertising?.state==='OFF_AIR'?'is-off':'is-unknown'}`}>{item.advertising?.state==='ON_AIR'?'● 광고 ON · 집행 가능':item.advertising?.state==='OFF_AIR'?'● 광고 OFF · 집행 중지':'● 광고 상태 확인 필요'}</span></div>
    <h4>{item.name}</h4><p>{item.campaignName} / {item.groupName}</p>{item.schedule&&<p>적용 설정: {item.schedule.profileName}</p>}
    <p>{operationScheduleLabel(item.schedule,item.state,labelNow)} · 입찰가 {money(item.currentBid)}</p>
    <p>입찰 조정: {automationRunningLabel(item.state,labelNow)}</p>
    <p className="scope-note">운영 시간: {(item.state?.settings?.windows??item.draft?.windows??[]).map(w=>`${'월화수목금토일'[w.day]} ${clock(w.startMinute)}~${clock(w.endMinute)}`).join(' / ')||'저장 시간표 확인 필요'}</p>
    {item.advertising?.reason==='CAMPAIGN_ENDED'&&<p>캠페인 집행 기간 종료</p>}{['CAMPAIGN_LIMITED_BY_BUDGET','GROUP_LIMITED_BY_BUDGET'].includes(item.advertising?.reason??'')&&<p>예산 소진으로 중단</p>}
    <div className="operation-card-actions"><button type="button" disabled={!target} onClick={event=>{if(target){monitorTrigger.current=event.currentTarget;setMonitorTarget(target);}}}>광고 상태·기록</button>{onOpenProduct&&<button type="button" disabled={!target} onClick={()=>{if(target)onOpenProduct(target);}}>운영 설정</button>}</div>
   </article>;})}</div><p className="scope-note">15초마다 현황 갱신 · 최근 조회 {new Date(snapshot.observedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})} · 한국 시간</p>
  </>:null}
  {monitorTarget&&<ProductAdvertisingMonitor key={[identity.actorId,identity.sessionId,connectionId,monitorTarget.campaignId,monitorTarget.groupId,monitorTarget.productId].join(':')} identity={identity} connectionId={connectionId} target={monitorTarget} schedule={monitoredItem?.schedule} automationState={monitoredItem?.state} groupAdvertising={groupAdvertising} exposureObservations={exposureObservations} onClose={()=>{setMonitorTarget(null);onMonitoringClosed?.();if(monitorTrigger.current?.isConnected)monitorTrigger.current.focus();}} onOpenSettings={onOpenProduct?()=>onOpenProduct(monitorTarget):undefined}/>}
 </>:null;
 return <section className={reportMode?'portfolio-report':dashboardMode?'portfolio-dashboard':'portfolio-launcher'} aria-label="등록 품목 현황">
  <div className="portfolio-toolbar"><h3>{dashboardMode?'상품별 광고 운영 현황':'상품별 운영 현황'}</h3>{!dashboardMode&&<button ref={trigger} type="button" onClick={()=>setOpen(true)}>등록 품목 전체 보기</button>}</div>
  {dashboardMode?dashboard:reportMode?table:null}
  {createPortal(<dialog ref={dialog} className="portfolio-dialog" aria-labelledby="portfolio-title" onCancel={close} onClose={()=>setOpen(false)}><div className="portfolio-toolbar"><h2 id="portfolio-title">{advertiserName} · 등록 품목</h2><button type="button" onClick={close}>닫기</button></div>{open?table:null}</dialog>,document.body)}
 </section>;
}
