import {CampaignAdvertisingPanel,type CampaignAdvertisingApi} from './campaign-advertising-panel';
import {type ExposureObservationsApi} from './exposure-observations-panel';
import {GroupAdvertisingPanel,type GroupAdvertisingApi} from './group-advertising-panel';
import type {ProfileExecutionApi,AdvertisingScheduleApi} from './profile-execution-panel';
import {CrossExclusionPanel,type CrossExclusionApi} from './cross-exclusion-panel';
import type {ShoppingRankApi} from './shopping-rank-panel';
import {CampaignBudgetPanel,type CampaignBudgetApi} from './campaign-budget-panel';
import {SavedAdvertisingProfiles,type AdvertisingProfilesApi,type ProfileSelectionState} from './saved-advertising-profiles';
import {useEffect,useLayoutEffect,useRef,useState,type ComponentProps} from 'react';
import {SimpleAutobidSettings} from './simple-autobid-settings';
import {validProductSettings,AutobidProductSettingsPanel} from '../../src/components/agency/autobid-product-settings-panel';
import {ConnectedPerformanceReport,type PerformanceReportsApi} from './connected-performance-report';
import {type DailyBudgetsApi} from './connected-daily-budget';
import {ConnectedExecutionControl,type ExecutionControlsApi} from './connected-execution-control';
import {type RulePreparationApi} from './connected-rule-preparation';
type Identity={actorId:string;sessionId:string};
type Account={scopeId:string;name:string};
type Session={status:()=>Promise<unknown>};
type Catalog={read:(input:{action:string;connectionId:string;campaignId?:string;groupId?:string})=>Promise<unknown>};
type Panel=ComponentProps<typeof AutobidProductSettingsPanel>;
type Drafts={read:(input:{connectionId:string;productId:string})=>Promise<unknown>;readExact?:(input:{connectionId:string;campaignId:string;groupId:string;productId:string})=>Promise<unknown>;save:NonNullable<Panel['save']>};
type Requests={read:(connectionId:string)=>Promise<unknown>};
type Item={id:string;name:string;type:string|null;useGroupBid:boolean|null};
type Snapshot={key:string;contextId:string;requestView:Panel['requestView'];settingsView:Panel['settingsView']};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
function rows(value:unknown,identity:Identity,connectionId:string,prefix:string):Item[]|null {
 if(!object(value)||value.status!=='ready'||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId||value.connectionId!==connectionId||!Array.isArray(value.items)||value.items.length>1000)return null;
 const result:Item[]=[];
 for(const item of value.items){if(!object(item)||typeof item.id!=='string'||!new RegExp(`^${prefix}-[A-Za-z0-9-]{1,100}$`).test(item.id)||result.some(x=>x.id===item.id))return null;
  const name=typeof item.name==='string'&&item.name.trim()&&!/[\u0000-\u001f\u007f]/.test(item.name)?item.name.slice(0,120):item.id;
  result.push({id:item.id,name,type:typeof item.type==='string'?item.type:null,useGroupBid:typeof item.useGroupBid==='boolean'?item.useGroupBid:null});}
 return result;
}
export function ConnectedProductWorkspace({identity,accounts,session,catalog,drafts,requests,performanceReports,performanceView='report',dailyBudgets,executionControls,rulePreparation,advertisingProfiles,campaignBudget,shoppingRank,crossExclusions,initialTarget,onTargetChange,onViewOperations,profileExecution,advertisingSchedule,groupAdvertising,campaignAdvertising,exposureObservations,active=true}:{active?:boolean;identity:Identity;accounts:Account[];session:Session;catalog:Catalog;drafts:Drafts;requests:Requests;performanceReports?:PerformanceReportsApi;performanceView?:'analysis'|'report';dailyBudgets?:DailyBudgetsApi;executionControls?:ExecutionControlsApi;rulePreparation?:RulePreparationApi;advertisingProfiles?:AdvertisingProfilesApi;campaignBudget?:CampaignBudgetApi;shoppingRank?:ShoppingRankApi;crossExclusions?:CrossExclusionApi;initialTarget?:{campaignId:string;groupId:string;productId:string;profileId?:string;productName?:string;campaignName?:string;groupName?:string}|null;onViewOperations?:(target:{campaignId:string;groupId:string;productId:string;productName?:string;campaignName?:string;groupName?:string})=>void;onTargetChange?:(target:{campaignId:string;groupId:string;productId:string;productName?:string;campaignName?:string;groupName?:string})=>void;profileExecution?:ProfileExecutionApi;advertisingSchedule?:AdvertisingScheduleApi;groupAdvertising?:GroupAdvertisingApi;campaignAdvertising?:CampaignAdvertisingApi;exposureObservations?:ExposureObservationsApi}) {
 const [catalogNeeded,setCatalogNeeded]=useState(!initialTarget||!drafts.readExact||!advertisingProfiles?.snapshot),[campaignManagementOpen,setCampaignManagementOpen]=useState(false),[executionKnown,setExecutionKnown]=useState('');
 const [pickerOpen,setPickerOpen]=useState(false),[manualOpen,setManualOpen]=useState(false);
 const workspace=useRef<HTMLElement>(null);
 const goToStep=(step:number)=>{const target=Array.from(workspace.current?.querySelectorAll<HTMLElement>(`[data-operation-step="${step}"]`)??[]).find(node=>node.getClientRects().length>0);target?.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});target?.focus({preventScroll:true});};
 const [profileSelection,setProfileSelection]=useState<{key:string;state:ProfileSelectionState}|null>(null);
 const [dirtyKey,setDirtyKey]=useState(''),[runningKey,setRunningKey]=useState('');
 const [connection,setConnection]=useState(accounts.length===1?accounts[0].scopeId:''),[campaign,setCampaign]=useState(initialTarget?.campaignId??''),[group,setGroup]=useState(initialTarget?.groupId??''),[product,setProduct]=useState(initialTarget?.productId??''),[reload,setReload]=useState(0);
 const [campaigns,setCampaigns]=useState<Item[]|null>(null),[groups,setGroups]=useState<Item[]|null>(null),[products,setProducts]=useState<Item[]|null>(null),[snapshot,setSnapshot]=useState<Snapshot|null>(null),[failed,setFailed]=useState(false);
 const [campaignError,setCampaignError]=useState(false),[groupError,setGroupError]=useState(false),[productError,setProductError]=useState(false),[catalogReload,setCatalogReload]=useState(0);
 const connectionId=accounts.some(x=>x.scopeId===connection)?connection:'';
 const fastTarget=drafts.readExact&&advertisingProfiles?.snapshot?initialTarget:null;
 const campaignId=connectionId&&(campaigns?.some(x=>x.id===campaign)||campaigns===null&&fastTarget?.campaignId===campaign)?campaign:'';
 const groupId=campaignId&&(groups?.some(x=>x.id===group)||groups===null&&fastTarget?.groupId===group)?group:'';
 useEffect(()=>{setManualOpen(false);setCampaignManagementOpen(false);},[connectionId,campaignId,groupId,product,active]);
 const catalogCampaignReady=!!campaigns?.some(x=>x.id===campaignId),catalogGroupReady=!!groups?.some(x=>x.id===groupId);
 const selected=groupId?(products?.find(x=>x.id===product)??(products===null&&fastTarget?.productId===product?{id:product,name:fastTarget.productName??'선택한 상품',type:'SHOPPING',useGroupBid:null}:undefined)):undefined;
 const campaignOptions=campaigns??(fastTarget?[{id:fastTarget.campaignId,name:fastTarget.campaignName??'선택한 캠페인'}]:[]),groupOptions=groups??(fastTarget?[{id:fastTarget.groupId,name:fastTarget.groupName??'선택한 광고그룹'}]:[]),productOptions=products??(selected?[selected]:[]);
 const key=`${identity.actorId}:${identity.sessionId}:${connectionId}:${campaignId}:${groupId}:${selected?.id||''}:${reload}`;
 const profileContext=`${identity.actorId}:${identity.sessionId}:${connectionId}:${campaignId}:${groupId}:${selected?.id||''}`;
 const profileState=advertisingProfiles?(profileSelection?.key===profileContext?profileSelection.state:'loading'):'empty';
 const profileStartBlock=profileState==='empty'?null:profileState==='loading'?'저장 설정을 확인하는 동안 시작을 보류합니다.':profileState==='unavailable'?'저장 설정을 확인하지 못해 시작을 보류합니다. 목록을 새로고침해 주세요.':'저장 설정의 운영 ON을 사용하세요. 운영 중지는 계속 사용할 수 있습니다.';
 const currentKey=useRef(key);useLayoutEffect(()=>{currentKey.current=key;},[key]);
 const authorized=async()=>{try{const value=await session.status();return object(value)&&value.status==='authenticated'&&value.actorId===identity.actorId&&value.sessionId===identity.sessionId;}catch{return false;}};
 useEffect(()=>{
  let active=true;setCampaigns(null);setCampaignError(false);if(!catalogNeeded||!connectionId)return()=>{active=false;};
  void (async()=>{const value=await catalog.read({action:'campaigns',connectionId}),items=rows(value,identity,connectionId,'cmp');if(active){setCampaigns(items?.filter(x=>x.type==='SHOPPING')??null);setCampaignError(items===null);if(items?.filter(x=>x.type==='SHOPPING').length===1)setCampaign(items.filter(x=>x.type==='SHOPPING')[0].id);}})().catch(()=>{if(active)setCampaignError(true);});
  return()=>{active=false;};
 },[connectionId,catalog,identity.actorId,identity.sessionId,catalogReload,catalogNeeded]);
 useEffect(()=>{
  let active=true;setGroups(null);setGroupError(false);if(!catalogNeeded||!connectionId||!campaignId||!catalogCampaignReady)return()=>{active=false;};
  void catalog.read({action:'groups',connectionId,campaignId}).then(value=>{const items=rows(value,identity,connectionId,'grp');if(active){setGroups(items?.filter(x=>x.type==='SHOPPING')??null);setGroupError(items===null);if(items?.filter(x=>x.type==='SHOPPING').length===1)setGroup(items.filter(x=>x.type==='SHOPPING')[0].id);}}).catch(()=>{if(active)setGroupError(true);});
  return()=>{active=false;};
 },[connectionId,campaignId,catalog,identity.actorId,identity.sessionId,catalogReload,catalogNeeded,catalogCampaignReady]);
 useEffect(()=>{
  let active=true;setProducts(null);setProductError(false);if(!catalogNeeded||!connectionId||!campaignId||!groupId||!catalogGroupReady)return()=>{active=false;};
  void catalog.read({action:'products',connectionId,campaignId,groupId}).then(value=>{const items=rows(value,identity,connectionId,'nad');if(active){setProducts(items);setProductError(items===null);if(items?.length===1)setProduct(items[0].id);}}).catch(()=>{if(active)setProductError(true);});
  return()=>{active=false;};
 },[connectionId,campaignId,groupId,catalog,identity.actorId,identity.sessionId,catalogReload,catalogNeeded,catalogGroupReady]);
 useEffect(()=>{
  let active=true;setSnapshot(null);setFailed(false);if(!connectionId||!selected)return()=>{active=false;};
  const expected=key,productId=selected.id;
  void (async()=>{
   if(!await authorized())throw Error('unavailable');
   const draft=await (drafts.readExact?drafts.readExact({connectionId,campaignId,groupId,productId}):drafts.read({connectionId,productId}));
   if(!active||currentKey.current!==expected)return;
   if(!await authorized()||!object(draft)||draft.status!=='ready'||draft.actorId!==identity.actorId||draft.sessionId!==identity.sessionId||draft.connectionId!==connectionId||draft.productId!==productId||!uuid(draft.loadId)||!Number.isSafeInteger(draft.revision))throw Error('unavailable');
   if(!active||currentKey.current!==expected)return;
   const contextId=crypto.randomUUID(),context={actorId:identity.actorId,sessionId:identity.sessionId,connectionId,contextId};
   setSnapshot({key:expected,contextId,requestView:{status:'ready',...context,preferences:null},settingsView:{status:'ready',...context,productId,loadId:draft.loadId,revision:Number(draft.revision),settings:draft.settings}});
  })().catch(()=>{if(active&&currentKey.current===expected)setFailed(true);});
  return()=>{active=false;};
 },[key,session,requests,drafts]);
 const draftReceipt=useRef<{key:string;revision:number;settings:unknown}|null>(null);
 const clear=()=>{draftReceipt.current=null;setDirtyKey('');currentKey.current='';setSnapshot(null);setFailed(false);};
 const save:NonNullable<Panel['save']>=async input=>{
  if(input.connectionId!==connectionId||input.productId!==selected?.id||currentKey.current!==key||!await authorized()||currentKey.current!==key)return {status:'unavailable'};
  const result=await drafts.save(input);if(currentKey.current!==key||!await authorized())return {status:'unavailable'};if(result.status==='saved'){clear();setReload(n=>n+1);}return result;
 };
 useEffect(()=>{if(!initialTarget||initialTarget.campaignId===campaign&&initialTarget.groupId===group&&initialTarget.productId===product)return;clear();setCampaign(initialTarget.campaignId);setGroup(initialTarget.groupId);setProduct(initialTarget.productId);},[initialTarget?.campaignId,initialTarget?.groupId,initialTarget?.productId]);
 const ready=snapshot?.key===key?snapshot:null;
 const readCurrentSettings=async()=>{
  if(!selected||currentKey.current!==key||!await authorized())return undefined;
  const draft=await (drafts.readExact?drafts.readExact({connectionId,campaignId,groupId,productId:selected.id}):drafts.read({connectionId,productId:selected.id}));
  if(currentKey.current!==key||!await authorized()||!object(draft)||draft.status!=='ready'||draft.actorId!==identity.actorId||draft.sessionId!==identity.sessionId||draft.connectionId!==connectionId||draft.productId!==selected.id||!uuid(draft.loadId)||!Number.isSafeInteger(draft.revision)||!(draft.settings===null||validProductSettings(draft.settings)))return undefined;
  draftReceipt.current={key,revision:Number(draft.revision),settings:draft.settings};return draft.settings;
 };
 const persistSettings=async(settings:Parameters<NonNullable<Panel['save']>>[0]['settings'])=>{
  if(!selected||!await authorized()||currentKey.current!==key)return false;
  if(!ready&&await readCurrentSettings()===undefined)return false;
  const receipt=draftReceipt.current?.key===key?draftReceipt.current:null;
  const currentSettings=receipt?.settings??(ready?.settingsView.status==='ready'?ready.settingsView.settings:null);
  if(JSON.stringify(currentSettings)===JSON.stringify(settings))return true;
  const result=await drafts.save({connectionId,productId:selected.id,operationId:crypto.randomUUID(),expectedRevision:receipt?.revision??(ready?.settingsView.status==='ready'?ready.settingsView.revision:0),settings});
  if(currentKey.current!==key||!await authorized()||result.status!=='saved')return false;
  draftReceipt.current={key,revision:result.revision,settings};return true;
 };
 const targetCallback=useRef(onTargetChange);targetCallback.current=onTargetChange;
 useEffect(()=>{if(campaignId&&groupId&&selected)targetCallback.current?.({campaignId,groupId,productId:selected.id,productName:selected.name,campaignName:campaignOptions.find(x=>x.id===campaignId)?.name,groupName:groupOptions.find(x=>x.id===groupId)?.name});},[campaignId,groupId,selected?.id]);
 return <section ref={workspace} className="connected-product-workspace" aria-label="위임 광고계정 상품 설정"><nav className="operation-workflow" aria-label="광고 운영 작업 순서"><ol>{['상품 선택','현재 운영 확인','조건·일정 설정','검토 후 시작'].map((label,index)=><li key={label}><button type="button" disabled={index>0&&!selected} onClick={()=>goToStep(index+1)}><span>{index+1}</span>{label}</button></li>)}</ol></nav><h2 className="product-selection-heading" data-operation-step="1" tabIndex={-1}>1. 상품 선택</h2><details className="product-picker" open={!selected||pickerOpen} onToggle={e=>{if(selected){setPickerOpen(e.currentTarget.open);if(e.currentTarget.open)setCatalogNeeded(true);}}}><summary>{selected?`${selected.name} · ${campaignOptions.find(x=>x.id===campaignId)?.name??""} / ${groupOptions.find(x=>x.id===groupId)?.name??""} · 상품 변경`:"캠페인 → 광고그룹 → 상품 순서로 선택하세요"}</summary>
  <label hidden={accounts.length===1}>설정 광고계정<select value={connectionId} onChange={e=>{clear();setCampaigns(null);setGroups(null);setProducts(null);setConnection(e.target.value);setCampaign('');setGroup('');setProduct('');}}><option value="">광고계정을 선택하세요</option>{accounts.map(a=><option key={a.scopeId} value={a.scopeId}>{a.name}</option>)}</select></label>
  {connectionId&&<label>쇼핑 캠페인<select value={campaignId} disabled={campaigns===null} aria-busy={campaigns===null&&!campaignError} onChange={e=>{clear();setGroups(null);setProducts(null);setCampaign(e.target.value);setGroup('');setProduct('');}}><option value="">{campaignError?'캠페인 조회 실패':campaigns?'캠페인을 선택하세요':'캠페인을 확인하고 있습니다'}</option>{campaignOptions.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
  {connectionId&&<label>쇼핑 광고그룹<select value={groupId} disabled={!campaignId||groups===null} aria-busy={!!campaignId&&groups===null&&!groupError} onChange={e=>{clear();setProducts(null);setGroup(e.target.value);setProduct('');}}><option value="">{!campaignId?'캠페인을 먼저 선택하세요':groupError?'광고그룹 조회 실패':groups?'광고그룹을 선택하세요':'광고그룹을 확인하고 있습니다'}</option>{groupOptions.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
  {connectionId&&<label>쇼핑 상품<select value={selected?.id||''} disabled={!groupId||products===null} aria-busy={!!groupId&&products===null&&!productError} onChange={e=>{clear();setProduct(e.target.value);setPickerOpen(false);}}><option value="">{!groupId?'광고그룹을 먼저 선택하세요':productError?'상품 조회 실패':products?'상품을 선택하세요':'상품을 확인하고 있습니다'}</option>{productOptions.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
  </details><div className="product-operation-setup" data-workspace-view="settings">
  {selected&&<><section className="product-current-operation" data-operation-step="2" tabIndex={-1} aria-label="현재 상품 운영"><h3>2. 현재 운영 확인</h3><p className="scope-note">{selected.name} · {groupOptions.find(x=>x.id===groupId)?.name} 그룹</p><ConnectedExecutionControl key={`control:${key}`} identity={identity} connectionId={connectionId} productId={selected.id} productName={selected.name} session={session} controls={executionControls} simple overview onStatusChange={known=>setExecutionKnown(known?key:'')} onRunningChange={running=>setRunningKey(running?key:'')} savedDraft={ready?.settingsView.status==='ready'&&validProductSettings(ready.settingsView.settings)?{revision:ready.settingsView.revision,settings:ready.settingsView.settings}:null} dirty={dirtyKey===key} startBlockedReason={profileStartBlock} hideStart={!!advertisingProfiles}/><GroupAdvertisingPanel api={groupAdvertising} identity={identity} connectionId={connectionId} campaignId={campaignId} groupId={groupId} productId={selected.id} groupName={groupOptions.find(x=>x.id===groupId)?.name} allowControl={false} compact/>
<details className="manual-advertising-controls" open={manualOpen} onToggle={event=>setManualOpen(event.currentTarget.open)}><summary>수동 광고 제어</summary><p>같은 그룹의 다른 상품에도 영향을 줍니다. 광고 스위치만 변경하며 예약과 자동입찰은 시작하지 않습니다.</p>{manualOpen&&<><GroupAdvertisingPanel api={groupAdvertising} identity={identity} connectionId={connectionId} campaignId={campaignId} groupId={groupId} productId={selected.id} groupName={groupOptions.find(x=>x.id===groupId)?.name}/>
  <section className="campaign-management" aria-label="캠페인 전체 관리"><h4>캠페인 관리 · 모든 그룹 공통</h4><p>선택 캠페인: {campaignOptions.find(x=>x.id===campaignId)?.name}. 아래 광고 스위치와 하루 예산은 이 캠페인의 모든 광고그룹에 함께 적용됩니다.</p><details open={campaignManagementOpen} onToggle={e=>setCampaignManagementOpen(e.currentTarget.open)}><summary>캠페인 광고·공통 예산 관리</summary>{campaignManagementOpen&&<><CampaignBudgetPanel key={`campaign-budget:${identity.actorId}:${identity.sessionId}:${connectionId}:${campaignId}`} api={campaignBudget} identity={identity} connectionId={connectionId} campaignId={campaignId}/><CampaignAdvertisingPanel key={`campaign-advertising:${identity.actorId}:${identity.sessionId}:${connectionId}:${campaignId}`} api={campaignAdvertising} identity={identity} connectionId={connectionId} campaignId={campaignId} campaignName={campaignOptions.find(x=>x.id===campaignId)?.name}/></>}</details></section>
</>}</details></section><div className="product-settings-only">{executionControls&&executionKnown!==key&&<p role="status">이 상품의 운영 상태를 확인하는 동안 설정 변경을 잠시 보류합니다.</p>}{advertisingProfiles&&<SavedAdvertisingProfiles key={`profiles:${identity.actorId}:${identity.sessionId}:${connectionId}:${campaignId}:${groupId}:${selected.id}`} api={advertisingProfiles} shoppingRank={shoppingRank} profileExecution={profileExecution} advertisingSchedule={advertisingSchedule} identity={identity} scope={{connectionId,campaignId,groupId,productId:selected.id}} initialProfileId={initialTarget?.profileId} activeView={active} crossApi={crossExclusions} executionState={{known:executionKnown===key,running:runningKey===key}} currentSettings={ready?.settingsView.status==='ready'&&validProductSettings(ready.settingsView.settings)?ready.settingsView.settings:null} disabled={runningKey===key||!!executionControls&&executionKnown!==key} onViewOperations={onViewOperations?()=>onViewOperations({campaignId,groupId,productId:selected.id,productName:selected.name,campaignName:campaignOptions.find(x=>x.id===campaignId)?.name,groupName:groupOptions.find(x=>x.id===groupId)?.name}):undefined} onEditCancelled={()=>setDirtyKey('')} persistSettings={persistSettings} readCurrentSettings={readCurrentSettings} renderSettings={({initial,editorKey,disabled,onChange,stage})=><SimpleAutobidSettings key={editorKey} connectionId={connectionId} productId={selected.id} productName={selected.name} initial={initial} stage={stage} revision={ready?.settingsView.status==='ready'?ready.settingsView.revision:0} save={save} onDirty={()=>setDirtyKey(key)} onChange={onChange} hideSave disabled={disabled||(!ready&&!initial)} disabledReason={runningKey===key?'이 상품의 기존 자동입찰 규칙이 켜져 있습니다. 위 현재 운영에서 규칙을 확인하고 입찰 조정을 중지한 뒤 수정하세요.':executionKnown!==key?'이 상품의 운영 상태를 확인하고 있습니다. 위 상태 새로고침으로 다시 확인할 수 있습니다.':!ready&&!initial?(failed?'설정을 불러오지 못했습니다. 아래 설정 다시 불러오기를 눌러 주세요.':'이 상품의 입찰 조건과 시간표를 불러오고 있습니다.'):'설정 저장 또는 목록 확인 중입니다.'}/>} preparation={<CrossExclusionPanel key={`exclusions:${profileContext}:${reload}`} identity={identity} connectionId={connectionId} campaignId={campaignId} api={crossExclusions} profiles={advertisingProfiles}/>} onSelected={()=>{clear();setReload(n=>n+1);}} onSelectionState={state=>setProfileSelection({key:profileContext,state})}/>} {!advertisingProfiles&&(ready&&ready.settingsView.status==='ready'&&(ready.settingsView.settings===null||validProductSettings(ready.settingsView.settings))?<SimpleAutobidSettings key={key} connectionId={connectionId} productId={selected.id} productName={selected.name} initial={ready.settingsView.settings} revision={ready.settingsView.revision} save={save} onDirty={()=>setDirtyKey(key)} disabled={runningKey===key}/>:<p role="status">{failed?'상품 정보를 확인하지 못했습니다. 다시 불러와 주세요.':'상품 설정을 확인하고 있습니다.'}</p>)}
  {selected.useGroupBid===true&&<p className="scope-note">그룹 입찰 상품입니다. 시작할 때 현재 적용 금액을 유지해 이 상품만 개별 입찰로 전환합니다.</p>}
  <div className="workspace-refresh"><button type="button" onClick={()=>{clear();setReload(n=>n+1);}}>설정 다시 불러오기</button>{failed&&<p role="alert">입찰 설정 조회에 실패했습니다. 설정을 다시 불러와 주세요.</p>}</div>
  <p className="scope-note">목표 순위는 보장되지 않으며 광고비는 지연 집계될 수 있습니다.</p></div></>}
  </div>{selected&&<ConnectedPerformanceReport key={`report:${key}`} identity={identity} connectionId={connectionId} productId={selected.id} productName={selected.name} session={session} reports={performanceReports} view={performanceView}/> }
  {connectionId&&<>{(campaignError||groupError||productError)&&<p role="alert">광고 상품 목록을 확인하지 못했습니다. 다시 불러와 주세요.</p>}<button type="button" onClick={()=>{setCatalogNeeded(true);clear();setCampaigns(null);setGroups(null);setProducts(null);setCatalogReload(n=>n+1);setReload(n=>n+1);}}>상품 목록 다시 불러오기</button></>}
 </section>;
}
