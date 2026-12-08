import {AdvertisingSettingsDialog} from './advertising-settings-dialog';
import {OperationStartConfirmation} from './operation-start-confirmation';
import {prepareStartPlan,applyStartPlan,startTiming,type StartPlan} from './operation-start-flow';
import type {CrossExclusionApi} from './cross-exclusion-panel';
import {ProfileExecutionPanel,type ProfileExecutionApi,type AdvertisingScheduleApi} from './profile-execution-panel';
import {ShoppingRankPanel,type ShoppingRankApi} from './shopping-rank-panel';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {validProductSettings,type ProductSettings} from '../../src/components/agency/autobid-product-settings-panel';
import {KeywordCandidates} from './keyword-candidates';

export type ProfileScope={connectionId:string;campaignId:string;groupId:string;productId:string};
export type AdvertisingProfilesApi={request:(input:Record<string,unknown>)=>Promise<unknown>;snapshot?:(scope:ProfileScope)=>Promise<unknown>;keywords?:(scope:ProfileScope)=>Promise<unknown>};
export type ProfileSelectionState='loading'|'empty'|'saved'|'selected'|'unavailable';
export type AdvertisingProfile={id:string;revision:number;name:string;settings:ProductSettings;representativeKeyword:string|null;searchSurface:'shopping'|'integrated';device:'pc'|'mobile'|'both';schedule:{mode:'weekly'|'dated';startDate:string|null;endDate:string|null;endAction:'bid_only'|'stop_ad'};selected:boolean;updatedAt:string};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const canonical=(x:unknown):unknown=>Array.isArray(x)?x.map(canonical):object(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const profileLoadError='저장 설정을 불러오지 못했습니다. 연결 상태와 저장소 준비 상태를 확인해 주세요.';
function profile(x:unknown):x is AdvertisingProfile{return object(x)&&uuid(x.id)&&Number.isSafeInteger(x.revision)&&Number(x.revision)>0&&typeof x.name==='string'&&validProductSettings(x.settings)&&(x.representativeKeyword===null||typeof x.representativeKeyword==='string')&&['shopping','integrated'].includes(String(x.searchSurface))&&['pc','mobile','both'].includes(String(x.device))&&object(x.schedule)&&['weekly','dated'].includes(String(x.schedule.mode))&&['bid_only','stop_ad'].includes(String(x.schedule.endAction))&&typeof x.selected==='boolean';}

function windowSummary(settings:ProductSettings){
 const groups=new Map<string,number[]>(),time=(n:number)=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
 for(const w of settings.windows){const key=`${time(w.startMinute)}~${time(w.endMinute)}`;groups.set(key,[...(groups.get(key)??[]),w.day]);}
 return [...groups].map(([time,days])=>{const unique=[...new Set(days)].sort();const label=unique.length===7?'매일':unique.join(',')==='0,1,2,3,4'?'평일':unique.join(',')==='5,6'?'주말':unique.map(n=>['월','화','수','목','금','토','일'][n]).join('·');return `${label} ${time}`;}).join(' / ');
}
export type SettingsEditorSlot={initial:ProductSettings|null;editorKey:string;disabled:boolean;stage?:2|3|4;onChange:(settings:ProductSettings|null)=>void};
export function SavedAdvertisingProfiles({api,identity,scope,currentSettings,disabled=false,onSelected,onEditCancelled,onSelectionState,shoppingRank,profileExecution,advertisingSchedule,renderSettings,persistSettings,readCurrentSettings,preparation,initialProfileId,crossApi,executionState,activeView=true}:{api?:AdvertisingProfilesApi;identity:{actorId:string;sessionId:string};scope:ProfileScope;currentSettings:ProductSettings|null;disabled?:boolean;onSelected:()=>void;onEditCancelled?:()=>void;onSelectionState:(selected:ProfileSelectionState)=>void;shoppingRank?:ShoppingRankApi;profileExecution?:ProfileExecutionApi;advertisingSchedule?:AdvertisingScheduleApi;renderSettings?:(input:SettingsEditorSlot)=>ReactNode;persistSettings?:(settings:ProductSettings)=>Promise<boolean>;readCurrentSettings?:()=>Promise<ProductSettings|null|undefined>;preparation?:ReactNode;initialProfileId?:string;activeView?:boolean;crossApi?:CrossExclusionApi;executionState?:{known:boolean;running:boolean}}){
 const [items,setItems]=useState<AdvertisingProfile[]>([]),[selection,setSelection]=useState(''),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[message,setMessage]=useState(''),[statusVersion,setStatusVersion]=useState(0);
 const [name,setName]=useState('기본 운영'),[keyword,setKeyword]=useState(''),[surface,setSurface]=useState<'shopping'|'integrated'>('shopping'),[device,setDevice]=useState<'pc'|'mobile'|'both'>('pc'),[mode,setMode]=useState<'weekly'|'dated'>('weekly'),[startDate,setStartDate]=useState(''),[endDate,setEndDate]=useState(''),[endAction,setEndAction]=useState<'bid_only'|'stop_ad'>('stop_ad');
 const [editedSettings,setEditedSettings]=useState<ProductSettings|null>(null),[confirmDelete,setConfirmDelete]=useState(false),[settingsDirty,setSettingsDirty]=useState(false),[editOpen,setEditOpen]=useState(false);
 const [operationStatus,setOperationStatus]=useState<{key:string;phase:string}|null>(null);
 const [startReview,setStartReview]=useState<{profile:AdvertisingProfile;plan:StartPlan|null;context:string}|null>(null);
 const active=useRef(true),pending=useRef(false),loadingContext=useRef<string|null>(null),requestVersion=useRef(0),mutationVersion=useRef(0),selectionRef=useRef(''),initialized=useRef(false);
 const editorReturnSelection=useRef<string|null>(null);
 const requestedProfile=useRef(initialProfileId),openedProfileRequest=useRef<string|undefined>(undefined);requestedProfile.current=initialProfileId;
 const context=[identity.actorId,identity.sessionId,scope.connectionId,scope.campaignId,scope.groupId,scope.productId].join(':'),currentContext=useRef(context);currentContext.current=context;
 const selected=items.find(p=>p.id===selection),settings=renderSettings?editedSettings:currentSettings;
 const operationKey=context+':'+selected?.id+':'+selected?.revision,operationPhase=operationStatus?.key===operationKey?operationStatus.phase:null;
 const operationActive=!!operationPhase&&['initializing','bootstrap_stopped','running','stop_sending','stopped','off_sending','off_confirmed','campaign_on_sending','on_sending','on_confirmed','resume_sending'].includes(operationPhase);
 const startLabel=operationActive&&!settingsDirty?(operationPhase==='off_confirmed'?'예약 등록됨':'운영 중'):'운영 시작';
 const matches=(v:unknown):v is Record<string,unknown>=>object(v)&&v.status==='ready'&&v.actorId===identity.actorId&&v.sessionId===identity.sessionId&&Object.entries(scope).every(([k,x])=>v[k]===x);
 function fill(p?:AdvertisingProfile){setEditOpen(false);setEditedSettings(p?.settings??currentSettings);setName(p?.name??'기본 운영');setKeyword(p?.representativeKeyword??'');setSurface(p?.searchSurface??'shopping');setDevice(p?.device??'pc');setMode(p?.schedule.mode??'weekly');setStartDate(p?.schedule.startDate??'');setEndDate(p?.schedule.endDate??'');setEndAction(p?.schedule.endAction??'stop_ad');setSettingsDirty(false);}
 async function load():Promise<AdvertisingProfile[]|null>{
  if(!api||loadingContext.current===context)return null;loadingContext.current=context;const version=++requestVersion.current;setLoading(true);setLoaded(false);onSelectionState('loading');
  try{const result=await (api.snapshot?api.snapshot(scope):api.request({action:'list',...scope}));if(!active.current||version!==requestVersion.current||context!==currentContext.current)return null;
   if(!matches(result)||!Array.isArray(result.items)||!result.items.every(profile))throw Error('unavailable');
   const rows=result.items;setItems(rows);setLoaded(true);setMessage(value=>value===profileLoadError?'':value);onSelectionState(rows.some(x=>x.selected)?'selected':rows.length?'saved':'empty');
   if(!initialized.current){initialized.current=true;const first=rows.find(p=>p.id===requestedProfile.current)??rows.find(p=>p.selected);openedProfileRequest.current=requestedProfile.current;selectionRef.current=first?.id??'';setSelection(selectionRef.current);fill(first);}
   return rows;
  }catch{if(active.current&&version===requestVersion.current&&context===currentContext.current){setLoaded(false);onSelectionState('unavailable');setMessage(profileLoadError);}return null;}
  finally{if(active.current&&version===requestVersion.current&&context===currentContext.current){loadingContext.current=null;setLoading(false);}}
 }
 useEffect(()=>{active.current=true;pending.current=false;loadingContext.current=null;initialized.current=false;selectionRef.current='';editorReturnSelection.current=null;setEditOpen(false);mutationVersion.current++;setItems([]);setSelection('');setLoaded(false);setBusy(false);setLoading(false);setConfirmDelete(false);setStartReview(null);setEditedSettings(null);onSelectionState('loading');void load();return()=>{active.current=false;requestVersion.current++;mutationVersion.current++;};},[api,identity.actorId,identity.sessionId,scope.connectionId,scope.campaignId,scope.groupId,scope.productId]);
 useEffect(()=>{if(!initialProfileId||openedProfileRequest.current===initialProfileId||!loaded||pending.current)return;const p=items.find(x=>x.id===initialProfileId);if(p){openedProfileRequest.current=initialProfileId;selectionRef.current=p.id;setSelection(p.id);fill(p);}},[initialProfileId,loaded]);
 const viewState=useRef({active:activeView});
 if(viewState.current.active!==activeView){viewState.current.active=activeView;mutationVersion.current++;}
 useEffect(()=>{if(!activeView){const cancelled=pending.current||startReview!==null;if(editOpen)discardEdit();setStartReview(null);setBusy(false);pending.current=false;if(cancelled)setMessage('시작 확인을 취소했습니다. 운영 상태를 확인한 뒤 다시 시작해 주세요.');}},[activeView]);
 const current=(version:number)=>active.current&&viewState.current.active&&context===currentContext.current&&version===mutationVersion.current;
 const changed=()=>{setSettingsDirty(true);setMessage('');};
 function showReview(){setEditOpen(false);}
 async function apply(p:AdvertisingProfile,version:number,refreshDraft=false):Promise<AdvertisingProfile|null>{
  if(!api||!current(version))return null;
  if(!p.selected||refreshDraft){const result=await api.request({action:'select',...scope,profileId:p.id,expectedRevision:p.revision,operationId:crypto.randomUUID()});if(!current(version))return null;
   if(!matches(result)||!profile(result.item)||result.item.id!==p.id||!result.item.selected){setMessage('적용 결과를 확인하지 못했습니다. 요청을 반복하지 않고 목록만 다시 확인합니다.');await load();return null;}p=result.item;}
  const rows=await load();if(!current(version))return null;const verified=rows?.find(x=>x.id===p.id&&x.revision===p.revision&&x.selected);
  if(!verified){setMessage('선택 설정의 최신 적용 상태를 확인하지 못했습니다. 운영을 시작하지 않았습니다.');return null;}return verified;
 }
 function choose(id:string){if(pending.current||disabled)return;if(!id){openEditor(true);return;}const p=items.find(x=>x.id===id);selectionRef.current=id;setSelection(id);setConfirmDelete(false);setMessage('');fill(p);}
 async function start(p:AdvertisingProfile,version:number){
  if(!profileExecution||!current(version))return;if(p.device!=='pc'||p.searchSurface!=='shopping'){setMessage('현재 운영은 PC 쇼핑검색 설정만 지원합니다.');return;}
  const x=await profileExecution.start({...scope,profileId:p.id,expectedProfileRevision:p.revision,operationId:crypto.randomUUID(),...(p.schedule.endAction==='stop_ad'?{manageAdvertising:true as const}:{})});if(!current(version))return;
  if(!object(x)||x.status!=='ready'||x.actorId!==identity.actorId||x.sessionId!==identity.sessionId||x.connectionId!==scope.connectionId||x.productId!==scope.productId||x.profileId!==p.id||x.profileRevision!==p.revision){
   const reason=object(x)?x.reason:null;const campaignErrors:Record<string,string>={advertising_prepared_start_unconfirmed:'캠페인·그룹 ON은 확인했지만 자동입찰 시작은 확인하지 못했습니다. 현재 광고 상태와 순위 수집·예산 조건을 확인해 주세요.',group_unavailable:'광고그룹 상태 또는 변경 권한을 확인하지 못해 운영을 시작하지 않았습니다.',group_on_unconfirmed:'광고그룹 ON 결과가 불확실해 자동입찰을 시작하지 않았습니다. 광고 상태를 확인해 주세요.',campaign_unavailable:'상위 캠페인 상태 또는 변경 권한을 확인하지 못해 운영을 시작하지 않았습니다.',campaign_busy:'같은 캠페인의 자동입찰 또는 미확정 요청 때문에 캠페인을 켜지 못했습니다. 운영 상태를 확인해 주세요.',campaign_on_unconfirmed:'캠페인 ON 결과가 불확실해 운영을 시작하지 않았습니다. 캠페인 상태를 확인해 주세요. 자동 재전송하지 않습니다.'};setMessage(typeof reason==='string'&&campaignErrors[reason]?campaignErrors[reason]:reason==='cross_exclusion_not_ready'?'광고 준비가 바뀌어 시작을 보류했습니다. 운영 시작을 다시 눌러 최신 내용을 확인해 주세요.':reason==='profile_not_applied'?'현재 입찰 설정과 저장 설정이 다릅니다. 현재 설정을 다시 적용하고 교차 제외 계획을 검토해 주세요.':reason==='rank_source_not_ready'?'설정은 저장·적용됐습니다. 순위 수집 연결을 확인한 뒤 운영 ON을 눌러 주세요.':'운영 요청 결과를 확인하지 못했습니다. 상태를 확인하기 전에는 다시 요청하지 마세요.');if(reason==='cross_exclusion_not_ready'||reason==='profile_not_applied')showReview();setStatusVersion(n=>n+1);return;
  }
  setMessage(p.schedule.endAction==='stop_ad'?(x.advertisingScheduleArmed===true?(x.advertisingSchedulePhase==='running'?'광고 ON과 자동입찰 시작을 확인했습니다.':x.advertisingSchedulePhase==='off_confirmed'?'예약 등록과 광고 OFF를 확인했습니다. 저장한 시작 시각에 자동으로 켭니다.':'예약 등록을 확인했습니다. 아래 실제 운영 상태를 확인하세요.'):'광고 시작 또는 예약 완료를 확인하지 못했습니다. 아래 상태를 확인해 주세요.'):'운영을 켰습니다. 광고 스위치는 유지하며 일정에 따라 입찰을 조정합니다.');setStatusVersion(n=>n+1);onSelected();
 }
 async function reviewStart(p:AdvertisingProfile,version:number){
  if(!current(version))return;if(startTiming(p).startsAtMs===null){setMessage('설정한 운영 기간이 끝났거나 다음 운영 시간이 없습니다. 시간표를 수정해 주세요.');return;}
  setMessage('광고 시작에 필요한 설정을 확인하고 있습니다…');
  try{const plan=crossApi&&api?await prepareStartPlan({api:crossApi,profiles:api,identity,scope,profile:p,current:()=>current(version)}):null;if(current(version)){setMessage('');setStartReview({profile:p,plan,context});}}
  catch(error){if(current(version))setMessage(error instanceof Error?error.message:'광고 시작 준비를 확인하지 못했습니다.');}
 }
 async function confirmReviewedStart(){
  const review=startReview;if(!review||review.context!==context||pending.current)return;const version=++mutationVersion.current;pending.current=true;setBusy(true);setMessage('광고 준비 적용과 예약·광고 상태를 확인하고 있습니다…');
  try{if(review.plan){if(!crossApi)throw Error('광고 준비 연결을 확인해 주세요.');await applyStartPlan({api:crossApi,identity,scope,plan:review.plan,current:()=>current(version)});}if(current(version))await start(review.profile,version);}
  catch(error){if(current(version))setMessage(error instanceof Error?error.message:'시작 결과를 확인하지 못했습니다. 실제 상태를 확인해 주세요.');}
  finally{if(current(version)){setStartReview(null);pending.current=false;setBusy(false);}}
 }
 async function requestStart(){if(selected&&!editOpen&&!settingsDirty)await operate();}
 async function operate(){if(!api||!loaded||pending.current||disabled||!selected||!profileExecution||settingsDirty)return;const version=++mutationVersion.current;pending.current=true;setBusy(true);setMessage('');try{let refreshDraft=false;if(readCurrentSettings){const fresh=await readCurrentSettings();if(!current(version))return;if(fresh===undefined){setMessage('현재 입찰 설정을 확인하지 못해 운영을 시작하지 않았습니다. 설정을 다시 조회해 주세요.');return;}refreshDraft=JSON.stringify(canonical(fresh))!==JSON.stringify(canonical(selected.settings));}const p=await apply(selected,version,refreshDraft);if(p){if(refreshDraft)onSelected();await reviewStart(p,version);}}catch{if(current(version))setMessage('운영 요청 결과를 확인하지 못했습니다. 상태를 확인하기 전에는 다시 요청하지 마세요.');}finally{if(current(version)){pending.current=false;setBusy(false);}}
 }
 async function saveFlow(){
  if(!api||!loaded||pending.current||disabled||operationActive)return;if(!settings||!validProductSettings(settings)||!name.trim()||mode==='dated'&&(!startDate||!endDate||startDate>endDate)){setMessage('설정 이름과 입찰 금액·요일·시간·기간을 확인해 주세요.');return;}
  const data={name:name.trim(),settings,representativeKeyword:keyword.trim()||null,searchSurface:surface,device,schedule:{mode,startDate:mode==='dated'?startDate:null,endDate:mode==='dated'?endDate:null,endAction}};
  if(selected?.selected&&JSON.stringify(canonical(data))===JSON.stringify(canonical(Object.fromEntries(Object.keys(data).map(k=>[k,selected[k as keyof AdvertisingProfile]]))))){
   setSettingsDirty(false);setEditOpen(false);editorReturnSelection.current=null;setMessage('변경한 내용이 없어 기존 저장·적용 설정을 유지했습니다.');return;
  }
  const version=++mutationVersion.current;pending.current=true;setBusy(true);setMessage('설정을 저장하고 있습니다…');
  try{if(persistSettings&&!await persistSettings(settings)){if(current(version))setMessage('입찰 설정 저장 결과를 확인하지 못했습니다. 다시 불러와 확인한 뒤 계속해 주세요.');return;}if(!current(version))return;
   const result=await api.request({action:'save',...scope,profileId:!selected?crypto.randomUUID():selected.id,expectedRevision:!selected?0:selected.revision,operationId:crypto.randomUUID(),...data});
   if(!current(version))return;if(!matches(result)||!profile(result.item)){setMessage('입찰 설정 저장 후 프로필 결과를 확인하지 못했습니다. 자동 재저장·시작하지 않습니다. 목록을 확인해 주세요.');await load();return;}
   selectionRef.current=result.item.id;setSelection(result.item.id);const applied=await apply(result.item,version);if(!applied)return;fill(applied);editorReturnSelection.current=null;setSettingsDirty(false);setConfirmDelete(false);onSelected();
   setMessage('광고 설정을 저장했습니다. 아래 요약을 확인한 뒤 운영 시작을 눌러 주세요.');
  }catch{if(current(version)){setMessage('저장 또는 적용 결과를 확인하지 못했습니다. 자동 재전송하지 않습니다. 목록을 새로 확인해 주세요.');await load();}}
  finally{if(current(version)){pending.current=false;setBusy(false);}}
 }
 async function manage(action:'duplicate'|'delete'){
  if(!api||!selected||!loaded||pending.current||disabled||operationActive)return;const version=++mutationVersion.current;pending.current=true;setBusy(true);setMessage('');
  try{const x=await api.request({action,...scope,profileId:selected.id,expectedRevision:selected.revision,operationId:crypto.randomUUID(),...(action==='duplicate'?{newProfileId:crypto.randomUUID(),name:`${selected.name.slice(0,74)} 복사`}:{})});if(!current(version))return;if(!matches(x)){setMessage('처리 결과를 확인하지 못했습니다. 목록만 다시 확인합니다.');await load();return;}
   if(action==='delete'){selectionRef.current='';setSelection('');fill();setConfirmDelete(false);}else if(profile(x.item)){selectionRef.current=x.item.id;setSelection(x.item.id);fill(x.item);editorReturnSelection.current=x.item.id;setEditOpen(true);}
   setMessage(action==='delete'?'설정을 삭제했습니다. 과거 운영 기록은 유지됩니다.':'설정을 복제했습니다. 편집 후 저장하면 운영 설정에 적용됩니다.');await load();
  }catch{if(current(version)){setMessage('처리 결과를 확인하지 못했습니다. 목록을 확인해 주세요.');await load();}}finally{if(current(version)){pending.current=false;setBusy(false);}}
 }
 const editorInitial=selected?.settings??currentSettings;
 const editLocked=disabled||operationActive;
 function openEditor(asNew=false){
  if(busy||pending.current||!loaded||editLocked)return;
  editorReturnSelection.current=selectionRef.current;
  if(asNew){selectionRef.current='';setSelection('');fill();}else fill(selected);
  setMessage('');setEditOpen(true);
 }
 function cancelEdit(){if(!busy&&!pending.current)discardEdit();}
 function discardEdit(){
  const previous=editorReturnSelection.current??selectionRef.current,p=items.find(item=>item.id===previous);
  selectionRef.current=p?.id??'';setSelection(selectionRef.current);fill(p);editorReturnSelection.current=null;setMessage('');onEditCancelled?.();
 }
 const editor=<div className="setup-editor">
 <fieldset disabled={!loaded||busy||editLocked}><legend>PC 쇼핑검색</legend><div className="simple-settings-grid"><label>설정 이름<input value={name} maxLength={80} onChange={e=>{changed();setName(e.target.value);}}/></label><label>대표 키워드<input value={keyword} maxLength={100} placeholder="예: 보조배터리" onChange={e=>{changed();setKeyword(e.target.value);}}/></label></div>{(surface!=='shopping'||device!=='pc')&&<p role="alert">이 설정은 현재 실행을 지원하지 않습니다. PC 쇼핑검색으로 새 설정을 만들어 주세요.</p>}</fieldset>
 <fieldset disabled={!loaded||busy||editLocked}><legend>반복·종료 동작</legend><div className="simple-settings-grid"><label>반복<select value={mode} onChange={e=>{changed();setMode(e.target.value as typeof mode);}}><option value="weekly">매주 반복</option><option value="dated">지정 기간</option></select></label>{mode==='dated'&&<><label>시작 날짜<input type="date" value={startDate} onChange={e=>{changed();setStartDate(e.target.value);}}/></label><label>종료 날짜<input type="date" min={startDate} value={endDate} onChange={e=>{changed();setEndDate(e.target.value);}}/></label></>}<label>일정 종료 동작<select aria-label="일정 종료 동작" value={endAction} onChange={e=>{changed();setEndAction(e.target.value as typeof endAction);}}><option value="stop_ad">입찰 중지·그룹 광고 OFF</option><option value="bid_only">입찰 조정만 중지·광고 유지</option></select></label></div></fieldset>
 {renderSettings?.({initial:editorInitial,editorKey:`${context}:${selection}:${selected?.revision??JSON.stringify(currentSettings)}`,disabled:busy||editLocked||!loaded,stage:undefined,onChange:v=>{setEditedSettings(v);if(v&&editorInitial&&JSON.stringify(canonical(v))!==JSON.stringify(canonical(editorInitial)))setSettingsDirty(true);}})}
 <KeywordCandidates key={`keywords:${context}`} scope={scope} identity={identity} read={api?.keywords} currentKeyword={keyword.trim()||null} savedKeyword={selected?.representativeKeyword??null} readDisabled={!loaded||busy} disabled={!loaded||busy||editLocked} onChoose={v=>{changed();setKeyword(v);}}/>
 <p className="scope-note">설정 저장만으로 광고를 시작하지 않습니다. 그룹 광고 OFF는 같은 그룹의 다른 상품에도 영향을 줍니다.</p>
 {editLocked&&<p role="status">운영 또는 예약이 등록된 설정은 먼저 운영을 중지한 뒤 수정해 주세요.</p>}
 <p role="status" aria-live="polite">{busy?'설정 저장·적용 확인 중…':message}</p>
 <div className="settings-dialog-actions"><button type="button" className="primary-action" disabled={!loaded||busy||editLocked||!settings} onClick={()=>void saveFlow()}>{busy?'저장 중…':selected?'변경 저장':'설정 완료'}</button></div>
 </div>;
 return <section className="saved-advertising-profiles advertising-setup-flow" data-existing={!!selected} data-editing={editOpen} data-dirty={settingsDirty} aria-label="그룹별 저장 광고 설정"><div className="profile-heading" data-operation-step="3" tabIndex={-1}><h3>3. 조건·일정 설정</h3><div className="settings-heading-actions">{selected&&<button type="button" disabled={busy||editLocked||!loaded} onClick={()=>openEditor()}>설정 변경</button>}<button type="button" disabled={busy||editLocked||!loaded} onClick={()=>openEditor(true)}>운영 설정 추가</button><button type="button" disabled={!api||busy||loading} aria-busy={loading} onClick={()=>void load()}>목록 새로고침</button></div></div>
 {!selected&&executionState?.known&&executionState.running&&<p className="scope-note">저장 설정을 선택하지 않아도 이 상품에 기존 실행 규칙이 있을 수 있습니다. 위 현재 운영 확인에서 적용된 금액·시간표와 중지 기능을 확인하세요.</p>}
 {!api?<p role="status">저장 설정 연결을 준비하고 있습니다.</p>:<>
 <div className="profile-selection" hidden={loaded&&items.length===0}><label>사용할 저장 설정<select aria-label="사용할 저장 설정" value={selection} disabled={!loaded||busy||editLocked} onChange={e=>void choose(e.target.value)}><option value="">새 설정 만들기</option>{items.map(p=><option value={p.id} key={p.id}>{p.name}{p.selected?' · 적용됨':''}</option>)}</select></label>{selected&&<button type="button" disabled={busy||editLocked||!loaded} onClick={()=>setConfirmDelete(true)}>설정 삭제</button>}</div>
 {confirmDelete&&<div role="alert"><p>‘{selected?.name}’ 설정을 삭제할까요? 운영 중인 설정은 먼저 중지해야 합니다. 저장 설정만 삭제하며 네이버 광고는 삭제하지 않습니다.</p><button type="button" disabled={busy||editLocked||!loaded} onClick={()=>void manage('delete')}>설정 삭제 확정</button><button type="button" onClick={()=>setConfirmDelete(false)}>취소</button></div>}
 {selected&&<section className="setup-profile-summary" aria-label="선택 설정 요약"><h4>{selected.name}</h4><p><strong>{selected.representativeKeyword||'대표 키워드 미확정'}</strong> · {selected.device==='pc'?'PC':selected.device==='mobile'?'모바일':'PC·모바일'} · {selected.searchSurface==='shopping'?'쇼핑검색':'통합검색'}</p><p>입찰가 {selected.settings.minBid.toLocaleString('ko-KR')}~{selected.settings.maxBid.toLocaleString('ko-KR')}원 · 1회 변경 {selected.settings.maxChange.toLocaleString('ko-KR')}원</p><p>PC 목표 {[...new Set(selected.settings.windows.map(w=>w.pcRank))].join('·')}위 · 입찰 조정 중지 기준 {selected.settings.dailyBudget?.toLocaleString('ko-KR')}원</p><p>{selected.schedule.mode==='dated'?`${selected.schedule.startDate} ~ ${selected.schedule.endDate}`:'매주 반복'} · {windowSummary(selected.settings)}</p><p>{selected.schedule.endAction==='stop_ad'?'일정 종료 시 그룹 광고 OFF':'일정 종료 시 입찰 조정만 중지'}</p>{!selected.selected&&<p>아직 적용 전입니다. 운영 시작에서 최종 확인한 뒤 적용합니다.</p>}</section>}

 {selected&&<ProfileExecutionPanel key={`execution:${context}:${selected.id}:${selected.revision}:${statusVersion}`} api={profileExecution} scheduleStatus={advertisingSchedule} identity={identity} scope={scope} profileId={selected.id} revision={selected.revision} selected={selected.selected} endAction={selected.schedule.endAction} supported={selected.device==='pc'&&selected.searchSurface==='shopping'} disabled={busy||editLocked||!loaded} hideStart executionState={executionState} onOperationStatus={phase=>setOperationStatus(old=>old?.key===operationKey&&old.phase===phase?old:{key:operationKey,phase})} schedule={selected.schedule} windows={selected.settings.windows} onStarted={onSelected}/>}
 {selected&&<section className="setup-start-step" data-operation-step="4" tabIndex={-1} aria-label="운영 시작 검토"><h4>4. 검토 후 시작</h4><p>위에 요약된 저장 설정으로 광고 준비·예약 내용을 최종 확인한 뒤 시작합니다.</p><div className="setup-summary-actions"><button type="button" className="primary-action" disabled={busy||disabled||!loaded||editOpen||!profileExecution||operationActive} onClick={()=>void requestStart()}>{startLabel}</button></div></section>}
 {!selected&&<div className="empty-operation"><h4>광고 운영 설정을 추가해 주세요.</h4><p>‘운영 설정 추가’에서 키워드·입찰 조건·시간표를 작성하면 이곳에 설정 요약이 표시됩니다.</p></div>}
 {editLocked&&selected&&<p className="scope-note">운영·예약 중에는 설정 변경이 잠깁니다. 위 운영 중지 또는 예약 취소 후 수정할 수 있습니다.</p>}
 {activeView&&editOpen&&!startReview&&<AdvertisingSettingsDialog title={selected?'광고 운영 설정 수정':'광고 운영 설정 추가'} busy={busy||loading} onCancel={cancelEdit}>{editor}</AdvertisingSettingsDialog>}

 {selected&&<div className="profile-management"><div className="profile-actions"><button type="button" disabled={busy||editLocked||!loaded} onClick={()=>void manage('duplicate')}>복제</button></div></div>}
 {selected&&<section aria-label="대표 키워드 현재 순위"><h4>대표 키워드 현재 순위</h4><ShoppingRankPanel auto key={`${context}:${selected.id}:${selected.revision}`} api={shoppingRank} identity={identity} scope={scope} profileId={selected.id} disabled={busy||!loaded}/></section>}
 </>}
 {activeView&&startReview&&<OperationStartConfirmation profile={startReview.profile} plan={startReview.plan} busy={busy} onConfirm={()=>void confirmReviewedStart()} onCancel={()=>setStartReview(null)}/>}
 <p role="status" aria-live="polite">{busy?'저장·적용·운영 상태 확인 중…':loading?'목록 확인 중…':message}</p></section>;
}
