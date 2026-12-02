import {useCallback,useEffect,useLayoutEffect,useRef,useState,type ComponentProps} from 'react';
import {AutobidProductSettingsPanel} from '../../src/components/agency/autobid-product-settings-panel';
import {ConnectedPerformanceReport,type PerformanceReportsApi} from './connected-performance-report';
import {ConnectedDailyBudget,type DailyBudgetsApi} from './connected-daily-budget';
import {ConnectedExecutionControl,type ExecutionControlsApi} from './connected-execution-control';
import {ConnectedRulePreparation,type RulePreparationApi} from './connected-rule-preparation';
type Identity={actorId:string;sessionId:string};
type Account={scopeId:string;name:string};
type Session={status:()=>Promise<unknown>};
type Catalog={read:(input:{action:string;connectionId:string;campaignId?:string;groupId?:string})=>Promise<unknown>};
type Panel=ComponentProps<typeof AutobidProductSettingsPanel>;
type Drafts={read:(input:{connectionId:string;productId:string})=>Promise<unknown>;save:NonNullable<Panel['save']>};
type Requests={read:(connectionId:string)=>Promise<unknown>};
type Item={id:string;name:string;type:string|null};
type Snapshot={key:string;contextId:string;requestView:Panel['requestView'];settingsView:Panel['settingsView']};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
function rows(value:unknown,identity:Identity,connectionId:string,prefix:string):Item[]|null {
 if(!object(value)||value.status!=='ready'||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId||value.connectionId!==connectionId||!Array.isArray(value.items)||value.items.length>1000)return null;
 const result:Item[]=[];
 for(const item of value.items){if(!object(item)||typeof item.id!=='string'||!new RegExp(`^${prefix}-[A-Za-z0-9-]{1,100}$`).test(item.id)||result.some(x=>x.id===item.id))return null;
  const name=typeof item.name==='string'&&item.name.trim()&&!/[\u0000-\u001f\u007f]/.test(item.name)?item.name.slice(0,120):item.id;
  result.push({id:item.id,name,type:typeof item.type==='string'?item.type:null});}
 return result;
}
export function ConnectedProductWorkspace({identity,accounts,session,catalog,drafts,requests,performanceReports,performanceView='report',dailyBudgets,executionControls,rulePreparation}:{identity:Identity;accounts:Account[];session:Session;catalog:Catalog;drafts:Drafts;requests:Requests;performanceReports?:PerformanceReportsApi;performanceView?:'analysis'|'report';dailyBudgets?:DailyBudgetsApi;executionControls?:ExecutionControlsApi;rulePreparation?:RulePreparationApi}) {
 const [preparationEpoch,setPreparationEpoch]=useState(0),[controlEpoch,setControlEpoch]=useState(0);
 const ruleChanged=useCallback(()=>setControlEpoch(n=>n+1),[]);
 const [connection,setConnection]=useState(''),[campaign,setCampaign]=useState(''),[group,setGroup]=useState(''),[product,setProduct]=useState(''),[reload,setReload]=useState(0);
 const [campaigns,setCampaigns]=useState<Item[]|null>(null),[groups,setGroups]=useState<Item[]|null>(null),[products,setProducts]=useState<Item[]|null>(null),[snapshot,setSnapshot]=useState<Snapshot|null>(null),[failed,setFailed]=useState(false);
 const [campaignError,setCampaignError]=useState(false),[groupError,setGroupError]=useState(false),[productError,setProductError]=useState(false),[catalogReload,setCatalogReload]=useState(0);
 const connectionId=accounts.some(x=>x.scopeId===connection)?connection:'';
 const campaignId=connectionId&&campaigns?.some(x=>x.id===campaign)?campaign:'';
 const groupId=campaignId&&groups?.some(x=>x.id===group)?group:'';
 const selected=groupId?products?.find(x=>x.id===product):undefined;
 const key=`${identity.actorId}:${identity.sessionId}:${connectionId}:${campaignId}:${groupId}:${selected?.id||''}:${reload}`;
 const currentKey=useRef(key);useLayoutEffect(()=>{currentKey.current=key;},[key]);
 const authorized=async()=>{try{const value=await session.status();return object(value)&&value.status==='authenticated'&&value.actorId===identity.actorId&&value.sessionId===identity.sessionId;}catch{return false;}};
 useEffect(()=>{
  let active=true;setCampaigns(null);setCampaignError(false);if(!connectionId)return()=>{active=false;};
  void (async()=>{const value=await catalog.read({action:'campaigns',connectionId}),items=rows(value,identity,connectionId,'cmp');if(active){setCampaigns(items?.filter(x=>x.type==='SHOPPING')??null);setCampaignError(items===null);}})().catch(()=>{if(active)setCampaignError(true);});
  return()=>{active=false;};
 },[connectionId,catalog,identity.actorId,identity.sessionId,catalogReload]);
 useEffect(()=>{
  let active=true;setGroups(null);setGroupError(false);if(!connectionId||!campaignId)return()=>{active=false;};
  void catalog.read({action:'groups',connectionId,campaignId}).then(value=>{const items=rows(value,identity,connectionId,'grp');if(active){setGroups(items?.filter(x=>x.type==='SHOPPING')??null);setGroupError(items===null);}}).catch(()=>{if(active)setGroupError(true);});
  return()=>{active=false;};
 },[connectionId,campaignId,catalog,identity.actorId,identity.sessionId,catalogReload]);
 useEffect(()=>{
  let active=true;setProducts(null);setProductError(false);if(!connectionId||!campaignId||!groupId)return()=>{active=false;};
  void catalog.read({action:'products',connectionId,campaignId,groupId}).then(value=>{const items=rows(value,identity,connectionId,'nad');if(active){setProducts(items);setProductError(items===null);}}).catch(()=>{if(active)setProductError(true);});
  return()=>{active=false;};
 },[connectionId,campaignId,groupId,catalog,identity.actorId,identity.sessionId,catalogReload]);
 useEffect(()=>{
  let active=true;setSnapshot(null);setFailed(false);if(!connectionId||!selected)return()=>{active=false;};
  const expected=key,productId=selected.id;
  void (async()=>{
   if(!await authorized())throw Error('unavailable');
   const [request,draft]=await Promise.all([requests.read(connectionId),drafts.read({connectionId,productId})]);
   if(!active||currentKey.current!==expected)return;
   if(!await authorized()||!object(request)||request.status!=='ready'||request.actorId!==identity.actorId||request.sessionId!==identity.sessionId||request.scopeId!==connectionId
    ||!object(draft)||draft.status!=='ready'||draft.actorId!==identity.actorId||draft.sessionId!==identity.sessionId||draft.connectionId!==connectionId||draft.productId!==productId||!uuid(draft.loadId)||!Number.isSafeInteger(draft.revision))throw Error('unavailable');
   if(!active||currentKey.current!==expected)return;
   const contextId=crypto.randomUUID(),context={actorId:identity.actorId,sessionId:identity.sessionId,connectionId,contextId};
   setSnapshot({key:expected,contextId,requestView:{status:'ready',...context,preferences:request.preferences},settingsView:{status:'ready',...context,productId,loadId:draft.loadId,revision:Number(draft.revision),settings:draft.settings}});
  })().catch(()=>{if(active&&currentKey.current===expected)setFailed(true);});
  return()=>{active=false;};
 },[key,session,requests,drafts]);
 const clear=()=>{currentKey.current='';setSnapshot(null);setFailed(false);};
 const save:NonNullable<Panel['save']>=async input=>{
  if(input.connectionId!==connectionId||input.productId!==selected?.id||currentKey.current!==key||!await authorized()||currentKey.current!==key)return {status:'unavailable'};
  setPreparationEpoch(n=>n+1);const result=await drafts.save(input);return currentKey.current===key&&await authorized()?result:{status:'unavailable'};
 };
 const ready=snapshot?.key===key?snapshot:null;
 return <section className="connected-product-workspace" aria-label="위임 광고계정 상품 설정"><h2 className="product-selection-heading">상품 설정 초안</h2><p>조회 권한이 확인된 쇼핑 상품을 선택해 운영 조건을 저장합니다. 저장해도 입찰은 시작되지 않습니다.</p>
  <label>설정 광고계정<select value={connectionId} onChange={e=>{clear();setCampaigns(null);setGroups(null);setProducts(null);setConnection(e.target.value);setCampaign('');setGroup('');setProduct('');}}><option value="">광고계정을 선택하세요</option>{accounts.map(a=><option key={a.scopeId} value={a.scopeId}>{a.name}</option>)}</select></label>
  {connectionId&&<label>쇼핑 캠페인<select value={campaignId} disabled={campaigns===null} aria-busy={campaigns===null&&!campaignError} onChange={e=>{clear();setGroups(null);setProducts(null);setCampaign(e.target.value);setGroup('');setProduct('');}}><option value="">{campaignError?'캠페인 조회 실패':campaigns?'캠페인을 선택하세요':'캠페인을 확인하고 있습니다'}</option>{campaigns?.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
  {connectionId&&<label>쇼핑 광고그룹<select value={groupId} disabled={!campaignId||groups===null} aria-busy={!!campaignId&&groups===null&&!groupError} onChange={e=>{clear();setProducts(null);setGroup(e.target.value);setProduct('');}}><option value="">{!campaignId?'캠페인을 먼저 선택하세요':groupError?'광고그룹 조회 실패':groups?'광고그룹을 선택하세요':'광고그룹을 확인하고 있습니다'}</option>{groups?.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
  {connectionId&&<label>쇼핑 상품<select value={selected?.id||''} disabled={!groupId||products===null} aria-busy={!!groupId&&products===null&&!productError} onChange={e=>{clear();setProduct(e.target.value);}}><option value="">{!groupId?'광고그룹을 먼저 선택하세요':productError?'상품 조회 실패':products?'상품을 선택하세요':'상품을 확인하고 있습니다'}</option>{products?.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
  {selected&&<><div className="product-settings-only"><button type="button" onClick={()=>{clear();setReload(n=>n+1);}}>상품 설정 다시 불러오기</button>{ready?<AutobidProductSettingsPanel key={key} enabled actorId={identity.actorId} sessionId={identity.sessionId} connectionId={connectionId} contextId={ready.contextId} productId={selected.id} productName={selected.name} campaignId={campaignId} groupId={groupId} campaignName={campaigns?.find(x=>x.id===campaignId)?.name||''} groupName={groups?.find(x=>x.id===groupId)?.name||''} requestView={ready.requestView} settingsView={ready.settingsView} save={save}/>:<p role="status">{failed?'상품 정보를 확인하지 못했습니다. 다시 불러와 주세요.':'상품 설정을 확인하고 있습니다.'}</p>}<ConnectedRulePreparation key={`preparation:${key}:${preparationEpoch}`} identity={identity} connectionId={connectionId} productId={selected.id} productName={selected.name} session={session} preparation={rulePreparation} onRuleChanged={ruleChanged}/><ConnectedExecutionControl key={`control:${key}:${controlEpoch}`} identity={identity} connectionId={connectionId} productId={selected.id} productName={selected.name} session={session} controls={executionControls}/><ConnectedDailyBudget key={`budget:${key}`} identity={identity} connectionId={connectionId} productId={selected.id} productName={selected.name} session={session} budgets={dailyBudgets}/></div><ConnectedPerformanceReport key={`report:${key}`} identity={identity} connectionId={connectionId} productId={selected.id} productName={selected.name} session={session} reports={performanceReports} view={performanceView}/></>}
  {connectionId&&<>{(campaignError||groupError||productError)&&<p role="alert">광고 상품 목록을 확인하지 못했습니다. 다시 불러와 주세요.</p>}<button type="button" onClick={()=>{clear();setCampaigns(null);setGroups(null);setProducts(null);setCatalogReload(n=>n+1);setReload(n=>n+1);}}>상품 목록 다시 불러오기</button><p>조회한 목록의 전체 포함 여부는 확인되지 않았습니다.</p></>}
 </section>;
}
