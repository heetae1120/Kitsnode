import {useCallback,useEffect,useState} from 'react';
import {createPortal} from 'react-dom';
import {AdminLogin} from './admin-login';
import {ConnectedExecutionHost} from './connected-execution-host';
import {DesktopRequestRoot} from './desktop-request-root';
import {ConnectedProductWorkspace} from './connected-product-workspace';
import {ManagedConnections} from './managed-connections';

type Identity={status:'authenticated';actorId:string;sessionId:string};
type Account={scopeId:string;name:string};
type Session=NonNullable<Parameters<typeof AdminLogin>[0]['session']>;
type Requests=NonNullable<Parameters<typeof DesktopRequestRoot>[0]['requests']>;
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
function accountsFrom(value:unknown,identity:Identity):Account[]|null {
 if(!object(value)||value.status!=='ready'||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId||!Array.isArray(value.items)||value.items.length>100)return null;
 const result:Account[]=[];
 for(const item of value.items){if(!object(item)||!uuid(item.scopeId)||typeof item.name!=='string'||!item.name.trim()||item.name.length>100||/[\u0000-\u001f\u007f]/.test(item.name)||result.some(x=>x.scopeId===item.scopeId))return null;result.push({scopeId:item.scopeId,name:item.name});}
 return result;
}
function SystemDiagnostics({identity,session,host}:{identity:Identity;session:Session;host:NonNullable<Parameters<typeof ConnectedExecutionHost>[0]['host']>}) {
 const [open,setOpen]=useState(false);
 return <details className="system-diagnostics" onToggle={event=>setOpen(event.currentTarget.open)}><summary>시스템 상태</summary>{open?<ConnectedExecutionHost identity={identity} session={session} host={host}/>:null}</details>;
}

/** Configured desktop composition. Session/account changes unmount previous
 * drafts immediately; stale asynchronous lists never revive another session. */
export function ConnectedAdminDesktop({session,accounts,requests,requestHost,connectionHost,productHost,catalog,drafts,performanceReports,dailyBudgets,executionControls,rulePreparation,executionHost,managedConnections}:{session:Session;accounts:{list:()=>Promise<unknown>};requests:Requests;requestHost:Element;connectionHost?:Element;productHost?:Element;catalog?:Parameters<typeof ConnectedProductWorkspace>[0]['catalog'];drafts?:Parameters<typeof ConnectedProductWorkspace>[0]['drafts'];performanceReports?:Parameters<typeof ConnectedProductWorkspace>[0]['performanceReports'];dailyBudgets?:Parameters<typeof ConnectedProductWorkspace>[0]['dailyBudgets'];executionControls?:Parameters<typeof ConnectedProductWorkspace>[0]['executionControls'];rulePreparation?:Parameters<typeof ConnectedProductWorkspace>[0]['rulePreparation'];executionHost?:Parameters<typeof ConnectedExecutionHost>[0]['host'];managedConnections?:Parameters<typeof ManagedConnections>[0]['api']}) {
 const [identity,setIdentity]=useState<Identity|null>(null),[refresh,setRefresh]=useState(0),[loginEpoch,setLoginEpoch]=useState(0);
 const [performanceView,setPerformanceView]=useState<'analysis'|'report'>(()=>document.getElementById('main-workspace')?.dataset.workspaceView==='analysis'?'analysis':'report');
 useEffect(()=>{
  const workspace=document.getElementById('main-workspace');if(!workspace)return;
  const update=()=>setPerformanceView(workspace.dataset.workspaceView==='analysis'?'analysis':'report');
  update();const observer=new MutationObserver(update);observer.observe(workspace,{attributes:true,attributeFilter:['data-workspace-view']});return()=>observer.disconnect();
 },[]);
 const [listed,setListed]=useState<{key:string;items:Account[]|null}|null>(null);
 const onSession=useCallback((value:Identity|null)=>{setIdentity(previous=>previous?.actorId===value?.actorId&&previous?.sessionId===value?.sessionId?previous:value);if(value===null)setListed(null);},[]);
 const identityKey=identity?`${identity.actorId}:${identity.sessionId}`:'';
 useEffect(()=>{
  let active=true;if(!identity)return()=>{active=false;};
  const current=identity;
  void Promise.resolve().then(()=>accounts.list()).then(value=>{if(active)setListed({key:identityKey,items:accountsFrom(value,current)});}).catch(()=>{if(active)setListed({key:identityKey,items:null});});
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
 const connectionPanel=identity&&managedConnections?<ManagedConnections key={identityKey} identity={identity} session={session} api={managedConnections} accounts={currentList?.items??[]} onChanged={()=>{setListed(null);setRefresh(n=>n+1);}}/>:managedConnections?<section className="managed-connection-card" aria-label="광고주 연결"><div className="connection-heading"><h2>광고주 연결</h2><button type="button" disabled>네이버 광고주 목록 조회</button></div></section>:null;
 const workspace=!identity?<p role="status">로그인 후 광고주를 연결하세요.</p>
  :<>{!connectionHost?connectionPanel:null}<div className="account-list-toolbar"><h3>연결된 광고주</h3><button type="button" className="account-list-refresh" onClick={()=>{setListed(null);setRefresh(n=>n+1);}}>새로고침</button></div>
   {!currentList?<p role="status">위임된 광고계정을 확인하고 있습니다.</p>:currentList.items===null?<p role="status">광고계정을 확인하지 못했습니다. 다시 불러와 주세요.</p>
    :currentList.items.length===0?<p role="status">상단에서 광고주를 연결해 주세요.</p>
    :<DesktopRequestRoot key={identityKey} enabled identity={identity} accounts={currentList.items} session={session} requests={requests}/>}</>;
 const productWorkspace=identity&&currentList?.items&&catalog&&drafts?<ConnectedProductWorkspace key={identityKey} identity={identity} accounts={currentList.items} session={session} catalog={catalog} drafts={drafts} requests={requests} performanceReports={performanceReports} performanceView={performanceView} dailyBudgets={dailyBudgets} executionControls={executionControls} rulePreparation={rulePreparation}/>:<p role="status">광고주를 연결한 후 상품을 선택하세요.</p>;
 return <><AdminLogin key={loginEpoch} enabled session={session} onSession={onSession}/>{identity&&executionHost?<SystemDiagnostics key={identityKey} identity={identity} session={session} host={executionHost}/>:null}{connectionHost?createPortal(connectionPanel,connectionHost):null}{createPortal(workspace,requestHost)}{productHost?createPortal(productWorkspace,productHost):null}</>;
}
