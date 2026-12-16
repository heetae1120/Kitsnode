import type {MonitoredProduct} from './product-advertising-monitor';
import {OperationsSupervisorPanel,type OperationsSupervisorApi} from './operations-supervisor-panel';
import {OperationsCalendar} from './operations-calendar';
import {useCallback,useEffect,useState} from 'react';
import {createPortal} from 'react-dom';
import {AdminLogin} from './admin-login';
import {ConnectedExecutionHost} from './connected-execution-host';
import {DesktopRequestRoot} from './desktop-request-root';
import {ConnectedProductWorkspace} from './connected-product-workspace';
import {ManagedConnections} from './managed-connections';
import {useAdvertiserNames} from './advertiser-names';
import {RegisteredProducts,type PortfolioApi} from './registered-products';

type Identity={status:'authenticated';actorId:string;sessionId:string};
type Account={scopeId:string;name:string;adAccountId?:string;customerId?:string};
type Session=NonNullable<Parameters<typeof AdminLogin>[0]['session']>;
type Requests=NonNullable<Parameters<typeof DesktopRequestRoot>[0]['requests']>;
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
function accountsFrom(value:unknown,identity:Identity):Account[]|null {
 if(!object(value)||value.status!=='ready'||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId||!Array.isArray(value.items)||value.items.length>100)return null;
 const result:Account[]=[];
 for(const item of value.items){if(!object(item)||!uuid(item.scopeId)||typeof item.name!=='string'||!item.name.trim()||item.name.length>100||/[\u0000-\u001f\u007f]/.test(item.name)||result.some(x=>x.scopeId===item.scopeId))return null;result.push({scopeId:item.scopeId,name:item.name,...(typeof item.adAccountId==='string'&&typeof item.customerId==='string'?{adAccountId:item.adAccountId,customerId:item.customerId}:{})});}
 return result;
}
type ProductTarget={connectionId:string;campaignId:string;groupId:string;productId:string;profileId?:string;productName?:string;campaignName?:string;groupName?:string};
const productPreferenceKey=(actorId:string,connectionId:string)=>'kitsnode:last-product:'+actorId+':'+connectionId;
function readProductPreference(actorId:string,connectionId:string):ProductTarget|null{
 try{const x=JSON.parse(localStorage.getItem(productPreferenceKey(actorId,connectionId))||'null');if(!object(x)||x.connectionId!==connectionId||!['campaignId','groupId','productId'].every((k,i)=>typeof x[k]==='string'&&new RegExp('^'+['cmp','grp','nad'][i]+'-[A-Za-z0-9-]{1,100}$').test(String(x[k])))||x.profileId!==undefined&&!uuid(x.profileId))return null;return {connectionId,campaignId:String(x.campaignId),groupId:String(x.groupId),productId:String(x.productId),...(uuid(x.profileId)?{profileId:x.profileId}:{}),...Object.fromEntries(['productName','campaignName','groupName'].filter(k=>typeof x[k]==='string'&&String(x[k]).trim()&&String(x[k]).length<=160&&!/[\u0000-\u001f\u007f]/.test(String(x[k]))).map(k=>[k,x[k]]))};}catch{return null;}
}
type Preference={actorId:string;connectionId:string|null;name?:string;adAccountId?:string;customerId?:string};
const preferenceKey=(actorId:string)=>`kitsnode:connected-advertiser:${actorId}`;
function readPreference(actorId:string):Preference|null{
 try{const value=JSON.parse(localStorage.getItem(preferenceKey(actorId))||'null');if(!object(value)||!(value.connectionId===null||uuid(value.connectionId)))return null;return {actorId,connectionId:value.connectionId,...(typeof value.name==='string'&&value.name.trim()&&value.name.length<=100&&typeof value.adAccountId==='string'&&typeof value.customerId==='string'?{name:value.name,adAccountId:value.adAccountId,customerId:value.customerId}:{})};}catch{return null;}
}
function SystemDiagnostics({identity,session,host,supervisor,accountNames}:{identity:Identity;session:Session;host:NonNullable<Parameters<typeof ConnectedExecutionHost>[0]['host']>;supervisor?:OperationsSupervisorApi;accountNames:Account[]}) {
 const [open,setOpen]=useState(false);
 return <details className="system-diagnostics" onToggle={event=>setOpen(event.currentTarget.open)}><summary>시스템 상태</summary>{open?<><ConnectedExecutionHost identity={identity} session={session} host={host}/><OperationsSupervisorPanel identity={identity} api={supervisor} accountNames={accountNames}/></>:null}</details>;
}

/** Configured desktop composition. Session/account changes unmount previous
 * drafts immediately; stale asynchronous lists never revive another session. */
export function ConnectedAdminDesktop({session,accounts,requests,requestHost,connectionHost,productHost,catalog,drafts,performanceReports,dailyBudgets,executionControls,rulePreparation,executionHost,managedConnections,registeredProducts,advertisingProfiles,campaignBudget,operationsSupervisor,shoppingRank,crossExclusions,profileExecution,advertisingSchedule,groupAdvertising,campaignAdvertising,exposureObservations}:{session:Session;accounts:{list:()=>Promise<unknown>};requests:Requests;requestHost:Element;connectionHost?:Element;productHost?:Element;catalog?:Parameters<typeof ConnectedProductWorkspace>[0]['catalog'];drafts?:Parameters<typeof ConnectedProductWorkspace>[0]['drafts'];performanceReports?:Parameters<typeof ConnectedProductWorkspace>[0]['performanceReports'];dailyBudgets?:Parameters<typeof ConnectedProductWorkspace>[0]['dailyBudgets'];executionControls?:Parameters<typeof ConnectedProductWorkspace>[0]['executionControls'];rulePreparation?:Parameters<typeof ConnectedProductWorkspace>[0]['rulePreparation'];executionHost?:Parameters<typeof ConnectedExecutionHost>[0]['host'];managedConnections?:Parameters<typeof ManagedConnections>[0]['api'];registeredProducts?:PortfolioApi;advertisingProfiles?:Parameters<typeof ConnectedProductWorkspace>[0]['advertisingProfiles'];campaignBudget?:Parameters<typeof ConnectedProductWorkspace>[0]['campaignBudget'];operationsSupervisor?:OperationsSupervisorApi;shoppingRank?:Parameters<typeof ConnectedProductWorkspace>[0]['shoppingRank'];crossExclusions?:Parameters<typeof ConnectedProductWorkspace>[0]['crossExclusions'];profileExecution?:Parameters<typeof ConnectedProductWorkspace>[0]['profileExecution'];advertisingSchedule?:Parameters<typeof ConnectedProductWorkspace>[0]['advertisingSchedule'];groupAdvertising?:Parameters<typeof ConnectedProductWorkspace>[0]['groupAdvertising'];campaignAdvertising?:Parameters<typeof ConnectedProductWorkspace>[0]['campaignAdvertising'];exposureObservations?:Parameters<typeof ConnectedProductWorkspace>[0]['exposureObservations']}) {
 const [identity,setIdentity]=useState<Identity|null>(null),[refresh,setRefresh]=useState(0),[loginEpoch,setLoginEpoch]=useState(0);
 const [preference,setPreference]=useState<Preference|null>(null);
 const [productTarget,setProductTarget]=useState<ProductTarget|null>(null);
 const [monitoringTarget,setMonitoringTarget]=useState<(MonitoredProduct&{connectionId:string;identityKey:string})|null>(null);
 const [mountedWorkspace,setMountedWorkspace]=useState(''),[supervisorOpen,setSupervisorOpen]=useState(false);
 const [workspaceView,setWorkspaceView]=useState('advertisers'),[connectionOpen,setConnectionOpen]=useState(false);
 useEffect(()=>{const host=document.getElementById('main-workspace');if(!host)return;const update=()=>setWorkspaceView(host.dataset.workspaceView||'advertisers');update();const observer=new MutationObserver(update);observer.observe(host,{attributes:true,attributeFilter:['data-workspace-view']});return()=>observer.disconnect();},[]);
 const [listed,setListed]=useState<{key:string;items:Account[]|null}|null>(null);
 const onSession=useCallback((value:Identity|null)=>{setIdentity(previous=>previous?.actorId===value?.actorId&&previous?.sessionId===value?.sessionId?previous:value);if(value===null){setListed(null);setPreference(null);setProductTarget(null);setMonitoringTarget(null);}},[]);
 const identityKey=identity?`${identity.actorId}:${identity.sessionId}`:'';
 useEffect(()=>{
  let active=true;if(!identity)return()=>{active=false;};
  const current=identity;
  void Promise.resolve().then(()=>accounts.list()).then(value=>{if(active){setPreference(previous=>previous?.actorId===current.actorId?previous:readPreference(current.actorId));setListed({key:identityKey,items:accountsFrom(value,current)});}}).catch(()=>{if(active)setListed({key:identityKey,items:null});});
  return()=>{active=false;};
 },[identityKey,accounts,refresh]);
 useEffect(()=>{
  if(!identity)return;
  let active=true,busy=false;
  const timer=setInterval(()=>{if(busy)return;busy=true;void session.status().then(value=>{
   if(active&&(!object(value)||!['authenticated','refreshing'].includes(String(value.status))||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId)){onSession(null);setLoginEpoch(n=>n+1);}
  }).catch(()=>{if(active){onSession(null);setLoginEpoch(n=>n+1);}}).finally(()=>{busy=false;});},5000);
  return()=>{active=false;clearInterval(timer);};
 },[identityKey,session,onSession]);
 const currentList=listed?.key===identityKey?listed:null;
 const namedAccounts=useAdvertiserNames(identity,currentList?.items,managedConnections);
 const preferred=preference?.actorId===identity?.actorId?preference:null;
 const bound=namedAccounts.find(x=>x.scopeId===preferred?.connectionId)??(!preferred&&namedAccounts.length===1?namedAccounts[0]:null);
 const named=bound&&preferred?.connectionId===bound.scopeId&&preferred.adAccountId===bound.adAccountId&&preferred.customerId===bound.customerId?preferred.name:null;
 const selected=bound?{...bound,name:bound.name.startsWith('광고계정')&&named?named:bound.name}:null;
 const workspaceKey=selected?identityKey+':'+selected.scopeId:'';
 const needsWorkspace=workspaceView==='bidding';
 useEffect(()=>{if(needsWorkspace&&workspaceKey)setMountedWorkspace(workspaceKey);},[needsWorkspace,workspaceKey]);
 const chooseAccount=(connectionId:string)=>{
  if(!identity||connectionId&&!namedAccounts.some(a=>a.scopeId===connectionId))return;
  const next:Preference={actorId:identity.actorId,connectionId:connectionId||null};
  setPreference(next);try{localStorage.setItem(preferenceKey(identity.actorId),JSON.stringify(next));}catch{}
 };
 const changed:NonNullable<Parameters<typeof ManagedConnections>[0]['onChanged']>=(connectionId,advertiser)=>{
  if(!identity)return;setConnectionOpen(false);
  const next:Preference={actorId:identity.actorId,connectionId:connectionId??null,...(connectionId&&advertiser?{name:advertiser.name,adAccountId:advertiser.adAccountId,customerId:advertiser.customerId}:{})};
  try{localStorage.setItem(preferenceKey(identity.actorId),JSON.stringify(next));}catch{}
  setPreference(next);setListed(null);setRefresh(n=>n+1);
 };
 const connectionPanel=identity&&managedConnections?<ManagedConnections key={identityKey} identity={identity} session={session} api={managedConnections} accounts={namedAccounts} onChanged={changed}/>:managedConnections?<section className="managed-connection-card" aria-label="광고주 연결"><div className="connection-heading"><h2>광고주 연결</h2><button type="button" disabled>네이버 광고주 목록 조회</button></div></section>:null;
 const rememberTarget=useCallback((target:{campaignId:string;groupId:string;productId:string;productName?:string;campaignName?:string;groupName?:string})=>{
  if(!identity||!selected)return;const stored=readProductPreference(identity.actorId,selected.scopeId);
  const sameStored=stored&&stored.campaignId===target.campaignId&&stored.groupId===target.groupId&&stored.productId===target.productId;
  const next:ProductTarget={connectionId:selected.scopeId,...target,...(sameStored&&stored.profileId?{profileId:stored.profileId}:{})};
  setProductTarget(old=>old?.connectionId===next.connectionId&&old.campaignId===next.campaignId&&old.groupId===next.groupId&&old.productId===next.productId?old:next);
  try{localStorage.setItem(productPreferenceKey(identity.actorId,selected.scopeId),JSON.stringify(next));}catch{}
 },[identityKey,selected?.scopeId]);
 useEffect(()=>{if(identity&&selected)setProductTarget(old=>old?.connectionId===selected.scopeId?old:readProductPreference(identity.actorId,selected.scopeId));},[identityKey,selected?.scopeId]);
 const openTarget=(target:ProductTarget,view:'bidding'|'advertisers')=>{
  if(!identity||!currentList?.items?.some(a=>a.scopeId===target.connectionId))return;
  if(selected?.scopeId!==target.connectionId){const next={actorId:identity.actorId,connectionId:target.connectionId};setPreference(next);try{localStorage.setItem(preferenceKey(identity.actorId),JSON.stringify(next));}catch{}}
  if(view==='advertisers')setMonitoringTarget(null);
  setProductTarget(target);try{localStorage.setItem(productPreferenceKey(identity.actorId,target.connectionId),JSON.stringify(target));}catch{}
  document.querySelector<HTMLButtonElement>('button[data-section="'+view+'"]')?.click();
 };
 const viewOperations=(target:MonitoredProduct)=>{
  if(!identity||!selected)return;
  setMonitoringTarget({identityKey,connectionId:selected.scopeId,...target});
  document.querySelector<HTMLButtonElement>('button[data-section="advertisers"]')?.click();
 };
 const accountBar=<div className="operations-account-bar"><div><strong>{selected?.name??'광고주를 선택하세요'}</strong>{selected?.adAccountId&&<small>광고계정 {selected.adAccountId}</small>}{identity&&namedAccounts.length>0&&<label>운영할 광고주<select aria-label="운영할 광고주" value={selected?.scopeId??''} onChange={event=>chooseAccount(event.target.value)}><option value="">광고주 선택</option>{namedAccounts.map(a=><option value={a.scopeId} key={a.scopeId}>{a.name}{namedAccounts.filter(other=>other.name===a.name).length>1&&a.adAccountId?' · '+a.adAccountId:''}</option>)}</select></label>}</div>{connectionPanel&&<details className="connection-management" open={connectionOpen} onToggle={event=>setConnectionOpen(event.currentTarget.open)}><summary>업체 연결 관리</summary>{connectionPanel}</details>}</div>;
 const makePortfolio=()=>identity&&selected?<RegisteredProducts key={('portfolio:'+identityKey+':'+selected.scopeId)} identity={identity} connectionId={selected.scopeId} advertiserName={selected.name} api={registeredProducts} session={session} profileExecution={profileExecution} shoppingRank={shoppingRank} advertisingProfiles={advertisingProfiles} crossExclusions={crossExclusions} advertisingSchedule={advertisingSchedule} campaignAdvertising={campaignAdvertising} campaignBudget={campaignBudget} dashboardMode groupAdvertising={groupAdvertising} exposureObservations={exposureObservations} initialMonitoringTarget={monitoringTarget?.identityKey===identityKey&&monitoringTarget.connectionId===selected.scopeId?monitoringTarget:null} onMonitoringClosed={()=>setMonitoringTarget(null)} onOpenProduct={target=>openTarget({connectionId:selected.scopeId,...target},'bidding')}/>:null;
 const workspace=identity?selected?<section className="advertiser-dashboard" aria-label="광고주 대시보드">{makePortfolio()}</section>:<p role="status">{!currentList?'연결 정보를 확인하고 있습니다.':currentList.items===null?'연결 정보를 확인하지 못했습니다.':'먼저 업체 연결 관리에서 광고주를 연결해 주세요.'}</p>:null;
 const productWorkspace=identity&&selected&&catalog&&drafts&&(needsWorkspace||mountedWorkspace===workspaceKey)?<>

  <ConnectedProductWorkspace active={workspaceView==='bidding'} key={identityKey+':'+selected.scopeId} identity={identity} accounts={[selected]} session={session} catalog={catalog} initialTarget={productTarget?.connectionId===selected.scopeId?productTarget:null} onTargetChange={rememberTarget} onViewOperations={viewOperations} drafts={drafts} requests={requests} dailyBudgets={dailyBudgets} executionControls={executionControls} rulePreparation={rulePreparation} advertisingProfiles={advertisingProfiles} campaignBudget={campaignBudget} shoppingRank={shoppingRank} crossExclusions={crossExclusions} profileExecution={profileExecution} advertisingSchedule={advertisingSchedule} groupAdvertising={groupAdvertising} campaignAdvertising={campaignAdvertising} exposureObservations={exposureObservations}/>
 </>:null;
 const calendarAccounts=namedAccounts.map(a=>a.scopeId===selected?.scopeId?selected:a);
 return <><AdminLogin key={loginEpoch} enabled session={session} onSession={onSession} connectedAdvertiser={selected?.name}/>{identity&&executionHost?<SystemDiagnostics key={identityKey} identity={identity} session={session} host={executionHost} supervisor={operationsSupervisor} accountNames={namedAccounts}/>:null}{connectionHost?createPortal(accountBar,connectionHost):null}{createPortal(<>{workspaceView==='advertisers'&&<><div className="operations-view-switch" aria-label="운영 보기 방식"><button type="button" aria-pressed="true" onClick={()=>document.querySelector<HTMLButtonElement>('button[data-section="advertisers"]')?.click()}>목록</button><button type="button" aria-pressed="false" onClick={()=>document.querySelector<HTMLButtonElement>('button[data-section="calendar"]')?.click()}>달력</button></div>{workspace}</>}{identity&&<div hidden={workspaceView!=='calendar'}><div className="operations-view-switch" aria-label="운영 보기 방식"><button type="button" aria-pressed="false" onClick={()=>document.querySelector<HTMLButtonElement>('button[data-section="advertisers"]')?.click()}>목록</button><button type="button" aria-pressed="true">달력</button></div><OperationsCalendar key={'calendar:'+identityKey} identity={identity} accounts={calendarAccounts} api={advertisingProfiles} portfolio={registeredProducts} advertisingSchedule={advertisingSchedule} active={workspaceView==='calendar'} selectedConnectionId={selected?.scopeId} onOpenProfile={target=>openTarget(target,'bidding')} onOpenReport={target=>openTarget(target,'advertisers')}/></div>}</>,requestHost)}{productHost?createPortal(productWorkspace,productHost):null}</>;
}
