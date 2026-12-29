import {operationPresentation} from './operation-presentation';
import {type ScheduleDisplay,useAutomationLabelClock} from './automation-running-label';
import {useProfileRegistrations,registrationKey,withRegistrationTime} from './profile-registration';
import {ProfileExecutionPanel} from './profile-execution-panel';
import {CampaignAdvertisingPanel,type CampaignAdvertisingApi} from './campaign-advertising-panel';
import {GroupAdvertisingPanel} from './group-advertising-panel';
import {useEffect,useRef,useState} from 'react';
import {SavedAdvertisingProfiles,type AdvertisingProfile,type AdvertisingProfilesApi,type ProfileScope} from './saved-advertising-profiles';
import {SimpleAutobidSettings} from './simple-autobid-settings';
import {startTiming} from './operation-start-flow';
import {profileDeleteMessage} from './profile-delete-result';
import type {ProfileExecutionApi,AdvertisingScheduleApi} from './profile-execution-panel';
import type {CrossExclusionApi} from './cross-exclusion-panel';
import type {GroupAdvertisingApi} from './group-advertising-panel';

export type CampaignSavedProfile=AdvertisingProfile&Omit<ProfileScope,'connectionId'>;
type Product={campaignId?:string|null;groupId?:string|null;productId:string;name:string;groupName:string;advertising?:{state:'ON_AIR'|'OFF_AIR'|'CHECK_REQUIRED';observedAtMs?:number};schedule?:ScheduleDisplay;state:{running:boolean;inFlight:boolean;blockReason:string;stopReason?:string|null}|null};
const time=(n:number)=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
function timetable(p:CampaignSavedProfile){
 const groups=new Map<string,number[]>();
 for(const w of p.settings.windows){const key=`${time(w.startMinute)}~${time(w.endMinute)}`;groups.set(key,[...(groups.get(key)??[]),w.day]);}
 return [...groups].map(([hours,days])=>{const unique=[...new Set(days)].sort();return `${unique.length===7?'매일':unique.join(',')==='0,1,2,3,4'?'평일':unique.join(',')==='5,6'?'주말':unique.map(day=>'월화수목금토일'[day]).join('·')} ${hours}`;}).join(' / ');
}
export function CampaignSavedSettings({identity,connectionId,campaignId,campaignName,rows,items,profiles,execution,schedule,cross,group,campaign,onRefresh,onDeleted}:{identity:{actorId:string;sessionId:string};connectionId:string;campaignId:string;campaignName:string;rows:CampaignSavedProfile[];items:Product[];profiles:AdvertisingProfilesApi;execution?:ProfileExecutionApi;schedule?:AdvertisingScheduleApi;cross?:CrossExclusionApi;group?:GroupAdvertisingApi;campaign?:CampaignAdvertisingApi;onRefresh:()=>void;onDeleted:(profile:CampaignSavedProfile)=>void}){
 const labelNow=useAutomationLabelClock();
 const [editor,setEditor]=useState<{profile:CampaignSavedProfile;step:2|3|4}|null>(null),[busy,setBusy]=useState(false);
 const [showGroups,setShowGroups]=useState(false);
 const registrations=useProfileRegistrations({identity,api:schedule,targets:rows.map(p=>({connectionId,campaignId,groupId:p.groupId,productId:p.productId,profileId:p.id,revision:p.revision}))});
 const [changing,setChanging]=useState<CampaignSavedProfile|null>(null);
 const [deleting,setDeleting]=useState<CampaignSavedProfile|null>(null),[message,setMessage]=useState('');
 const dirty=useRef(false),live=useRef(true),pending=useRef(false);useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 const product=(p:CampaignSavedProfile)=>items.find(i=>i.campaignId===campaignId&&i.groupId===p.groupId&&i.productId===p.productId);
 const campaignProducts=items.filter(i=>i.campaignId===campaignId),advertisingState=campaignProducts.some(i=>i.advertising?.state==='ON_AIR')?'ON_AIR':campaignProducts.length>0&&campaignProducts.every(i=>i.advertising?.state==='OFF_AIR')?'OFF_AIR':'CHECK_REQUIRED';
 const selectedRows=rows.filter(p=>p.selected),knownRegistrations=selectedRows.map(p=>{const raw=registrations.values[registrationKey({connectionId,campaignId,groupId:p.groupId,productId:p.productId,profileId:p.id,revision:p.revision})];return raw?withRegistrationTime(raw,p):null;});
 const timelineKeys=selectedRows.map(p=>JSON.stringify({schedule:p.schedule,windows:p.settings.windows.map(w=>({day:w.day,startMinute:w.startMinute,endMinute:w.endMinute})).sort((a,b)=>a.day-b.day||a.startMinute-b.startMinute)}));
 const sharedTime=new Set(timelineKeys).size<=1;
 const close=()=>{if(!busy&&(!dirty.current||window.confirm('저장하지 않은 변경 내용은 임시 보관됩니다. 목록으로 돌아갈까요?'))){dirty.current=false;setEditor(null);registrations.refresh();onRefresh();}};
 const scope=(p:CampaignSavedProfile)=>({connectionId,campaignId,groupId:p.groupId,productId:p.productId});
 const bound=(x:unknown,p:CampaignSavedProfile):x is Record<string,unknown>=>!!x&&typeof x==='object'&&(x as Record<string,unknown>).status==='ready'&&(x as Record<string,unknown>).actorId===identity.actorId&&(x as Record<string,unknown>).sessionId===identity.sessionId&&Object.entries(scope(p)).every(([k,v])=>(x as Record<string,unknown>)[k]===v);
 async function changeReservation(){
  const p=changing;if(!p||pending.current||!execution?.stop)return;pending.current=true;setBusy(true);setMessage('기존 예약 취소 결과를 확인하고 있습니다…');
  try{const x=await execution.stop({...scope(p),profileId:p.id,expectedProfileRevision:p.revision,operationId:crypto.randomUUID()});if(!live.current)return;
   if(!bound(x,p)||x.profileId!==p.id||x.profileRevision!==p.revision||x.advertisingScheduleArmed!==false||x.campaignOffConfirmed!==true)throw Error('기존 예약 취소 결과를 모두 확인하지 못했습니다. 현재 상태를 다시 확인하세요. 자동으로 반복하지 않습니다.');
   dirty.current=false;setChanging(null);registrations.refresh();onRefresh();setEditor({profile:p,step:3});setMessage('기존 캠페인 예약을 취소했습니다. 운영 시간을 수정한 뒤 새 예약을 확정하세요.');
  }catch(e){if(live.current){setChanging(null);setMessage(e instanceof Error?e.message:'예약 변경 준비 결과 확인이 필요합니다.');}}
  finally{pending.current=false;if(live.current)setBusy(false);}
 }
 async function remove(){
  const p=deleting;if(!p||pending.current||!group)return;pending.current=true;setBusy(true);setMessage('삭제 중…');
  try{
   // Main rechecks execution before and after cancelling this profile's schedule.
   // A provider group/ad read here adds latency without strengthening that guard.
   const latest=await profiles.request({action:'list',...scope(p)});if(!live.current)return;
   if(!bound(latest,p)||!Array.isArray(latest.items))throw Error('현재 저장 설정 목록을 확인하지 못했습니다. 새로고침해 주세요.');
   if(!latest.items.some(q=>q.id===p.id&&q.revision===p.revision))throw Error('설정이 변경됐습니다. 새로고침 후 확인해 주세요.');
   const result=await profiles.request({action:'delete',...scope(p),profileId:p.id,expectedRevision:p.revision,operationId:crypto.randomUUID()}).catch(()=>null);if(!live.current)return;
   if(!bound(result,p)||result.item!==null){
    const blocked=profileDeleteMessage(result);
    if(blocked)throw Error(blocked);
    // Recover a lost reply with a fresh scoped list. The delete is sent once.
    const checked=await profiles.request({action:'list',...scope(p)});
    if(!live.current)return;
    if(!bound(checked,p)||!Array.isArray(checked.items)||checked.items.some(q=>q.id===p.id))throw Error('삭제 결과를 확인하지 못했습니다. 목록을 새로고침해 주세요.');
   }
   setDeleting(null);setMessage(`‘${p.name}’ 설정을 삭제했습니다. 네이버 광고와 과거 기록은 유지됩니다.`);onDeleted(p);
  }catch(error){if(live.current)setMessage(error instanceof Error?error.message:'삭제 결과 확인이 필요합니다.');}
  finally{pending.current=false;if(live.current)setBusy(false);}
 }
 return <section className="campaign-saved-settings" aria-label={campaignName+' 저장 설정'}><div className="profile-heading"><h4>{campaignName} <small>{rows.length}개</small></h4>{editor&&<button type="button" disabled={busy} onClick={close}>저장 설정 목록으로</button>}</div>
 <CampaignAdvertisingPanel api={campaign} identity={identity} connectionId={connectionId} campaignId={campaignId} campaignName={campaignName} simple advertisingState={advertisingState} onChanged={onRefresh}/>
 <div className="campaign-registration-summary"><strong>{knownRegistrations.some(r=>!r)?'예약 상태 확인 중':`표시된 설정: 예약 ${knownRegistrations.filter(r=>r?.kind==='waiting').length}개 · 실행 등록 ${knownRegistrations.filter(r=>r?.kind==='running').length}개`}</strong><span>{knownRegistrations.some(r=>!r)?'예약 상태 조회 중':knownRegistrations.some(r=>r?.kind==='attention'||r?.kind==='unavailable')?'확인 필요한 예약이 있습니다':'저장 설정과 등록된 예약을 구분해 표시합니다'}</span>{selectedRows[0]&&<span>캠페인 공통 시간표: {sharedTime?timetable(selectedRows[0]):'서로 다른 시간표가 있습니다. 시작 전에 맞춰 주세요.'}</span>}</div>
 <p role="status" aria-live="polite">{message}</p>{changing&&<div role="alert" className="saved-setting-delete"><strong>기존 예약을 취소하고 시간을 변경할까요?</strong><p>같은 캠페인의 예약·자동입찰을 중지하고 캠페인을 OFF합니다. 저장 설정은 유지됩니다. 새 시간은 마지막 화면에서 다시 확정해야 합니다.</p><button type="button" disabled={busy} onClick={()=>void changeReservation()}>예약 취소 후 변경</button><button type="button" disabled={busy} onClick={()=>setChanging(null)}>취소</button></div>}
 {editor?<div className="wireframe-workspace"><SavedAdvertisingProfiles key={editor.profile.id} api={profiles} identity={identity} scope={{connectionId,campaignId,groupId:editor.profile.groupId,productId:editor.profile.productId}} initialProfileId={editor.profile.id} currentSettings={editor.profile.settings} disabled={!product(editor.profile)?.state} executionState={{known:!!product(editor.profile)?.state,running:product(editor.profile)?.state?.running??false}} profileExecution={execution} advertisingSchedule={schedule} campaignAdvertising={campaign} crossApi={cross} groupAdvertising={group} onBusyChange={setBusy} onSelected={()=>{registrations.refresh();onRefresh();}} onSaved={p=>{dirty.current=false;setMessage(`‘${p.name}’ 설정을 저장했습니다. 다음을 눌러 검토한 뒤 시작·예약을 등록하세요.`);}} onViewOperations={close} onSelectionState={()=>{}} wizard={{step:editor.step,onStepChange:step=>{if(step<2)close();else setEditor(old=>old?{...old,step:step as 2|3|4}:old);},onDirty:()=>{dirty.current=true;}}} renderSettings={({initial,editorKey,disabled,onChange,stage,onSaveBlocked})=><SimpleAutobidSettings key={editorKey} connectionId={connectionId} productId={editor.profile.productId} productName={product(editor.profile)?.name??editor.profile.name} initial={initial} stage={stage} revision={editor.profile.revision} save={async()=>({status:'unavailable'})} onDirty={()=>{}} onChange={onChange} onSaveBlocked={onSaveBlocked} hideSave disabled={disabled}/>}/></div>:rows.length?<div className="report-table-wrap"><table className="operation-list-table saved-settings-table"><thead><tr>{['저장 설정','운영 시간','관리'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{rows.map(p=>{const item=product(p),known=!!item?.state,raw=registrations.values[registrationKey({connectionId,campaignId,groupId:p.groupId,productId:p.productId,profileId:p.id,revision:p.revision})],registration=raw?withRegistrationTime(raw,p):null,active=item?.state?.running||item?.state?.inFlight||registration?.registered||registration?.kind==='processing',attention=registration?.kind==='attention'||registration?.kind==='unavailable',expired=startTiming(p).startsAtMs===null,statusView=item?.schedule?.profileId===p.id&&item.schedule.profileRevision===p.revision?operationPresentation(item.schedule,item.state,item.advertising,labelNow):{key:registration?.kind==='saved'?'saved':'attention',label:registration?.kind==='saved'?'저장됨 · 등록 전':'운영 상태 확인 필요'};return <tr key={p.id}><th scope="row">{p.name}<small>{p.representativeKeyword||'키워드 미설정'} · {item?.groupName??p.groupId}</small><small>{p.settings.minBid.toLocaleString('ko-KR')}~{p.settings.maxBid.toLocaleString('ko-KR')}원 · PC {[...new Set(p.settings.windows.map(w=>w.pcRank))].join('·')}위</small><span className={'operation-status is-'+statusView.key}>{statusView.label}</span><small className={registration?.registered?'registration-confirmed':'registration-empty'}>{registration?.kind==='running'?(item?.state?.running?'자동입찰 실행 중 · 노출 별도 확인':'실행 등록과 현재 입찰 상태 확인 필요'):registration?.label??'예약 상태 조회 중'}</small></th><td>{p.schedule.mode==='weekly'?'반복 (매주)':p.schedule.startDate===p.schedule.endDate?'당일 · '+p.schedule.startDate:p.schedule.startDate+' ~ '+p.schedule.endDate}<small>{timetable(p)}</small><small>다음 시작: {registration?.nextStartAtMs?new Date(registration.nextStartAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):registration?.kind==='running'&&item?.state?.running?'실행 중':registration?.kind==='saved'||registration?.kind==='stopped'?'예약 없음':'확인 필요'}</small><small>{p.schedule.endAction==='stop_ad'?'종료 시 캠페인 OFF':'입찰만 중지'}</small></td><td><button type="button" disabled={busy||!known||!!active} onClick={()=>setEditor({profile:p,step:2})}>수정</button><button type="button" disabled={busy||!known||!!active||attention||!registration||expired||!execution||p.device!=='pc'||p.searchSurface!=='shopping'} onClick={()=>setEditor({profile:p,step:3})}>시작·예약</button>{deleting?.id===p.id?<div role="alert" className="saved-setting-delete"><strong>‘{p.name}’ 설정을 삭제할까요?</strong><p>{item?.groupName??p.groupId} · {p.representativeKeyword||'키워드 미설정'}</p><p>저장 설정만 삭제합니다. 네이버 광고와 과거 운영 기록은 유지됩니다. 입찰 처리 중에는 삭제할 수 없습니다.</p><button type="button" disabled={busy} onClick={()=>void remove()}>{busy?'삭제 중…':'삭제 확인'}</button><button type="button" disabled={busy} onClick={()=>setDeleting(null)}>취소</button></div>:<button type="button" disabled={busy||!group} onClick={()=>{setDeleting(p);setMessage('');}}>삭제</button>}{registration?.kind==='waiting'&&p.selected&&<button type="button" disabled={busy||!execution?.stop} onClick={()=>setChanging(p)}>예약 변경</button>}{registration?.registered&&p.selected&&<ProfileExecutionPanel compact api={execution} scheduleStatus={schedule} identity={identity} scope={scope(p)} profileId={p.id} revision={p.revision} selected endAction={p.schedule.endAction} supported disabled={busy} hideStart executionState={{known,running:item?.state?.running??false}} onStarted={()=>{registrations.refresh();onRefresh();}}/>}<small>{!known?'운영 상태 조회 후 사용':item?.state?.inFlight?'이전 입찰 변경 결과 확인 필요':attention?'예약 상태를 먼저 확인하세요':active?'운영·예약 중 · 중지 후 수정':expired?'기간·시간표 수정 필요':'아직 광고를 시작하거나 예약하지 않았습니다'}</small>{attention&&<button type="button" disabled={busy} onClick={()=>{registrations.refresh();onRefresh();}}>현재 상태 확인</button>}</td></tr>;})}</tbody></table></div>:<p>저장된 설정이 없습니다. 새 운영 설정에서 추가해 주세요.</p>}
 {!editor&&group&&<details className="campaign-settings-details" onToggle={e=>setShowGroups(e.currentTarget.open)}><summary>그룹·소재 상태 보기</summary>{showGroups&&rows.filter((p,index)=>rows.findIndex(q=>q.groupId===p.groupId)===index).map(p=><GroupAdvertisingPanel key={p.groupId} api={group} identity={identity} {...scope(p)} groupName={product(p)?.groupName??p.groupId}/>)}</details>}
 </section>;
}
