import {profileDeleteMessage} from './profile-delete-result';
import {StartReadiness} from './start-readiness';
import type {CampaignAdvertisingApi} from './campaign-advertising-panel';
import {readEditorDraft,writeEditorDraft,clearEditorDraft,type EditorDraft} from './editor-draft';
import {readGroupStartTargets,startReviewedGroups,preflightReviewedGroups,type GroupStartTarget,type GroupStartResult} from './group-start-flow';
import {KeywordOverview} from './keyword-overview';
import {GroupAdvertisingPanel,type GroupAdvertisingApi} from './group-advertising-panel';
import {KeywordOperations} from './keyword-operations';
import {AdvertisingSettingsDialog} from './advertising-settings-dialog';
import {OperationStartConfirmation} from './operation-start-confirmation';
import {prepareStartPlan,applyStartPlan,previewStartPlan,executeReviewedPreparation,startTiming,type StartPlan,type StartPreview} from './operation-start-flow';
import type {CrossExclusionApi} from './cross-exclusion-panel';
import {ProfileExecutionPanel,type ProfileExecutionApi,type AdvertisingScheduleApi} from './profile-execution-panel';
import {ShoppingRankPanel,type ShoppingRankApi} from './shopping-rank-panel';
import {useEffect,useRef,useState,useCallback,useMemo,type ReactNode} from 'react';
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
export type SetupWizard={step:2|3|4;onStepChange:(step:number)=>void;onDirty:()=>void};
export type SettingsEditorSlot={initial:ProductSettings|null;editorKey:string;disabled:boolean;stage?:2|3|4;onChange:(settings:ProductSettings|null)=>void;onSaveBlocked:(blocked:boolean)=>void};
export function SavedAdvertisingProfiles({api,identity,scope,currentSettings,disabled=false,onSelected,onSaved,onViewOperations,onEditCancelled,onSelectionState,shoppingRank,profileExecution,advertisingSchedule,renderSettings,persistSettings,readCurrentSettings,preparation,initialProfileId,crossApi,groupAdvertising,executionState,activeView=true,wizard,studio=false,bidProduct,onOpenReservation,onBusyChange,campaignAdvertising}:{bidProduct?:string;onOpenReservation?:()=>void;studio?:boolean;api?:AdvertisingProfilesApi;identity:{actorId:string;sessionId:string};scope:ProfileScope;currentSettings:ProductSettings|null;disabled?:boolean;onSelected:()=>void;onSaved?:(profile:AdvertisingProfile)=>void;onViewOperations?:()=>void;onEditCancelled?:()=>void;onSelectionState:(selected:ProfileSelectionState)=>void;shoppingRank?:ShoppingRankApi;profileExecution?:ProfileExecutionApi;advertisingSchedule?:AdvertisingScheduleApi;renderSettings?:(input:SettingsEditorSlot)=>ReactNode;persistSettings?:(settings:ProductSettings)=>Promise<boolean>;readCurrentSettings?:()=>Promise<ProductSettings|null|undefined>;preparation?:ReactNode;initialProfileId?:string;activeView?:boolean;wizard?:SetupWizard;onBusyChange?:(busy:boolean)=>void;campaignAdvertising?:CampaignAdvertisingApi;crossApi?:CrossExclusionApi;groupAdvertising?:GroupAdvertisingApi;executionState?:{known:boolean;running:boolean}}){
 const [storedDraft,setStoredDraft]=useState<EditorDraft|null>(null),[draftInitial,setDraftInitial]=useState<ProductSettings|null>(null),[editorEpoch,setEditorEpoch]=useState(0);
 const [saveBlocked,setSaveBlocked]=useState(false),[intent,setIntent]=useState<'now'|'scheduled'>('scheduled'),[preparationReady,setPreparationReady]=useState(false),[preparationEpoch,setPreparationEpoch]=useState(0);
 const wizardReviewKey=useRef(''),wizardIntentInitialized=useRef(false);
 const invalidatePreparation=useCallback(()=>{setStartReview(null);setPreparationEpoch(n=>n+1);},[]);
 const [completion,setCompletion]=useState<{kind:'running'|'reserved';start:number|null;end:number|null}|null>(null);
 const [groupResults,setGroupResults]=useState<GroupStartResult[]>([]);
 const [keywordToolsOpen,setKeywordToolsOpen]=useState(false);
 const [items,setItems]=useState<AdvertisingProfile[]>([]),[selection,setSelection]=useState(''),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[message,setMessage]=useState(''),[statusVersion,setStatusVersion]=useState(0);
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const [name,setName]=useState('기본 운영'),[keyword,setKeyword]=useState(''),[surface,setSurface]=useState<'shopping'|'integrated'>('shopping'),[device,setDevice]=useState<'pc'|'mobile'|'both'>('pc'),[mode,setMode]=useState<'weekly'|'dated'>('weekly'),[startDate,setStartDate]=useState(''),[endDate,setEndDate]=useState(''),[endAction,setEndAction]=useState<'bid_only'|'stop_ad'>('stop_ad');
 const [bidCap,setBidCap]=useState<string|null>(null),[bidLimit,setBidLimit]=useState<string|null>(null);
 const [editedSettings,setEditedSettings]=useState<ProductSettings|null>(null),[confirmDelete,setConfirmDelete]=useState(false),[settingsDirty,setSettingsDirty]=useState(false),[editOpen,setEditOpen]=useState(false);
 const [operationStatus,setOperationStatus]=useState<{key:string;phase:string}|null>(null);
 const [startReview,setStartReview]=useState<{profile:AdvertisingProfile;plan:StartPlan|null;preview?:StartPreview;targets?:GroupStartTarget[];selectedGroups?:string[];context:string}|null>(null);
 const active=useRef(true),pending=useRef(false),loadingContext=useRef<string|null>(null),requestVersion=useRef(0),mutationVersion=useRef(0),selectionRef=useRef(''),initialized=useRef(false);
 const editorReturnSelection=useRef<string|null>(null);
 const requestedProfile=useRef(initialProfileId),openedProfileRequest=useRef<string|undefined>(undefined);requestedProfile.current=initialProfileId;
 const context=[identity.actorId,identity.sessionId,scope.connectionId,scope.campaignId,scope.groupId,scope.productId].join(':'),currentContext=useRef(context);currentContext.current=context;
 useEffect(()=>{onBusyChange?.(busy||loading);},[busy,loading,onBusyChange]);
 const selected=items.find(p=>p.id===selection),baseSettings=selected?.settings??currentSettings;
 const maxBid=Number(bidCap??baseSettings?.maxBid),dailyBudget=Number(bidLimit??baseSettings?.dailyBudget);
 const bidSettings=useMemo(()=>bidProduct&&baseSettings?{...baseSettings,maxBid,dailyBudget,windows:baseSettings.windows.map(window=>({...window,maxBid:window.maxBid===baseSettings.maxBid?maxBid:Math.min(window.maxBid,maxBid)}))}:null,[bidProduct,baseSettings,maxBid,dailyBudget]);
 const settings=bidProduct?bidSettings:renderSettings?editedSettings:currentSettings;
 const wizardSaved=!!selected?.selected&&!settingsDirty&&!!settings;
 useEffect(()=>{if(wizard?.step===3)wizard.onStepChange(2);},[wizard?.step]);
 const operationKey=context+':'+selected?.id+':'+selected?.revision,operationPhase=operationStatus?.key===operationKey?operationStatus.phase:null;
 const operationActive=!!operationPhase&&['initializing','bootstrap_stopped','running','stop_sending','stopped','off_sending','off_confirmed','campaign_on_sending','on_sending','on_confirmed','resume_sending'].includes(operationPhase);
 const startLabel=operationActive&&!settingsDirty?(operationPhase==='off_confirmed'?'예약 등록됨':'운영 중'):'운영 시작';
 const matches=(v:unknown):v is Record<string,unknown>=>object(v)&&v.status==='ready'&&v.actorId===identity.actorId&&v.sessionId===identity.sessionId&&Object.entries(scope).every(([k,x])=>v[k]===x);
 function fill(p?:AdvertisingProfile){setEditOpen(false);setEditedSettings(p?.settings??currentSettings);setBidCap(null);setBidLimit(null);setName(p?.name??'기본 운영');setKeyword(p?.representativeKeyword??'');setSurface(p?.searchSurface??'shopping');setDevice(p?.device??'pc');setMode(p?.schedule.mode??'weekly');setStartDate(p?.schedule.startDate??'');setEndDate(p?.schedule.endDate??'');setEndAction(p?.schedule.endAction??'stop_ad');setSettingsDirty(false);setDraftInitial(null);setStoredDraft(readEditorDraft(identity.actorId,scope));}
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
 useEffect(()=>{active.current=true;pending.current=false;loadingContext.current=null;initialized.current=false;wizardIntentInitialized.current=false;selectionRef.current='';editorReturnSelection.current=null;setEditOpen(false);mutationVersion.current++;setItems([]);setSelection('');setLoaded(false);setBusy(false);setLoading(false);setConfirmDelete(false);setStartReview(null);setEditedSettings(null);onSelectionState('loading');void load();return()=>{active.current=false;requestVersion.current++;mutationVersion.current++;};},[api,identity.actorId,identity.sessionId,scope.connectionId,scope.campaignId,scope.groupId,scope.productId]);
 useEffect(()=>{if(!initialProfileId||openedProfileRequest.current===initialProfileId||!loaded||pending.current)return;const p=items.find(x=>x.id===initialProfileId);if(p){openedProfileRequest.current=initialProfileId;selectionRef.current=p.id;setSelection(p.id);fill(p);}},[initialProfileId,loaded]);
 const viewState=useRef({active:activeView});
 if(viewState.current.active!==activeView){viewState.current.active=activeView;mutationVersion.current++;}
 useEffect(()=>{if(!activeView){setCompletion(null);const cancelled=pending.current||startReview!==null;if(editOpen)discardEdit();setStartReview(null);setBusy(false);pending.current=false;if(cancelled)setMessage('시작 확인을 취소했습니다. 운영 상태를 확인한 뒤 다시 시작해 주세요.');}},[activeView]);
 const current=(version:number)=>active.current&&viewState.current.active&&context===currentContext.current&&version===mutationVersion.current;
 useEffect(()=>{const draftSettings=settings??draftInitial??selected?.settings??currentSettings;if(!settingsDirty||!draftSettings||!loaded)return;const value:EditorDraft={version:1,profileId:selected?.id??null,baseRevision:selected?.revision??0,updatedAt:Date.now(),name,keyword,settings:draftSettings,device,surface,schedule:{mode,startDate:mode==='dated'?startDate:null,endDate:mode==='dated'?endDate:null,endAction}};writeEditorDraft(identity.actorId,scope,value);},[settingsDirty,settings,name,keyword,device,surface,mode,startDate,endDate,endAction,loaded,context,selected?.id,selected?.revision]);
 function restoreDraft(){if(!storedDraft)return;if(storedDraft.profileId!==(selected?.id??null)||storedDraft.baseRevision!==(selected?.revision??0)){setMessage('저장 설정 버전이 바뀌었습니다. 작성본을 자동 적용하지 않습니다. 현재 조건과 비교한 뒤 다시 작성하세요.');return;}const d=storedDraft;setName(d.name);setKeyword(d.keyword);setEditedSettings(d.settings);setDraftInitial(d.settings);setDevice(d.device);setSurface(d.surface);setMode(d.schedule.mode);setStartDate(d.schedule.startDate??'');setEndDate(d.schedule.endDate??'');setEndAction(d.schedule.endAction);setEditorEpoch(n=>n+1);changed();wizard?.onStepChange(2);setMessage('임시 작성본을 복원했습니다. 저장·시작 전 조건을 검토하세요.');}
 const changed=()=>{setCompletion(null);setStartReview(null);wizardReviewKey.current='';setSettingsDirty(true);setMessage('');wizard?.onDirty();};
 function showReview(){setEditOpen(false);}
 async function apply(p:AdvertisingProfile,version:number,refreshDraft=false):Promise<AdvertisingProfile|null>{
  if(!api||!current(version))return null;
  if(!p.selected||refreshDraft){const result=await api.request({action:'select',...scope,profileId:p.id,expectedRevision:p.revision,operationId:crypto.randomUUID()});if(!current(version))return null;
   if(!matches(result)||!profile(result.item)||result.item.id!==p.id||!result.item.selected){setMessage('적용 결과를 확인하지 못했습니다. 요청을 반복하지 않고 목록만 다시 확인합니다.');await load();return null;}p=result.item;}
  const rows=await load();if(!current(version))return null;const verified=rows?.find(x=>x.id===p.id&&x.revision===p.revision&&x.selected);
  if(!verified){setMessage('선택 설정의 최신 적용 상태를 확인하지 못했습니다. 운영을 시작하지 않았습니다.');return null;}
  // Selecting a profile also advances the server draft revision. Refresh the
  // parent's CAS receipt without remounting this editor or changing its step.
  if(readCurrentSettings){const appliedSettings=await readCurrentSettings();if(!current(version))return null;if(appliedSettings===undefined||JSON.stringify(canonical(appliedSettings))!==JSON.stringify(canonical(verified.settings))){setMessage('설정은 저장됐지만 최신 적용 상태를 확인하지 못했습니다. 다시 조회해 주세요.');return null;}}
  return verified;
 }
 function choose(id:string){if(pending.current||disabled)return;if(settingsDirty&&!window.confirm('작성본은 임시 보관됩니다. 다른 설정으로 이동할까요?'))return;if(!id){openEditor(true);return;}const p=items.find(x=>x.id===id);selectionRef.current=id;setSelection(id);setConfirmDelete(false);setMessage('');fill(p);}
 async function start(p:AdvertisingProfile,version:number){
  if(!profileExecution||!current(version))return;if(p.device!=='pc'||p.searchSurface!=='shopping'){setMessage('현재 운영은 PC 쇼핑검색 설정만 지원합니다.');return;}
  const x=await profileExecution.start({...scope,profileId:p.id,expectedProfileRevision:p.revision,operationId:crypto.randomUUID(),...(p.schedule.endAction==='stop_ad'?{manageAdvertising:true as const}:{})});if(!current(version))return;
  if(!object(x)||x.status!=='ready'||x.actorId!==identity.actorId||x.sessionId!==identity.sessionId||x.connectionId!==scope.connectionId||x.productId!==scope.productId||x.profileId!==p.id||x.profileRevision!==p.revision){
   const reason=object(x)?x.reason:null;const campaignErrors:Record<string,string>={ad_off:'상품 소재가 OFF입니다. 상품 상세의 소재 스위치를 ON으로 변경한 뒤 시작·예약을 등록해 주세요.',campaign_schedule_conflict:'같은 캠페인의 그룹은 광고 시간표를 동일하게 맞춰 주세요. 캠페인 ON/OFF는 전체 그룹에 적용됩니다.',advertising_prepared_start_unconfirmed:'캠페인·그룹 ON은 확인했지만 자동입찰 시작은 확인하지 못했습니다. 현재 광고 상태와 순위 수집·예산 조건을 확인해 주세요.',group_unavailable:'광고그룹 상태 또는 변경 권한을 확인하지 못해 운영을 시작하지 않았습니다.',group_on_unconfirmed:'광고그룹 ON 결과가 불확실해 자동입찰을 시작하지 않았습니다. 광고 상태를 확인해 주세요.',campaign_unavailable:'상위 캠페인 상태 또는 변경 권한을 확인하지 못해 운영을 시작하지 않았습니다.',campaign_busy:'같은 캠페인의 자동입찰 또는 미확정 요청 때문에 캠페인을 켜지 못했습니다. 운영 상태를 확인해 주세요.',campaign_on_unconfirmed:'캠페인 ON 결과가 불확실해 운영을 시작하지 않았습니다. 캠페인 상태를 확인해 주세요. 자동 재전송하지 않습니다.'};setMessage(typeof reason==='string'&&campaignErrors[reason]?campaignErrors[reason]:reason==='cross_exclusion_not_ready'?'광고 준비가 바뀌어 시작을 보류했습니다. 운영 시작을 다시 눌러 최신 내용을 확인해 주세요.':reason==='profile_not_applied'?'현재 입찰 설정과 저장 설정이 다릅니다. 현재 설정을 다시 적용하고 교차 제외 계획을 검토해 주세요.':reason==='rank_source_not_ready'?'설정은 저장·적용됐습니다. 순위 수집 연결을 확인한 뒤 운영 ON을 눌러 주세요.':'운영 요청 결과를 확인하지 못했습니다. 상태를 확인하기 전에는 다시 요청하지 마세요.');if(reason==='cross_exclusion_not_ready'||reason==='profile_not_applied')showReview();setStatusVersion(n=>n+1);return;
  }
  if(p.schedule.endAction==='stop_ad'&&x.advertisingScheduleArmed===true&&['running','off_confirmed'].includes(String(x.advertisingSchedulePhase))){const t=startTiming(p);setCompletion({kind:x.advertisingSchedulePhase==='off_confirmed'?'reserved':'running',start:t.startsAtMs,end:t.endsAtMs});}
  setMessage(p.schedule.endAction==='stop_ad'?(x.advertisingScheduleArmed===true?(x.advertisingSchedulePhase==='running'?'캠페인 ON과 자동입찰 시작을 확인했습니다.':x.advertisingSchedulePhase==='off_confirmed'?'예약 등록과 광고 OFF를 확인했습니다. 저장한 시작 시각에 자동으로 켭니다.':'예약 등록을 확인했습니다. 아래 실제 운영 상태를 확인하세요.'):'광고 시작 또는 예약 완료를 확인하지 못했습니다. 아래 상태를 확인해 주세요.'):'운영을 켰습니다. 광고 스위치는 유지하며 일정에 따라 입찰을 조정합니다.');setStatusVersion(n=>n+1);onSelected();
 }
 async function reviewStart(p:AdvertisingProfile,version:number){
  if(!current(version))return;if(startTiming(p).startsAtMs===null){setMessage('설정한 운영 기간이 끝났거나 다음 운영 시간이 없습니다. 시간표를 수정해 주세요.');return;}
  setGroupResults([]);setMessage('광고 시작에 필요한 설정을 확인하고 있습니다…');
  try{const input={api:crossApi!,profiles:api!,identity,scope,profile:p,current:()=>current(version)};const preview=crossApi&&api&&groupAdvertising?await previewStartPlan(input):undefined;const plan=!preview&&crossApi&&api?await prepareStartPlan(input):null;const targets=preview&&preview.groups.length>1?await readGroupStartTargets({api:api!,identity,scope,preview,current:()=>current(version)}):undefined;if(current(version)){setMessage('');setStartReview({profile:p,plan,preview,targets,selectedGroups:[scope.groupId],context});}}
  catch(error){if(current(version))setMessage(error instanceof Error?error.message:'광고 시작 준비를 확인하지 못했습니다.');}
 }
 async function confirmReviewedStart(){
  const review=startReview;if(!review||review.context!==context||pending.current)return;if(wizard){const timing=startTiming(review.profile);if(!preparationReady||intent==='scheduled'&&timing.inside||intent==='now'&&!timing.inside||review.targets?.some(t=>review.selectedGroups?.includes(t.scope.groupId)&&(intent==='now'?!startTiming(t.profile).inside:startTiming(t.profile).inside))){setMessage('실행 방식과 운영 시각·준비 상태를 다시 확인해 주세요.');return;}}const version=++mutationVersion.current;pending.current=true;setBusy(true);setMessage('광고 준비 적용과 예약·광고 상태를 확인하고 있습니다…');
  const targets=review.targets?.filter(t=>review.selectedGroups?.includes(t.scope.groupId));
  let preparationAttempted=false;
  try{setMessage('선택한 모든 그룹의 권한·순위 수집·광고비를 먼저 점검하고 있습니다…');await preflightReviewedGroups({targets:targets??[{scope,profile:review.profile}],api:profileExecution,identity,current:()=>current(version)});if(!current(version))return;if(review.preview){if(!crossApi||!api||!groupAdvertising)throw Error('광고 준비 연결을 확인해 주세요.');preparationAttempted=true;await executeReviewedPreparation({campaignApi:campaignAdvertising,api:crossApi,profiles:api,groupApi:groupAdvertising,identity,scope,profile:review.profile,preview:review.preview,managedStartGroups:targets?.filter(t=>t.profile.schedule.endAction==='stop_ad').map(t=>t.scope.groupId),current:()=>current(version),progress:value=>{if(current(version))setMessage(value);}});}else if(review.plan){if(!crossApi)throw Error('광고 준비 연결을 확인해 주세요.');preparationAttempted=true;await applyStartPlan({api:crossApi,identity,scope,plan:review.plan,current:()=>current(version)});}if(current(version)){if(targets&&targets.length>1&&profileExecution&&api){const results=await startReviewedGroups({targets,api:profileExecution,profiles:api,identity,current:()=>current(version),onResult:rows=>{if(current(version))setGroupResults(rows);}});if(current(version)){if(results.every(r=>r.status==='running'||r.status==='reserved')){const t=startTiming(review.profile);setCompletion({kind:results.some(r=>r.status==='reserved')?'reserved':'running',start:t.startsAtMs,end:t.endsAtMs});}setMessage(`그룹 처리 완료: 시작 ${results.filter(r=>r.status==='running').length} · 예약 ${results.filter(r=>r.status==='reserved').length} · 확인 필요 ${results.filter(r=>r.status==='attention').length} · 미처리 ${results.filter(r=>r.status==='not_attempted').length}`);setStatusVersion(n=>n+1);onSelected();}}else await start(review.profile,version);}}
  catch(error){if(current(version))setMessage((error instanceof Error?error.message:'시작 결과를 확인하지 못했습니다.')+(preparationAttempted?' 준비 중 변경한 그룹은 OFF일 수 있습니다. 광고 상태를 확인한 뒤 다시 진행해 주세요.':''));}
  finally{if(current(version)){setStartReview(null);pending.current=false;setBusy(false);}}
 }
 async function requestStart(){if(selected&&!editOpen&&!settingsDirty)await operate();}
 async function operate(saved?:AdvertisingProfile){const target=saved??selected;if(!api||!loaded||pending.current||disabled||!target||!profileExecution||settingsDirty&&!saved)return;const version=++mutationVersion.current;pending.current=true;setBusy(true);setMessage('');try{let refreshDraft=false;if(readCurrentSettings){const fresh=await readCurrentSettings();if(!current(version))return;if(fresh===undefined){setMessage('현재 입찰 설정을 확인하지 못해 운영을 시작하지 않았습니다. 설정을 다시 조회해 주세요.');return;}refreshDraft=JSON.stringify(canonical(fresh))!==JSON.stringify(canonical(target.settings));}const p=await apply(target,version,refreshDraft);if(p){if(refreshDraft)onSelected();await reviewStart(p,version);}}catch{if(current(version))setMessage('운영 요청 결과를 확인하지 못했습니다. 상태를 확인하기 전에는 다시 요청하지 마세요.');}finally{if(current(version)){pending.current=false;setBusy(false);}}
 }
 async function saveFlow(refreshParent=true):Promise<AdvertisingProfile|null>{
  if(!api||!loaded||pending.current||disabled||operationActive||saveBlocked)return null;if(!settings||!validProductSettings(settings)||!name.trim()||mode==='dated'&&(!startDate||!endDate||startDate>endDate)){setMessage('설정 이름과 입찰 금액·요일·시간·기간을 확인해 주세요.');return null;}
  const data={name:name.trim(),settings,representativeKeyword:keyword.trim()||null,searchSurface:surface,device,schedule:{mode,startDate:mode==='dated'?startDate:null,endDate:mode==='dated'?endDate:null,endAction}};
  if(selected?.selected&&JSON.stringify(canonical(data))===JSON.stringify(canonical(Object.fromEntries(Object.keys(data).map(k=>[k,selected[k as keyof AdvertisingProfile]]))))){
   clearEditorDraft(identity.actorId,scope);setStoredDraft(null);setDraftInitial(null);setSettingsDirty(false);setEditOpen(false);editorReturnSelection.current=null;setMessage(wizard?'설정이 저장돼 있습니다. 시작·예약 검토를 눌러 계속 진행하세요.':'설정이 저장돼 있습니다. 다음을 눌러 계속 진행하세요. 시작·예약 등록은 최종 검토에서 완료합니다.');onSaved?.(selected);return selected;
  }
  const version=++mutationVersion.current;pending.current=true;setBusy(true);setMessage('설정을 저장하고 있습니다…');
  if(wizard)setDraftInitial(settings);
  try{if(persistSettings&&!await persistSettings(settings)){if(current(version))setMessage('입찰 설정 저장 결과를 확인하지 못했습니다. 다시 불러와 확인한 뒤 계속해 주세요.');return null;}if(!current(version))return null;
   const result=await api.request({action:'save',...scope,profileId:!selected?crypto.randomUUID():selected.id,expectedRevision:!selected?0:selected.revision,operationId:crypto.randomUUID(),...data});
   if(!current(version))return null;if(!matches(result)||!profile(result.item)){setMessage('입찰 설정 저장 후 프로필 결과를 확인하지 못했습니다. 자동 재저장·시작하지 않습니다. 목록을 확인해 주세요.');await load();return null;}
   selectionRef.current=result.item.id;setSelection(result.item.id);const applied=await apply(result.item,version);if(!applied)return null;fill(applied);clearEditorDraft(identity.actorId,scope);setStoredDraft(null);editorReturnSelection.current=null;setSettingsDirty(false);setConfirmDelete(false);if(refreshParent)onSelected();
   setMessage(bidProduct?'설정을 저장했습니다.':wizard?'설정 저장됨 · 예약 없음. 시작·예약 검토에서 시작 또는 예약을 확정하세요.':'설정 저장됨 · 예약 없음. 다음을 눌러 마지막 화면에서 시작·예약을 확정하세요.');onSaved?.(applied);return applied;
  }catch{if(current(version)){setMessage('저장 또는 적용 결과를 확인하지 못했습니다. 자동 재전송하지 않습니다. 목록을 새로 확인해 주세요.');await load();}}
  finally{if(current(version)){pending.current=false;setBusy(false);}}
  return null;
 }
 async function deleteProfile(){
  if(!api||!selected||!loaded||pending.current||disabled||operationActive)return;const version=++mutationVersion.current;pending.current=true;setBusy(true);setMessage('');
  try{
   const x=await api.request({action:'delete',...scope,profileId:selected.id,expectedRevision:selected.revision,operationId:crypto.randomUUID()}).catch(()=>null);
   if(!current(version))return;
   if(!matches(x)||x.item!==null){
    const blocked=profileDeleteMessage(x);
    if(blocked){setConfirmDelete(false);setMessage(blocked);return;}
    const rows=await load();
    if(!current(version))return;
    if(!rows||rows.some(p=>p.id===selected.id)){setConfirmDelete(false);setMessage('삭제 결과를 확인하지 못했습니다. 목록을 새로고침해 주세요.');return;}
   }
   selectionRef.current='';setSelection('');fill();if(storedDraft?.profileId===selected.id){clearEditorDraft(identity.actorId,scope);setStoredDraft(null);}setConfirmDelete(false);setMessage('설정을 삭제했습니다. 과거 운영 기록은 유지됩니다.');onEditCancelled?.();await load();
  }catch{if(current(version)){setMessage('처리 결과를 확인하지 못했습니다. 목록을 확인해 주세요.');await load();}}finally{if(current(version)){pending.current=false;setBusy(false);}}
 }
 const editorInitial=draftInitial??selected?.settings??currentSettings;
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
 <fieldset disabled={!loaded||busy||editLocked}><legend>반복·종료 동작</legend><div className="simple-settings-grid"><label>반복<select aria-label="반복" value={mode==='dated'&&startDate===today&&endDate===today?'today':mode} onChange={e=>{changed();if(e.target.value==='today'){setMode('dated');setStartDate(today);setEndDate(today);}else{setMode(e.target.value as typeof mode);if(e.target.value==='dated'&&startDate===today&&endDate===today)setEndDate('');}}}><option value="weekly">반복 (매주)</option><option value="today">당일</option><option value="dated">지정 기간</option></select></label>{mode==='dated'&&startDate===today&&endDate===today&&<p>당일 · {today} (한국 시간). 오늘의 운영 요일·시간을 확인해 주세요. 다음 날 종료 구간은 오늘 자정까지만 운영합니다.</p>}{mode==='dated'&&<><label>시작 날짜<input type="date" value={startDate} onChange={e=>{changed();setStartDate(e.target.value);}}/></label><label>종료 날짜<input type="date" min={startDate} value={endDate} onChange={e=>{changed();setEndDate(e.target.value);}}/></label><button type="button" disabled={!startDate} onClick={()=>{const next=new Date(startDate+'T00:00:00Z');if(Number.isFinite(next.getTime())){changed();next.setUTCDate(next.getUTCDate()+1);setEndDate(next.toISOString().slice(0,10));}}}>시작일 다음 날로 종료 날짜 설정</button></>}<label>일정 종료 동작<select aria-label="일정 종료 동작" value={endAction} onChange={e=>{changed();setEndAction(e.target.value as typeof endAction);}}><option value="stop_ad">입찰 중지·캠페인·등록 그룹·상품 소재 OFF</option><option value="bid_only">입찰 조정만 중지·광고 유지</option></select></label></div></fieldset>
 {renderSettings?.({initial:editorInitial,editorKey:`${context}:${selection}:${selected?.revision??JSON.stringify(currentSettings)}:${editorEpoch}`,disabled:busy||editLocked||!loaded,onSaveBlocked:setSaveBlocked,stage:undefined,onChange:v=>{setEditedSettings(v);if(v&&editorInitial&&JSON.stringify(canonical(v))!==JSON.stringify(canonical(editorInitial))){setStartReview(null);wizardReviewKey.current='';setSettingsDirty(true);}}})}
 <KeywordCandidates key={`keywords:${context}`} scope={scope} identity={identity} read={api?.keywords} currentKeyword={keyword.trim()||null} savedKeyword={selected?.representativeKeyword??null} readDisabled={!loaded||busy} disabled={!loaded||busy||editLocked} onChoose={v=>{changed();setKeyword(v);}}/>
 <p className="scope-note">설정 저장만으로 광고를 시작하지 않습니다. 캠페인 OFF는 같은 캠페인의 모든 광고에 영향을 줍니다.</p>
 {editLocked&&<p role="status">운영 또는 예약이 등록된 설정은 먼저 운영을 중지한 뒤 수정해 주세요.</p>}
 <p role="status" aria-live="polite">{busy?'설정 저장·적용 확인 중…':message}</p>
 <div className="settings-dialog-actions"><button type="button" className="primary-action" disabled={!loaded||busy||editLocked||!settings||saveBlocked} onClick={()=>void saveFlow()}>{busy?'저장 중…':selected?'변경 저장':'설정 저장'}</button></div>
 </div>;
 async function saveWizard(startAfter=false){
  const saved=await saveFlow(false);if(!saved)return;
  if(startAfter){await operate(saved);onSelected();}
 }
 async function wizardNext(){if(pending.current||busy||editLocked||saveBlocked)return;if(!name.trim()||!keyword.trim()||!settings){setMessage('대표 키워드와 입찰 조건·시간표를 확인해 주세요.');return;}if(!wizardSaved&&!await saveFlow(false))return;wizard?.onStepChange(4);}
 useEffect(()=>{if(wizard&&wizard.step!==4){setStartReview(null);setPreparationReady(false);wizardReviewKey.current='';wizardIntentInitialized.current=false;}},[wizard?.step]);
 useEffect(()=>{
  if(bidProduct||!wizard||wizard.step!==4||!loaded||busy||loading||settingsDirty||!selected||startReview||!activeView||completion)return;
  const key=[context,selected.id,selected.revision,preparationEpoch].join(':');if(wizardReviewKey.current===key)return;if(!wizardIntentInitialized.current){setIntent(startTiming(selected).inside?'now':'scheduled');wizardIntentInitialized.current=true;}wizardReviewKey.current=key;void operate(selected);
 },[bidProduct,wizard?.step,loaded,busy,loading,settingsDirty,selected?.id,selected?.revision,preparationEpoch,activeView,context,completion]);

 const groupsResultPanel=groupResults.length>0&&<section aria-label="그룹별 시작 결과"><h4>그룹별 처리 결과</h4><ul>{groupResults.map(r=><li key={r.groupId}><strong>{r.keyword}</strong> · {r.groupId} · {r.message}</li>)}</ul><p>미처리 그룹은 요청하지 않았습니다. 준비 중 OFF로 전환된 그룹의 실제 상태는 운영 상세에서 확인하세요.</p></section>;
 if(bidProduct){
  const canSave=loaded&&!busy&&!editLocked&&!!keyword.trim()&&!!bidSettings&&validProductSettings(bidSettings)&&dailyBudget>0;
  const showReservation=()=>{if(!settingsDirty||window.confirm('저장하지 않은 입찰 조건이 있습니다. 예약 편집으로 이동할까요?'))onOpenReservation?.();};
  return <section className="attached-bidding" aria-label="상품 입찰 설정">
   <div className="attached-bid-editor">
    <form className="board-card attached-bid-form" onSubmit={event=>{event.preventDefault();if(canSave)void saveFlow();}}>
     <header className="attached-bid-heading"><h3>상품·입찰 설정</h3><p>선택한 상품의 저장 조건을 편집합니다.</p></header>
     <fieldset className="attached-bid-fields" aria-label="입찰 조건" disabled={!loaded||busy||editLocked}>
      <label><span>대표 키워드</span><input required maxLength={100} value={keyword} onChange={event=>{changed();setKeyword(event.target.value);}}/></label>
      <label><span>최대 입찰가 (원)</span><input type="number" min={baseSettings?.minBid??50} max={100000} step={10} required value={bidCap??baseSettings?.maxBid??''} onChange={event=>{changed();setBidCap(event.target.value);}}/></label>
      <label><span>프로그램 일일 광고비 한도 (원)</span><input type="number" min={1} max={1000000000} step={1} required value={bidLimit??baseSettings?.dailyBudget??''} onChange={event=>{changed();setBidLimit(event.target.value);}}/></label>
     </fieldset>
     <p className="attached-bid-hint">네이버 캠페인 일예산은 별도 확인 항목입니다.</p>
     {loaded&&!baseSettings&&<p role="status">이 상품의 입찰 기준과 시간이 아직 없습니다. 시작·예약에서 첫 설정을 완료하세요.</p>}
     {baseSettings&&maxBid<baseSettings.minBid&&<p role="alert">최대 입찰가는 현재 최소 입찰가 {baseSettings.minBid.toLocaleString('ko-KR')}원 이상이어야 합니다.</p>}
     {editLocked&&<p role="status">광고·예약 상태를 확인한 후 입찰 조건을 수정할 수 있습니다.</p>}
     <div className="attached-bid-actions"><button type="button" disabled={busy} onClick={showReservation}>시작·예약으로</button><button type="submit" className="board-primary" disabled={!canSave}>{busy?'저장 확인 중…':'설정 저장'}</button></div>
     <p role="status" aria-live="polite">{loading?'저장 설정을 확인하고 있습니다…':message}</p>
    </form>
    <aside className="board-card attached-bid-state" aria-label="선택 상품 광고 상태">
     <header className="attached-bid-heading"><h3>{bidProduct}</h3><p>네이버애즈 광고 스위치</p></header>
     <GroupAdvertisingPanel api={groupAdvertising} identity={identity} {...scope} boardSummary creativeOnly/>
    </aside>
   </div>
   <section className="board-card board-keywords" aria-label="상품 키워드"><div className="board-card-heading"><h3>{bidProduct} 키워드</h3><small>네이버애즈 · 최근 30일</small></div>
    <KeywordOperations scope={scope} identity={identity} read={api?.keywords} cross={crossApi} editable={selected?.selected===true} inlineBoard/>
   </section>
   {selected&&<div hidden><ProfileExecutionPanel api={profileExecution} scheduleStatus={advertisingSchedule} identity={identity} scope={scope} profileId={selected.id} revision={selected.revision} selected={selected.selected} endAction={selected.schedule.endAction} supported={selected.device==='pc'&&selected.searchSurface==='shopping'} disabled hideStart executionState={executionState} onOperationStatus={phase=>setOperationStatus(old=>old?.key===operationKey&&old.phase===phase?old:{key:operationKey,phase})} schedule={selected.schedule} windows={selected.settings.windows} onStarted={onSelected}/></div>}
  </section>;
 }
 const studioPreview=studio&&wizard?.step===2&&<aside className="board-card studio-template-column" aria-label="저장 설정과 입찰 미리보기">
  <div className="board-card-heading"><div><h3>저장 설정</h3><p>이 상품에서 사용할 설정을 선택하세요.</p></div><button type="button" disabled={busy||settingsDirty} onClick={()=>void load()}>다시 조회</button></div>
  <div className="studio-template-buttons">{items.map(p=><button type="button" key={p.id} aria-pressed={selection===p.id} disabled={!loaded||busy||editLocked} onClick={()=>choose(p.id)}><strong>{p.name}</strong><span>{p.selected?'현재 선택':p.representativeKeyword??'대표 검색어 없음'}</span></button>)}</div>
  <div className="board-actions"><button type="button" disabled={!loaded||busy||editLocked} onClick={()=>{selectionRef.current='';setSelection('');fill();}}>+ 새 설정</button>{selected&&<button type="button" disabled={busy||editLocked} onClick={()=>setConfirmDelete(true)}>설정 삭제</button>}</div>
  {confirmDelete&&<div className="studio-delete-review" role="alert"><p>‘{selected?.name}’ 저장 설정을 삭제할까요?</p><button type="button" disabled={busy||editLocked} onClick={()=>void deleteProfile()}>삭제 확정</button><button type="button" disabled={busy} onClick={()=>setConfirmDelete(false)}>취소</button></div>}
  <section className="studio-condition-preview" aria-label="입찰 조건 미리보기"><div className="board-card-heading"><h3>입력 내용 미리보기</h3><span>{operationActive?'운영·예약 등록됨':settingsDirty?'저장 전':'설정 확인'}</span></div><dl><div><dt>대표 키워드</dt><dd>{keyword.trim()||'입력 필요'}</dd></div><div><dt>입찰 범위</dt><dd>{settings?`${settings.minBid.toLocaleString('ko-KR')} ~ ${settings.maxBid.toLocaleString('ko-KR')}원`:'입력 확인 필요'}</dd></div><div><dt>일일 중지 기준</dt><dd>{settings?.dailyBudget?`${settings.dailyBudget.toLocaleString('ko-KR')}원`:'입력 필요'}</dd></div><div><dt>운영 기간</dt><dd>{mode==='weekly'?'매주 반복':startDate&&endDate?`${startDate} ~ ${endDate}`:'날짜 선택 필요'}</dd></div><div><dt>종료 동작</dt><dd>{endAction==='stop_ad'?'광고와 자동입찰 중지':'자동입찰만 중지'}</dd></div></dl>{onViewOperations&&<button type="button" onClick={onViewOperations}>상품 운영 상태 보기</button>}</section>
 </aside>;
 if(wizard)return <section className={'saved-advertising-profiles wireframe-setup'+(studio?' studio-profile-editor':'')} data-review={wizard.step===4} aria-label="그룹별 저장 광고 설정">
  {studioPreview}
  {!studio&&wizard.step===2&&<section className="saved-template-tools" aria-label="저장한 설정 관리"><h4>저장한 설정 관리</h4><div className="profile-selection"><label>사용할 저장 설정<select aria-label="사용할 저장 설정" value={selection} disabled={!loaded||busy||editLocked} onChange={e=>choose(e.target.value)}><option value="">새 설정</option>{items.map(p=><option value={p.id} key={p.id}>{p.name}{p.selected?' · 선택됨':''}</option>)}</select></label><button type="button" disabled={!loaded||busy||editLocked} onClick={()=>{selectionRef.current='';setSelection('');fill();wizard.onStepChange(2);}}>새 설정 만들기</button><button type="button" disabled={!selected||busy||editLocked} onClick={()=>setConfirmDelete(true)}>설정 삭제</button><button type="button" disabled={busy||settingsDirty} onClick={()=>void load()}>새로고침</button></div>{confirmDelete&&<div role="alert"><p>‘{selected?.name}’ 설정을 삭제할까요? 과거 운영 기록과 네이버 광고는 삭제하지 않습니다.</p><button type="button" disabled={busy||editLocked} onClick={()=>void deleteProfile()}>설정 삭제 확정</button><button type="button" disabled={busy} onClick={()=>setConfirmDelete(false)}>취소</button></div>}</section>}
  {storedDraft&&<div className="editor-draft-notice"><strong>임시 작성본이 있습니다.</strong><button type="button" disabled={busy||editLocked} onClick={restoreDraft}>작성본 복원</button><button type="button" disabled={busy} onClick={()=>{if(window.confirm('임시 작성본만 버릴까요? 저장된 설정은 유지됩니다.')){clearEditorDraft(identity.actorId,scope);setStoredDraft(null);}}}>작성본 버리기</button></div>}
  <div className="setup-context" hidden={studio}><span>{operationActive?'운영·예약 등록됨':settingsDirty?'설정 작성 중':'저장 설정 확인'} · {selected?.name??'새 운영 설정'}</span><button type="button" onClick={onViewOperations}>운영 상세</button></div>
  {editLocked&&<p role="status" className="setup-locked">운영·예약 중에는 조건을 수정할 수 없습니다. 운영 상세에서 현재 상태를 확인하고 중지한 뒤 수정하세요.</p>}
  {(!loaded||loading)&&<p role="status">설정을 확인하고 있습니다…</p>}
  <div className={studio?'board-card studio-editor-fields':'wireframe-setup-panel'} hidden={wizard.step===4&&(!!startReview||!!completion)}>
   <h3>{wizard.step===4?'운영 준비':studio?'입찰 조건 입력':'광고 운영 설정'}</h3>
   <fieldset hidden={wizard.step===4} disabled={!loaded||busy||editLocked}><legend className={studio?undefined:'sr-only'}>{studio?'설정과 대표 키워드':'대표 키워드'}</legend><div className="simple-settings-grid"><label>설정 이름<input value={name} maxLength={80} onChange={e=>{changed();setName(e.target.value);}}/></label><label>대표 키워드<input value={keyword} maxLength={100} onChange={e=>{changed();setKeyword(e.target.value);}}/></label></div>{(surface!=='shopping'||device!=='pc')&&<p role="alert">현재는 PC 쇼핑검색을 지원합니다. 이 설정은 운영할 수 없습니다.</p>}</fieldset>
   <fieldset hidden={wizard.step===4} disabled={!loaded||busy||editLocked}><legend>{studio?'기간과 종료 동작':'운영 기간'}</legend><div className="simple-settings-grid"><label>반복<select aria-label="반복" value={mode==='dated'&&startDate===today&&endDate===today?'today':mode} onChange={e=>{changed();if(e.target.value==='today'){setMode('dated');setStartDate(today);setEndDate(today);}else{setMode(e.target.value as typeof mode);if(e.target.value==='dated'&&startDate===today&&endDate===today)setEndDate('');}}}><option value="weekly">반복 (매주)</option><option value="today">당일</option><option value="dated">기간 한정</option></select></label>{mode==='dated'&&startDate===today&&endDate===today&&<p>당일 · {today} (한국 시간). 오늘의 운영 요일·시간을 확인해 주세요. 다음 날 종료 구간은 오늘 자정까지만 운영합니다.</p>}{mode==='dated'&&<><label>시작 날짜<input type="date" value={startDate} onChange={e=>{changed();setStartDate(e.target.value);}}/></label><label>종료 날짜<input type="date" min={startDate} value={endDate} onChange={e=>{changed();setEndDate(e.target.value);}}/></label><button type="button" disabled={!startDate} onClick={()=>{const next=new Date(startDate+'T00:00:00Z');if(Number.isFinite(next.getTime())){changed();next.setUTCDate(next.getUTCDate()+1);setEndDate(next.toISOString().slice(0,10));}}}>시작일 다음 날로 종료 날짜 설정</button></>}<label>일정 종료 동작<select aria-label="일정 종료 동작" value={endAction} onChange={e=>{changed();setEndAction(e.target.value as typeof endAction);}}><option value="stop_ad">자동입찰 중지 · 캠페인·등록 그룹·상품 소재 OFF</option><option value="bid_only">입찰 조정만 중지 · 광고 유지</option></select></label></div></fieldset>
   {renderSettings?.({initial:editorInitial,editorKey:`${context}:${selection}:${selected?.revision??JSON.stringify(currentSettings)}:${editorEpoch}`,disabled:busy||editLocked||!loaded,onSaveBlocked:setSaveBlocked,stage:wizard.step===4?4:undefined,onChange:v=>{setEditedSettings(v);if(v&&editorInitial&&JSON.stringify(canonical(v))!==JSON.stringify(canonical(editorInitial))){setStartReview(null);wizardReviewKey.current='';setSettingsDirty(true);}}})}
   {wizard.step===2&&<details onToggle={e=>setKeywordToolsOpen(e.currentTarget.open)}><summary>대표 키워드 추천·현재 제외 키워드</summary>{keywordToolsOpen&&<><KeywordCandidates scope={scope} identity={identity} read={api?.keywords} currentKeyword={keyword.trim()||null} savedKeyword={selected?.representativeKeyword??null} readDisabled={!loaded||busy} disabled={!loaded||busy||editLocked} onChoose={v=>{changed();setKeyword(v);}}/>{selected&&<KeywordOverview profile={selected} currentKeyword={keyword.trim()||null} identity={identity} scope={scope} api={crossApi} profiles={api}/>}</>}</details>}
   {wizard.step<4&&<p className="scope-note">설정 저장 후 시작·예약 검토에서 광고 시작 또는 예약을 확정하세요.</p>}
   {wizard.step===4&&!startReview&&!completion&&<div><p>{busy?'저장된 조건과 변경 영향을 확인하고 있습니다.':'시작 준비를 확인한 뒤 확정해 주세요.'}</p><button type="button" disabled={busy||!loaded} onClick={()=>{wizardReviewKey.current='';setPreparationEpoch(n=>n+1);}}>준비 상태 다시 확인</button></div>}
   <p role="status" aria-live="polite">{message}</p>
  </div>
  {wizard.step<4&&<div className="wizard-actions"><p role="status">{wizardSaved?'설정 저장됨':studio?'저장하거나 운영 시작·예약을 검토하세요.':'조건 입력 → 저장하고 다음 → 시작·예약 확정'}</p><div><button type="button" disabled={!loaded||busy||editLocked||!settings||saveBlocked} onClick={()=>void saveWizard()}>{busy?'저장 중…':'설정만 저장'}</button><button type="button" className="primary-action" disabled={!loaded||busy||editLocked||!settings||!name.trim()||!keyword.trim()||saveBlocked} onClick={()=>void wizardNext()}>{busy?'확인 중…':wizardSaved?'시작·예약 검토':studio?'저장 후 시작·예약 검토':'저장하고 다음'}</button></div></div>}
  {activeView&&wizard.step===4&&startReview&&<OperationStartConfirmation inline onRefresh={invalidatePreparation} intent={intent} onIntentChange={setIntent} blocked={!preparationReady} preparation={<StartReadiness api={groupAdvertising} identity={identity} targets={startReview.targets?.filter(t=>startReview.selectedGroups?.includes(t.scope.groupId))??[{scope,profile:startReview.profile}]} onReady={setPreparationReady} onChanged={invalidatePreparation}/>} profile={startReview.profile} plan={startReview.plan} preview={startReview.preview} targets={startReview.targets} selectedGroups={startReview.selectedGroups} onGroupSelection={ids=>setStartReview(old=>old?{...old,selectedGroups:ids}:old)} progress={message} busy={busy} onConfirm={()=>void confirmReviewedStart()} onCancel={()=>{setStartReview(null);wizardReviewKey.current='';wizard.onStepChange(2);}}/>}
  {completion&&<section className="operation-receipt" role="status"><h3>{completion.kind==='reserved'?'예약 등록 완료':'광고·자동입찰 시작 확인'}</h3><p>{completion.kind==='reserved'?'다음 시작':'실행 확인'}: {completion.start?new Date(completion.start).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'확인 필요'}</p><p>종료: {completion.end?new Date(completion.end).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'별도 종료 시각 없음 · 반복 운영'}</p><p>실제 광고 노출은 관측 기록에서 별도로 확인하세요. 예약 실행에는 프로그램 실행과 유효한 권한이 필요합니다.</p><button type="button" onClick={onViewOperations}>운영 현황 보기</button></section>}
  {selected&&<div hidden><ProfileExecutionPanel api={profileExecution} scheduleStatus={advertisingSchedule} identity={identity} scope={scope} profileId={selected.id} revision={selected.revision} selected={selected.selected} endAction={selected.schedule.endAction} supported={selected.device==='pc'&&selected.searchSurface==='shopping'} disabled={busy||editLocked||!loaded} hideStart executionState={executionState} onOperationStatus={phase=>setOperationStatus(old=>old?.key===operationKey&&old.phase===phase?old:{key:operationKey,phase})} schedule={selected.schedule} windows={selected.settings.windows} onStarted={onSelected}/></div>}
  {groupsResultPanel}

 </section>;
 return <section className="saved-advertising-profiles advertising-setup-flow" data-existing={!!selected} data-editing={editOpen} data-dirty={settingsDirty} aria-label="그룹별 저장 광고 설정"><div className="profile-heading" data-operation-step="3" tabIndex={-1}><h3>3. 조건·일정 설정</h3><div className="settings-heading-actions">{selected&&<button type="button" disabled={busy||editLocked||!loaded} onClick={()=>openEditor()}>설정 변경</button>}<button type="button" disabled={busy||editLocked||!loaded} onClick={()=>openEditor(true)}>운영 설정 추가</button><button type="button" disabled={!api||busy||loading} aria-busy={loading} onClick={()=>void load()}>목록 새로고침</button></div></div>
 {!selected&&executionState?.known&&executionState.running&&<p className="scope-note">저장 설정을 선택하지 않아도 이 상품에 기존 실행 규칙이 있을 수 있습니다. 위 현재 운영 확인에서 적용된 금액·시간표와 중지 기능을 확인하세요.</p>}
 {!api?<p role="status">저장 설정 연결을 준비하고 있습니다.</p>:<>
 <div className="profile-selection" hidden={loaded&&items.length===0}><label>사용할 저장 설정<select aria-label="사용할 저장 설정" value={selection} disabled={!loaded||busy||editLocked} onChange={e=>void choose(e.target.value)}><option value="">새 설정 만들기</option>{items.map(p=><option value={p.id} key={p.id}>{p.name}{p.selected?' · 선택됨':''}</option>)}</select></label>{selected&&<button type="button" disabled={busy||editLocked||!loaded} onClick={()=>setConfirmDelete(true)}>설정 삭제</button>}</div>
 {confirmDelete&&<div role="alert"><p>‘{selected?.name}’ 설정을 삭제할까요? 운영 중인 설정은 먼저 중지해야 합니다. 저장 설정만 삭제하며 네이버 광고는 삭제하지 않습니다.</p><button type="button" disabled={busy||editLocked||!loaded} onClick={()=>void deleteProfile()}>설정 삭제 확정</button><button type="button" onClick={()=>setConfirmDelete(false)}>취소</button></div>}
 {selected&&<section className="setup-profile-summary" aria-label="선택 설정 요약"><h4>{selected.name}</h4><p><strong>{selected.representativeKeyword||'대표 키워드 미확정'}</strong> · {selected.device==='pc'?'PC':selected.device==='mobile'?'모바일':'PC·모바일'} · {selected.searchSurface==='shopping'?'쇼핑검색':'통합검색'}</p><p>입찰가 {selected.settings.minBid.toLocaleString('ko-KR')}~{selected.settings.maxBid.toLocaleString('ko-KR')}원 · 1회 변경 {selected.settings.maxChange.toLocaleString('ko-KR')}원</p><p>PC 목표 {[...new Set(selected.settings.windows.map(w=>w.pcRank))].join('·')}위 · 입찰 조정 중지 기준 {selected.settings.dailyBudget?.toLocaleString('ko-KR')}원</p><p>{selected.schedule.mode==='dated'?`${selected.schedule.startDate} ~ ${selected.schedule.endDate}`:'매주 반복'} · {windowSummary(selected.settings)}</p><p>{selected.schedule.endAction==='stop_ad'?'일정 종료 시 캠페인·등록 그룹·상품 소재 OFF':'일정 종료 시 입찰 조정만 중지'}</p>{!selected.selected&&<p>아직 적용 전입니다. 운영 시작에서 최종 확인한 뒤 적용합니다.</p>}</section>}

 {selected&&<KeywordOverview key={`keyword-overview:${context}:${selected.id}:${selected.revision}`} profile={selected} identity={identity} scope={scope} api={crossApi} profiles={api}/>}
 {selected&&<ProfileExecutionPanel key={`execution:${context}:${selected.id}:${selected.revision}:${statusVersion}`} api={profileExecution} scheduleStatus={advertisingSchedule} identity={identity} scope={scope} profileId={selected.id} revision={selected.revision} selected={selected.selected} endAction={selected.schedule.endAction} supported={selected.device==='pc'&&selected.searchSurface==='shopping'} disabled={busy||editLocked||!loaded} hideStart executionState={executionState} onOperationStatus={phase=>setOperationStatus(old=>old?.key===operationKey&&old.phase===phase?old:{key:operationKey,phase})} schedule={selected.schedule} windows={selected.settings.windows} onStarted={onSelected}/>}
 {selected&&<section className="setup-start-step" data-operation-step="4" tabIndex={-1} aria-label="운영 시작 검토"><h4>4. 검토 후 시작</h4><p>확인 한 번으로 그룹 OFF 준비부터 광고·자동입찰 시작 또는 예약까지 처리합니다.</p><div className="setup-summary-actions"><button type="button" className="primary-action" disabled={busy||disabled||!loaded||editOpen||!profileExecution||operationActive} onClick={()=>void requestStart()}>{busy?'시작 준비 중…':startLabel}</button>{onViewOperations&&<button type="button" disabled={busy||editOpen} onClick={onViewOperations}>운영 현황 보기</button>}</div><p role="status" aria-live="polite">{message}</p></section>}
 {!selected&&<div className="empty-operation"><h4>광고 운영 설정을 추가해 주세요.</h4><p>‘운영 설정 추가’에서 키워드·입찰 조건·시간표를 작성하면 이곳에 설정 요약이 표시됩니다.</p></div>}
 {editLocked&&selected&&<p className="scope-note">운영·예약 중에는 설정 변경이 잠깁니다. 위 운영 중지 또는 예약 취소 후 수정할 수 있습니다.</p>}
 {activeView&&editOpen&&!startReview&&<AdvertisingSettingsDialog title={selected?'광고 운영 설정 수정':'광고 운영 설정 추가'} busy={busy||loading} onCancel={cancelEdit}>{editor}</AdvertisingSettingsDialog>}



 </>}
 {groupsResultPanel}
 {activeView&&startReview&&<OperationStartConfirmation profile={startReview.profile} plan={startReview.plan} preview={startReview.preview} targets={startReview.targets} selectedGroups={startReview.selectedGroups} onGroupSelection={ids=>setStartReview(old=>old?{...old,selectedGroups:ids}:old)} progress={message} busy={busy} onConfirm={()=>void confirmReviewedStart()} onCancel={()=>setStartReview(null)}/>}
 <p role="status" aria-live="polite">{busy?(message?'': '저장·적용·운영 상태 확인 중…'):loading?'목록 확인 중…':selected?'':message}</p></section>;
}

export {profile as isAdvertisingProfile};
