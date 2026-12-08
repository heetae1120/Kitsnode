import {useState} from 'react';
import type {OperationsSupervisorApi} from './operations-supervisor-panel';
type Account={connectionId:string;name:string};
type RecordItem={producerId:string;key:string;updatedAt:string};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const text=(x:unknown)=>typeof x==='string'?x:'미확인';
const time=(x:unknown)=>typeof x==='number'||typeof x==='string'?new Date(x).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'미확인';
export function SupervisionSharedRecords({api,identity,accountNames}:{accountNames?:{scopeId:string;name:string}[];api:OperationsSupervisorApi;identity:{actorId:string;sessionId:string}}){
 const [accounts,setAccounts]=useState<Account[]>([]),[connection,setConnection]=useState(''),[items,setItems]=useState<RecordItem[]>([]),[report,setReport]=useState<Record<string,unknown>|null>(null),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 async function request(input:Parameters<OperationsSupervisorApi['request']>[0]){const x=await api.request(input);if(!object(x)||x.status!=='ready'||x.actorId!==identity.actorId||x.sessionId!==identity.sessionId||!object(x.shared))throw Error('unavailable');return x.shared;}
 async function list(id:string){setConnection(id);setItems([]);setReport(null);const x=await request({action:'shared_list',connectionId:id});if(!Array.isArray(x.items)||x.items.length>30||x.items.some(v=>!object(v)||typeof v.producerId!=='string'||typeof v.key!=='string'||typeof v.updatedAt!=='string'))throw Error('unavailable');setItems(x.items as RecordItem[]);setMessage(x.items.length?'최근 보고서 30건까지 표시합니다.':'아직 공유된 보고서가 없습니다.');}
 async function run(fn:()=>Promise<void>){setBusy(true);setMessage('불러오는 중…');try{await fn();}catch{setMessage('공유 기록을 불러오지 못했습니다. 연결 상태를 확인해 주세요.');}finally{setBusy(false);}}
 async function show(){await run(async()=>{const x=await request({action:'shared_accounts'});if(!Array.isArray(x.items)||x.items.length>100||x.items.some(v=>!object(v)||typeof v.connectionId!=='string'||typeof v.name!=='string'))throw Error('unavailable');const a=x.items as Account[];setAccounts(a);setOpen(true);if(a[0])await list(a[0].connectionId);else setMessage('연결된 광고주가 없습니다.');});}
 async function read(item:RecordItem){await run(async()=>{const x=await request({action:'shared_read',connectionId:connection,producerId:item.producerId,key:item.key});if(typeof x.content!=='string'||x.content.length>4194304)throw Error('unavailable');const value:unknown=JSON.parse(x.content);if(!object(value)||value.schemaVersion!==1||value.connectionId!==connection||value.mode!=='rule_based_supervision')throw Error('unavailable');setReport(value);setMessage('공유 보고서를 불러왔습니다.');});}
 const products=Array.isArray(report?.products)?report.products.filter(object).slice(0,1000):[],profiles=Array.isArray(report?.profiles)?report.profiles.filter(object).slice(0,500):[],alerts=Array.isArray(report?.alerts)?report.alerts.filter(object).slice(0,1000):[],exposure=Array.isArray(report?.exposureObservations)?report.exposureObservations.filter(object).slice(0,2000):[];
 const alertLabel:Record<string,string>={status_unavailable:'상태 확인 필요',daily_budget_reached:'일 예산 도달',execution_attention:'자동입찰 실행 확인 필요'};
 return <div className="supervision-shared-records">
  <button type="button" disabled={busy} onClick={()=>void show()}>공유 기록 보기</button>
  {open&&<><label>광고주 <select aria-label="공유 기록 광고주" value={connection} disabled={busy} onChange={e=>void run(()=>list(e.target.value))}>{accounts.map(a=><option key={a.connectionId} value={a.connectionId}>{accountNames?.find(n=>n.scopeId===a.connectionId)?.name??a.name}</option>)}</select></label>
   <button type="button" disabled={busy||!connection} onClick={()=>void run(()=>list(connection))}>기록 새로고침</button>
   {items.length>0&&<ul aria-label="공유 보고서 목록">{items.map(i=><li key={i.producerId+':'+i.key}><button type="button" disabled={busy} onClick={()=>void read(i)}>{i.key.slice(4,14)} · 저장 {time(i.updatedAt)} · PC {i.producerId.slice(0,6)}</button></li>)}</ul>}
   {report&&<article aria-label="공유 운영 보고서"><h4>{report.sample===true?text(report.companyName):accountNames?.find(a=>a.scopeId===connection)?.name??text(report.companyName)} · {time(report.observedAtMs)}</h4>{report.sample===true&&<p>저장·조회 검증용 샘플 · 실제 광고 실적이 아닙니다.</p>}<p>저장 설정 {profiles.length}개 · 상품 {products.length}개 · 확인 필요 {alerts.length}건</p>
    {alerts.length>0&&<ul>{alerts.map((a,i)=><li key={i}>{alertLabel[text(a.code)]??'확인 필요'} · {text(a.productId)}</li>)}</ul>}
    <table><caption>저장 설정</caption><thead><tr><th>설정</th><th>대표 키워드</th><th>기기</th><th>입찰 범위</th><th>운영 시간</th></tr></thead><tbody>{profiles.map((p,i)=><tr key={i}><td>{text(p.name)}{p.selected?' · 선택 설정':''}</td><td>{text(p.representativeKeyword)}</td><td>{p.device==='pc'?'PC':p.device==='mobile'?'모바일':'PC·모바일'}</td><td>{object(p.settings)&&typeof p.settings.minBid==='number'&&typeof p.settings.maxBid==='number'?p.settings.minBid.toLocaleString('ko-KR')+'~'+p.settings.maxBid.toLocaleString('ko-KR')+'원':'미확인'}</td><td>{object(p.settings)&&Array.isArray(p.settings.windows)?p.settings.windows.filter(object).map(w=>{const minute=(n:unknown)=>typeof n==='number'?String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0'):'?';return (typeof w.day==='number'?'일월화수목금토'[w.day]:'?')+' '+minute(w.startMinute)+'~'+minute(w.endMinute);}).join(' · '):'미확인'}</td></tr>)}</tbody></table>
    <table><caption>광고·자동입찰 상태</caption><thead><tr><th>상품</th><th>광고</th><th>자동입찰</th><th>입찰가</th></tr></thead><tbody>{products.map((p,i)=><tr key={i}><td>{text(p.name??p.productId)}</td><td>{object(p.advertising)?p.advertising.state==='ON_AIR'?'집행 가능':p.advertising.state==='OFF_AIR'?'중지':'확인 필요':'미확인'}</td><td>{object(p.execution)?p.execution.running?'실행 중':'중지':'미확인'}</td><td>{typeof p.currentBid==='number'?p.currentBid.toLocaleString('ko-KR')+'원':'미확인'}</td></tr>)}</tbody></table>
    {exposure.length>0&&<table><caption>대표 키워드 첫 노출 관측</caption><thead><tr><th>키워드</th><th>첫 관측</th><th>순위</th></tr></thead><tbody>{exposure.map((e,i)=><tr key={i}><td>{text(e.keyword)}</td><td>{time(e.firstObservedAtMs)}</td><td>{typeof e.rank==='number'?e.rank:'미확인'}</td></tr>)}</tbody></table>}
    <p className="scope-note">관측 당시의 기록입니다. 현재 집행 상태와 다를 수 있습니다.</p>
   </article>}
  </>}
  <p role="status">{message}</p>
 </div>;
}
