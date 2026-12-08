// Browser integration harness for retained components that are intentionally
// absent from the beginner desktop. Exercise real components, not obsolete menus.
import {useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createPortal} from 'react-dom';
import {AdminLogin} from '../renderer/admin-login';
import {DesktopRequestRoot} from '../renderer/desktop-request-root';
import {ConnectedDailyBudget} from '../renderer/connected-daily-budget';
import {ConnectedPerformanceReport} from '../renderer/connected-performance-report';
import {ConnectedRulePreparation} from '../renderer/connected-rule-preparation';
import {ConnectedExecutionControl} from '../renderer/connected-execution-control';
import {SimpleAutobidSettings} from '../renderer/simple-autobid-settings';
import {validProductSettings,type ProductSettings} from '../../src/components/agency/autobid-product-settings-panel';
type Identity={actorId:string;sessionId:string};
type Item={id:string;name:string};
type Host={adminSession:NonNullable<Parameters<typeof AdminLogin>[0]['session']>;adminAccounts:{list:()=>Promise<any>};advertiserRequests:any;adminCatalog:any;productDrafts:any;dailyBudgets:any;performanceReports:any;rulePreparation:any;executionControls:any};
function Target({host,identity,kind,accounts}:{host:Host;identity:Identity;kind:string;accounts:{scopeId:string;name:string}[]}){
 const [account,setAccount]=useState(''),[campaign,setCampaign]=useState(''),[group,setGroup]=useState(''),[product,setProduct]=useState('');
 const [campaigns,setCampaigns]=useState<Item[]>([]),[groups,setGroups]=useState<Item[]>([]),[products,setProducts]=useState<Item[]>([]);
 useEffect(()=>{let active=true;setCampaign('');setCampaigns([]);if(account)void host.adminCatalog.read({action:'campaigns',connectionId:account}).then((x:any)=>{if(active)setCampaigns(x.items??[]);});return()=>{active=false;};},[account]);
 useEffect(()=>{let active=true;setGroup('');setGroups([]);if(account&&campaign)void host.adminCatalog.read({action:'groups',connectionId:account,campaignId:campaign}).then((x:any)=>{if(active)setGroups(x.items??[]);});return()=>{active=false;};},[account,campaign]);
 useEffect(()=>{let active=true;setProduct('');setProducts([]);if(account&&campaign&&group)void host.adminCatalog.read({action:'products',connectionId:account,campaignId:campaign,groupId:group}).then((x:any)=>{if(active)setProducts(x.items??[]);});return()=>{active=false;};},[account,campaign,group]);
 return <><label>설정 광고계정<select aria-label="설정 광고계정" value={account} onChange={e=>setAccount(e.target.value)}><option value="">선택</option>{accounts.map(x=><option key={x.scopeId} value={x.scopeId}>{x.name}</option>)}</select></label><label>쇼핑 캠페인<select aria-label="쇼핑 캠페인" value={campaign} onChange={e=>setCampaign(e.target.value)}><option value="">선택</option>{campaigns.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label><label>쇼핑 광고그룹<select aria-label="쇼핑 광고그룹" value={group} onChange={e=>setGroup(e.target.value)}><option value="">선택</option>{groups.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label><label>쇼핑 상품<select aria-label="쇼핑 상품" value={product} onChange={e=>setProduct(e.target.value)}><option value="">선택</option>{products.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>{product&&<Component key={[identity.actorId,identity.sessionId,account,product].join(':')} host={host} identity={identity} kind={kind} connectionId={account} productId={product} productName={products.find(x=>x.id===product)?.name??product}/>}</>;
}
function Component({host,identity,kind,connectionId,productId,productName}:{host:Host;identity:Identity;kind:string;connectionId:string;productId:string;productName:string}){
 useEffect(()=>{if(kind==='performance'){const main=document.getElementById('main-workspace');if(main)main.dataset.workspaceView='reports';}},[kind]);
 const [draft,setDraft]=useState<{revision:number;settings:ProductSettings|null}|null>(null),[edited,setEdited]=useState<ProductSettings|null>(null),[dirty,setDirty]=useState(false),[reload,setReload]=useState(0),[controlRefresh,setControlRefresh]=useState(0),[message,setMessage]=useState(''),[view,setView]=useState<'analysis'|'report'>('report');
 useEffect(()=>{if(kind!=='rule'&&kind!=='execution')return;let active=true;void host.productDrafts.read({connectionId,productId}).then((x:any)=>{if(active&&x.status==='ready'&&x.actorId===identity.actorId&&x.sessionId===identity.sessionId){setDraft({revision:x.revision,settings:x.settings});setEdited(x.settings);setDirty(false);}});return()=>{active=false;};},[reload]);
 const save=async(input:any)=>{const x=await host.productDrafts.save(input);if(x.status==='saved'){setReload(n=>n+1);setMessage('설정 초안을 저장했습니다. 최신 내용을 다시 불러와 주세요.');}return x;};
 if(kind==='daily')return <ConnectedDailyBudget identity={identity} connectionId={connectionId} productId={productId} productName={productName} session={host.adminSession} budgets={host.dailyBudgets}/>;
 if(kind==='performance')return <><button onClick={()=>setView('analysis')}>분석 보기</button><button onClick={()=>setView('report')}>보고서 보기</button><ConnectedPerformanceReport identity={identity} connectionId={connectionId} productId={productId} productName={productName} session={host.adminSession} reports={host.performanceReports} view={view}/></>;
 return <>{draft&&<SimpleAutobidSettings key={draft.revision} connectionId={connectionId} productId={productId} productName={productName} initial={draft.settings} revision={draft.revision} save={save} onDirty={()=>setDirty(true)} onChange={setEdited} hideSave={kind==='rule'}/>}<p role="status">{message}</p>{kind==='rule'&&<><button disabled={!draft||!edited} onClick={()=>void save({connectionId,productId,operationId:crypto.randomUUID(),expectedRevision:draft?.revision,settings:edited})}>설정 초안 저장</button><ConnectedRulePreparation key={'rule:'+draft?.revision} identity={identity} connectionId={connectionId} productId={productId} productName={productName} session={host.adminSession} preparation={host.rulePreparation} onRuleChanged={()=>setControlRefresh(n=>n+1)}/></>}<ConnectedExecutionControl key={'control:'+controlRefresh} identity={identity} connectionId={connectionId} productId={productId} productName={productName} session={host.adminSession} controls={host.executionControls} simple savedDraft={draft&&validProductSettings(draft.settings)?{revision:draft.revision,settings:draft.settings}:null} dirty={dirty}/></>;
}
export function mountComponentHarness(kind:string){
 const host=window as unknown as Host;
 function Harness(){const [identity,setIdentity]=useState<Identity|null>(null),[accounts,setAccounts]=useState<{scopeId:string;name:string}[]>([]),[reload,setReload]=useState(0);useEffect(()=>{let active=true;setAccounts([]);if(identity)void host.adminAccounts.list().then(x=>{if(active&&x.status==='ready'&&x.actorId===identity.actorId&&x.sessionId===identity.sessionId)setAccounts(x.items);});return()=>{active=false;};},[identity?.actorId,identity?.sessionId,reload]);
 const content=!identity?<p>{kind==='requests'?'로그인 후 광고주를 연결하세요.':'광고주를 연결한 후 상품을 선택하세요.'}</p>:kind==='requests'?<><button onClick={()=>setReload(n=>n+1)}>새로고침</button><DesktopRequestRoot enabled identity={identity} accounts={accounts} session={host.adminSession} requests={host.advertiserRequests}/></>:<Target key={identity.actorId+':'+identity.sessionId} host={host} identity={identity} accounts={accounts} kind={kind}/>;
 return <><AdminLogin enabled session={host.adminSession} onSession={setIdentity}/>{createPortal(content,document.getElementById(kind==='requests'?'advertiser-requests':'autobid-workspace')!)}</>;}
 createRoot(document.getElementById('admin-login')!).render(<Harness/>);
}
