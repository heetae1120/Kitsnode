import {CampaignSavedSettings,type CampaignSavedProfile} from './campaign-saved-settings';
import {isAdvertisingProfile} from './saved-advertising-profiles';
import {GroupOperations} from './group-operations';
import type {CrossExclusionApi} from './cross-exclusion-panel';
import {operationPresentation} from './operation-presentation';
import type {AdvertisingProfilesApi} from './saved-advertising-profiles';
import type {ShoppingRankApi} from './shopping-rank-panel';
import type {AdvertisingScheduleApi} from './profile-execution-panel';
import type {CampaignAdvertisingApi} from './campaign-advertising-panel';
import type {CampaignBudgetApi} from './campaign-budget-panel';
import {ProductAdvertisingMonitor,type MonitoredProduct} from './product-advertising-monitor';
import type {GroupAdvertisingApi} from './group-advertising-panel';
import type {ExposureObservationsApi} from './exposure-observations-panel';
import type {ProfileExecutionApi} from './profile-execution-panel';
import {automationRunningLabel,operationScheduleLabel,validScheduleDisplay,type ScheduleDisplay,useAutomationLabelClock} from './automation-running-label';
import {useEffect,useRef,useState} from 'react';
import {reservationProductKey} from './batch-reservation';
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
export function RegisteredProducts({identity,connectionId,advertiserName,api,session,shoppingRank,advertisingProfiles,profileExecution,advertisingSchedule,crossExclusions,campaignAdvertising,campaignBudget,reportMode=false,dashboardMode=false,boardLayout=false,onRegister,onBatchReserve,onOpenProduct,onOpenProductHistory,groupAdvertising,exposureObservations,initialMonitoringTarget,onMonitoringClosed}:{identity:Identity;connectionId:string;advertiserName:string;api?:PortfolioApi;profileExecution?:ProfileExecutionApi;shoppingRank?:ShoppingRankApi;advertisingProfiles?:AdvertisingProfilesApi;crossExclusions?:CrossExclusionApi;advertisingSchedule?:AdvertisingScheduleApi;campaignAdvertising?:CampaignAdvertisingApi;campaignBudget?:CampaignBudgetApi;session:{status:()=>Promise<unknown>};reportMode?:boolean;dashboardMode?:boolean;boardLayout?:boolean;onRegister?:()=>void;onBatchReserve?:(targets:MonitoredProduct[])=>void;onOpenProductHistory?:(target:MonitoredProduct)=>void;groupAdvertising?:GroupAdvertisingApi;exposureObservations?:ExposureObservationsApi;initialMonitoringTarget?:MonitoredProduct|null;onMonitoringClosed?:()=>void;onOpenProduct?:(target:{campaignId:string;groupId:string;productId:string;productName?:string;campaignName?:string;groupName?:string})=>void}){
 const [groupCampaign,setGroupCampaign]=useState<string|null>(null);
 const [savedProfiles,setSavedProfiles]=useState<CampaignSavedProfile[]|null>(null);
 const profileChanges=useRef(0);
 const deletedProfile=(p:CampaignSavedProfile)=>{profileChanges.current++;setSavedProfiles(old=>old?.filter(q=>q.id!==p.id)??null);if(p.selected)setGroupKeywords(old=>{if(!old)return old;const next={...old};delete next[[p.campaignId,p.groupId,p.productId].join(':')];return next;});};
 const [groupKeywords,setGroupKeywords]=useState<Record<string,string>|null>(null);
 const [filter,setFilter]=useState('all'),[search,setSearch]=useState(''),[batchKeys,setBatchKeys]=useState<string[]>([]);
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
   catch(error){if(active){setFailed(true);setFailureMessage(error instanceof Error&&error.message==='timeout'?'현황 조회 시간이 초과됐습니다. 다시 조회해 주세요.':'현황을 확인하지 못했습니다. 다시 조회해 주세요.');}}
   finally{busy=false;if(active)setBusy(false);}
  };
  void load();const timer=setInterval(()=>{if(document.visibilityState==='visible')void load();},60000);
  return()=>{active=false;clearInterval(timer);};
 },[activeView,api,session,identity.actorId,identity.sessionId,connectionId,refresh,dashboardMode]);
 useEffect(()=>{if(!activeView||!advertisingProfiles)return;let active=true,pending=false;
  const load=async()=>{if(pending)return;pending=true;const change=profileChanges.current;try{const x=await advertisingProfiles.request({action:'overview',connectionId}),auth=await session.status();if(!active||change!==profileChanges.current)return;if(!object(auth)||auth.status!=='authenticated'||auth.actorId!==identity.actorId||auth.sessionId!==identity.sessionId||!object(x)||x.status!=='ready'||x.actorId!==identity.actorId||x.sessionId!==identity.sessionId||x.connectionId!==connectionId||!Array.isArray(x.items))throw Error();if(!x.items.every(p=>object(p)&&typeof p.campaignId==='string'&&/^cmp-[A-Za-z0-9-]{1,100}$/.test(p.campaignId)&&typeof p.groupId==='string'&&/^grp-[A-Za-z0-9-]{1,100}$/.test(p.groupId)&&typeof p.productId==='string'&&/^nad-[A-Za-z0-9-]{1,100}$/.test(p.productId)&&isAdvertisingProfile(p))||new Set(x.items.map(p=>(p as CampaignSavedProfile).id)).size!==x.items.length)throw Error();const next:Record<string,string>={};for(const p of x.items){if(!object(p)||p.selected!==true)continue;if(typeof p.campaignId!=='string'||typeof p.groupId!=='string'||typeof p.productId!=='string'||p.representativeKeyword!==null&&typeof p.representativeKeyword!=='string')throw Error();const key=[p.campaignId,p.groupId,p.productId].join(':');if(Object.hasOwn(next,key))throw Error();next[key]=typeof p.representativeKeyword==='string'&&p.representativeKeyword?p.representativeKeyword:'대표 미설정';}setGroupKeywords(next);setSavedProfiles(x.items as CampaignSavedProfile[]);}catch{if(active&&change===profileChanges.current){setGroupKeywords(null);setSavedProfiles(null);}}finally{pending=false;}};
  void load();const timer=setInterval(()=>{if(document.visibilityState==='visible')void load();},60000);return()=>{active=false;clearInterval(timer);};
 },[activeView,advertisingProfiles,session,identity.actorId,identity.sessionId,connectionId,refresh]);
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
 const views=(snapshot?.items??[]).map(item=>({item,view:operationPresentation(item.schedule,item.state,item.advertising,labelNow)}));
 const monitoredItem=snapshot?.items.find(item=>item.productId===monitorTarget?.productId&&item.campaignId===monitorTarget?.campaignId&&item.groupId===monitorTarget?.groupId);
 const visible=views.filter(({item,view})=>(filter==='all'||view.key===filter||filter==='rest'&&['stopped','completed','saved'].includes(view.key)||filter==='attention'&&view.key==='processing')&&(item.name+' '+item.campaignName+' '+item.groupName+' '+(groupKeywords?.[[item.campaignId,item.groupId,item.productId].join(':')]??'')).toLowerCase().includes(search.toLowerCase()));
 const orderedVisible=[...visible].sort((a,b)=>(a.item.campaignId??'').localeCompare(b.item.campaignId??'')||a.item.groupName.localeCompare(b.item.groupName,'ko'));
 const openMonitor=(item:Item,button:HTMLButtonElement)=>{const target=targetOf(item);if(target){monitorTrigger.current=button;setMonitorTarget(target);}};
 const groupRows=snapshot?.items.filter(i=>i.campaignId===groupCampaign&&targetOf(i)).map(i=>({...targetOf(i)!,state:i.state,operationLabel:operationPresentation(i.schedule,i.state,i.advertising,labelNow).label}))??[];
 const dashboard=dashboardMode?groupCampaign&&advertisingProfiles?<GroupOperations key={identity.actorId+':'+identity.sessionId+':'+connectionId+':'+groupCampaign} identity={identity} connectionId={connectionId} campaignId={groupCampaign} campaignName={groupRows[0]?.campaignName??groupCampaign} items={groupRows} profiles={advertisingProfiles} execution={profileExecution} schedule={advertisingSchedule} cross={crossExclusions} group={groupAdvertising} campaign={campaignAdvertising} onEdit={target=>onOpenProduct?.(target)} onDetail={target=>{setGroupCampaign(null);setMonitorTarget(target);}} onClose={()=>setGroupCampaign(null)} onRefresh={()=>setRefresh(n=>n+1)}/>:monitorTarget?<ProductAdvertisingMonitor key={[identity.actorId,identity.sessionId,connectionId,monitorTarget.productId].join(':')} identity={identity} connectionId={connectionId} target={monitorTarget} schedule={monitoredItem?.schedule} automationState={monitoredItem?.state} advertising={monitoredItem?.advertising} shoppingRank={shoppingRank} profiles={advertisingProfiles} profileExecution={profileExecution} advertisingSchedule={advertisingSchedule} campaignAdvertising={campaignAdvertising} campaignBudget={campaignBudget} groupAdvertising={groupAdvertising} exposureObservations={exposureObservations} crossExclusions={crossExclusions} studio={boardLayout} onRefresh={()=>setRefresh(n=>n+1)} onClose={()=>{setMonitorTarget(null);onMonitoringClosed?.();if(monitorTrigger.current?.isConnected)monitorTrigger.current.focus();}} onOpenSettings={!boardLayout&&onOpenProduct?()=>onOpenProduct(monitorTarget):undefined}/>:<>
  {!boardLayout&&<><div className="wireframe-dashboard-heading"><p>{boardLayout?'상품을 찾아 키워드, 광고 상태, 입찰 설정을 열 수 있습니다.':'그룹별 메인 키워드와 운영 상태를 확인합니다. 같은 상품의 그룹은 최종 검토에서 함께 시작·예약할 수 있습니다.'}</p><button type="button" className="primary-action" onClick={()=>document.querySelector<HTMLButtonElement>('button[data-section="bidding"]')?.click()}>{boardLayout?'+ 상품 등록·운영 설정':'새 운영 설정'}</button></div>

  <div className="operation-list-toolbar"><label className="operation-search">상품·그룹·키워드 검색<input type="search" value={search} placeholder="상품·그룹·메인 키워드" onChange={e=>setSearch(e.target.value)}/></label><button type="button" disabled={busy||!api} onClick={()=>setRefresh(n=>n+1)}>새로고침</button></div>
  {busy&&!snapshot&&<p role="status">운영 현황 조회 중…</p>}{failed&&<p role="alert">{failureMessage}{snapshot?' 마지막으로 확인한 자료를 표시합니다.':''}</p>}
  {advertisingProfiles&&<section className="campaign-saved-settings-list" aria-label="캠페인별 저장 설정"><h3>캠페인별 저장 설정</h3><p className="scope-note">설정을 선택해 시작·수정·삭제할 수 있습니다. 광고 종료는 캠페인 전체에 적용됩니다.</p>{savedProfiles===null?<p role="status">저장 설정을 아직 확인하지 못했습니다. 새로고침으로 다시 확인해 주세요.</p>:[...new Set([...(snapshot?.items.map(i=>i.campaignId).filter((id):id is string=>!!id)??[]),...savedProfiles.map(p=>p.campaignId)])].sort().map(id=><CampaignSavedSettings key={id} identity={identity} connectionId={connectionId} campaignId={id} campaignName={snapshot?.items.find(i=>i.campaignId===id)?.campaignName??id} rows={savedProfiles.filter(p=>p.campaignId===id&&(!search||[p.name,p.representativeKeyword,snapshot?.items.find(i=>i.productId===p.productId)?.name,snapshot?.items.find(i=>i.campaignId===id)?.campaignName,snapshot?.items.find(i=>i.groupId===p.groupId)?.groupName].join(' ').toLowerCase().includes(search.toLowerCase())))} items={snapshot?.items??[]} profiles={advertisingProfiles} execution={profileExecution} schedule={advertisingSchedule} cross={crossExclusions} group={groupAdvertising} campaign={campaignAdvertising} onDeleted={deletedProfile} onRefresh={()=>setRefresh(n=>n+1)}/>)}</section>}
  {snapshot&&!boardLayout&&<details className="operation-state-details"><summary>운영 상태 자세히 보기</summary><div className="report-table-wrap operation-list-wrap"><table className="operation-list-table"><thead><tr>{['상품·그룹','메인 키워드','운영 상태','다음 일정 / 현재 구간','입찰가 / 오늘 보고 광고비','PC 목표 / 순위','관리'].map(x=><th key={x} scope="col">{x}</th>)}</tr></thead><tbody>{orderedVisible.map(({item,view},index)=><tr key={item.productId} className={index===0||orderedVisible[index-1].item.campaignId!==item.campaignId?'campaign-group-first':undefined}><th scope="row"><strong>{item.name}</strong><small>{item.campaignName} / {item.groupName}</small></th><td><strong>{groupKeywords?.[[item.campaignId,item.groupId,item.productId].join(':')]??(groupKeywords?'대표 설정 없음':'조회 필요')}</strong><small>그룹별 저장 키워드</small></td><td><span className={'operation-status is-'+view.key}>{view.label}</span>{item.schedule&&<small>{['running','off_confirmed'].includes(item.schedule.phase)?'운영 설정: ':'저장 설정: '}{item.schedule.profileName}</small>}</td><td>{view.next}</td><td>{money(item.currentBid)}<small>오늘 {money(item.state?.spendWon)}</small></td><td>{[...new Set((item.draft?.windows??item.state?.settings?.windows??[]).map(w=>w.pcRank))].join('·')||'—'}위<small>관측 순위: 상세 조회</small></td><td>{advertisingProfiles&&<button type="button" disabled={!targetOf(item)} onClick={()=>setGroupCampaign(item.campaignId??null)}>그룹 관리</button>}<button type="button" disabled={!targetOf(item)} onClick={e=>openMonitor(item,e.currentTarget)}>{view.key==='attention'||view.key==='processing'?'문제 확인':'상세'}</button></td></tr>)}</tbody></table></div>{visible.length===0&&<p className="empty-operation">조건에 맞는 운영 설정이 없습니다.</p>}<p className="scope-note">최근 조회 {new Date(snapshot.observedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})} · 한국 시간 · 15초마다 갱신{busy?' · 갱신 중':''}</p></details>}</>}
 </>:null;
 const batchSelected=(snapshot?.items??[]).flatMap(item=>{const product=targetOf(item);return product&&batchKeys.includes(reservationProductKey(product))?[product]:[];});
 if(boardLayout&&dashboardMode&&onBatchReserve)return <section className="board-card product-batch-table" aria-label="상품 관리">
  <header className="board-card-heading"><div><h3>상품 관리</h3><p>상품을 검색하고 입찰 설정, 일정 또는 이력으로 이동하세요.</p></div><div className="board-actions"><button type="button" onClick={onRegister}>+ 상품 등록</button><button type="button" className="board-primary" disabled={batchSelected.length===0} onClick={()=>onBatchReserve(batchSelected)}>선택 {batchSelected.length}개 예약</button></div></header>
  <form className="product-management-filters" onSubmit={event=>{event.preventDefault();setRefresh(n=>n+1);}}><label>상품 검색<input type="search" value={search} placeholder="상품명, 그룹, 키워드" onChange={event=>setSearch(event.target.value)}/></label><label>상태<select value={filter} onChange={event=>setFilter(event.target.value)}><option value="all">전체 상태</option><option value="waiting">예약 대기</option><option value="running">진행</option><option value="rest">종료·중지·저장</option><option value="attention">설정 확인 필요</option></select></label><button type="submit" disabled={busy}>검색</button></form>
  {busy&&!snapshot&&<p role="status">상품 상태를 조회하고 있습니다…</p>}{failed&&<p role="alert">{failureMessage}</p>}
  {snapshot&&<div className="report-table-wrap"><table className="operation-list-table" aria-label="예약할 상품 목록"><thead><tr>{['선택','상품·그룹','상태','최근·다음 일정','관리'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead><tbody>
  {orderedVisible.map(({item,view})=>{const target=targetOf(item),key=target?reservationProductKey(target):item.productId;return <tr key={key}>
   <td><input type="checkbox" aria-label={item.name+' 선택'} checked={batchKeys.includes(key)} disabled={!target} onChange={e=>{const enabled=e.target.checked;setBatchKeys(old=>enabled?[...old,key]:old.filter(value=>value!==key));}}/></td>
   <th scope="row"><button type="button" className="board-product-link" disabled={!target} onClick={event=>{setGroupCampaign(null);openMonitor(item,event.currentTarget);}}>{item.name}</button><small>{item.campaignName} · {item.groupName}</small></th>
   <td><span className={'operation-status is-'+view.key}>{view.label}</span></td><td>{view.next}</td><td><div className="board-actions"><button type="button" disabled={!target} onClick={()=>{if(target)onOpenProduct?.(target);}}>설정</button><button type="button" disabled={!target} onClick={()=>{if(target)onBatchReserve([target]);}}>일정</button><button type="button" disabled={!target} onClick={()=>{if(target){setGroupCampaign(null);onOpenProductHistory?.(target);}}}>이력</button></div></td>
  </tr>;})}</tbody></table>{orderedVisible.length===0&&<p className="board-empty">검색 조건에 맞는 상품이 없습니다.</p>}</div>}
  {(monitorTarget||groupCampaign)&&<section className="board-card product-management-detail" aria-label="선택 상품 관리"><div className="board-actions"><button type="button" onClick={()=>{setMonitorTarget(null);setGroupCampaign(null);}}>상품 상세 닫기</button>{monitorTarget&&!groupCampaign&&advertisingProfiles&&<button type="button" onClick={()=>setGroupCampaign(monitorTarget.campaignId)}>그룹 관리</button>}</div>{dashboard}</section>}
 </section>;
 if(boardLayout&&dashboardMode)return <section className="product-management-studio" aria-label="등록 품목 현황">
  <section className="board-card product-management-search" aria-label="상품 찾기"><div className="board-card-heading"><div><h3>운영 상품</h3><p>상품을 선택해 키워드와 광고 상태를 확인하세요.</p></div><button type="button" className="board-primary" onClick={onRegister}>+ 상품 등록</button></div>
   <div className="product-management-filters"><label>상품 검색<input type="search" value={search} placeholder="상품명, 캠페인 또는 대표 키워드" onChange={event=>setSearch(event.target.value)}/></label><label>운영 상태<select value={filter} onChange={event=>setFilter(event.target.value)}><option value="all">전체</option><option value="running">진행</option><option value="waiting">예약</option><option value="rest">종료·중지·저장</option><option value="attention">확인 필요</option></select></label><button type="button" disabled={busy||!api} onClick={()=>setRefresh(n=>n+1)}>다시 조회</button></div>
   {busy&&!snapshot&&<p role="status">상품 상태를 조회하고 있습니다…</p>}{failed&&<p role="alert">{failureMessage}</p>}
  </section>
  <div className="product-management-columns">
   <section className="board-card product-master-list" aria-label="상품 목록"><div className="board-card-heading"><h3>상품 목록</h3><span>{snapshot?orderedVisible.length+'개':''}</span></div>
    {snapshot&&orderedVisible.length===0&&<p className="board-empty">{search?'검색 조건에 맞는 상품이 없습니다.':'확인된 운영 상품이 없습니다.'}</p>}
    <ul>{orderedVisible.map(({item,view})=>{const picked=monitorTarget?.productId===item.productId&&monitorTarget.groupId===item.groupId;return <li key={item.productId}><button type="button" aria-pressed={picked} disabled={!targetOf(item)} onClick={event=>{setGroupCampaign(null);openMonitor(item,event.currentTarget);}}><span><strong>{item.name}</strong><small>{item.campaignName} · {item.groupName}</small></span><span className={'operation-status is-'+view.key}>{view.label}</span></button></li>;})}</ul>
   </section>
   <section className="board-card product-management-detail" aria-label="선택 상품 관리">
    {monitorTarget&&!groupCampaign&&<div className="board-actions product-management-actions">{onOpenProduct&&<button type="button" className="board-primary" onClick={()=>onOpenProduct(monitorTarget)}>입찰 설정 열기</button>}{advertisingProfiles&&<button type="button" onClick={()=>setGroupCampaign(monitorTarget.campaignId)}>같은 캠페인 그룹 관리</button>}</div>}
    {monitorTarget||groupCampaign?dashboard:<><h3>상품 상세</h3><p className="board-empty">왼쪽에서 상품을 선택하세요. 예약, 키워드, 광고 스위치와 운영 기록이 이곳에 표시됩니다.</p></>}
   </section>
  </div>
 </section>;
 return <section className={reportMode?'portfolio-report':dashboardMode?'portfolio-dashboard':'portfolio-launcher'} aria-label="등록 품목 현황">
  <div className="portfolio-toolbar"><h3>{dashboardMode?(monitorTarget?'상품 운영 상세':'상품별 광고 운영 현황'):'상품별 운영 현황'}</h3>{!dashboardMode&&<button ref={trigger} type="button" onClick={()=>setOpen(true)}>등록 품목 전체 보기</button>}</div>
  {dashboardMode?dashboard:reportMode?table:null}
  {createPortal(<dialog ref={dialog} className="portfolio-dialog" aria-labelledby="portfolio-title" onCancel={close} onClose={()=>setOpen(false)}><div className="portfolio-toolbar"><h2 id="portfolio-title">{advertiserName} · 등록 품목</h2><button type="button" onClick={close}>닫기</button></div>{open?table:null}</dialog>,document.body)}
 </section>;
}
