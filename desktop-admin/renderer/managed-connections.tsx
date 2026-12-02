import {useEffect,useRef,useState} from 'react';
type Identity={actorId:string;sessionId:string};
type Candidate={adAccountId:string;customerId:string;name:string;role:string};
type Review={version:1;mode:'connect'|'disconnect';connectionId:string;customerId:string;adAccountId:string;evidence:{reference:string;scope:string;termsVersion:string;expiresAt:string};readAllowed:boolean;configureAllowed:boolean;writeAllowed:boolean;reviewedAtMs:number;expiresAtMs:number;[key:string]:unknown};
type Api={request:(input:unknown)=>Promise<unknown>};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const matches=(v:unknown,id:Identity):v is Record<string,unknown>=>object(v)&&v.status==='ready'&&v.ok===true&&v.actorId===id.actorId&&v.sessionId===id.sessionId;
/** The server owns account identity, authorization and immutable review details. */
export function ManagedConnections({identity,session,api,accounts,onChanged}:{identity:Identity;session:{status:()=>Promise<unknown>};api:Api;accounts:{scopeId:string;name:string}[];onChanged:()=>void}){
 const [items,setItems]=useState<Candidate[]>([]),[selected,setSelected]=useState(''),[disconnect,setDisconnect]=useState('');
 const [review,setReview]=useState<Review|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const live=useRef(true),sequence=useRef(0),pending=useRef(false);
 useEffect(()=>{live.current=true;return()=>{live.current=false;sequence.current++;};},[]);
 useEffect(()=>{if(!review)return;const timer=setTimeout(()=>{sequence.current++;pending.current=false;setBusy(false);setReview(null);setMessage('검토가 만료되었습니다. 다시 검토해 주세요.');},Math.max(0,review.expiresAtMs-Date.now()));return()=>clearTimeout(timer);},[review]);
 const clear=()=>{setReview(null);};
 async function request(input:unknown,accept:(value:Record<string,unknown>)=>void){
  if(pending.current)return;pending.current=true;setBusy(true);const ticket=++sequence.current;setMessage('확인하고 있습니다.');
  const valid=()=>live.current&&ticket===sequence.current;
  const same=(s:unknown)=>object(s)&&['authenticated','refreshing'].includes(String(s.status))&&s.actorId===identity.actorId&&s.sessionId===identity.sessionId;
  try{if(!same(await session.status()))throw Error();if(!valid())return;const value=await api.request(input);if(!valid())return;if(!same(await session.status())||!matches(value,identity))throw Error();if(valid())accept(value);}
  catch{if(valid()){clear();setMessage('결과를 확인하지 못했습니다. 목록을 다시 불러와 확인해 주세요.');}}
  finally{if(valid()){pending.current=false;setBusy(false);}}
 }
 function discover(){clear();setItems([]);setSelected('');void request({action:'discover'},value=>{
  if(!Array.isArray(value.items)||value.items.length>100||!value.items.every(v=>object(v)&&typeof v.adAccountId==='string'&&typeof v.customerId==='string'&&typeof v.name==='string'&&typeof v.role==='string'))throw Error();
  setItems(value.items as Candidate[]);setMessage(value.items.length?'':'연결 가능한 광고주가 없습니다.');
 });}
 function prepareConnect(){const item=items.find(v=>v.adAccountId===selected);if(!item)return;clear();void request({action:'review',mode:'connect',adAccountId:item.adAccountId,customerId:item.customerId},showReview);}
 function showReview(value:Record<string,unknown>){const r=value.review;if(!object(r)||r.version!==1||!['connect','disconnect'].includes(String(r.mode))||typeof r.connectionId!=='string'||typeof r.customerId!=='string'||typeof r.adAccountId!=='string'||!object(r.evidence)||typeof r.evidence.reference!=='string'||typeof r.evidence.expiresAt!=='string'||![r.readAllowed,r.configureAllowed,r.writeAllowed].every(v=>typeof v==='boolean')||(r.mode==='connect'&&(r.readAllowed!==true||r.configureAllowed!==false||r.writeAllowed!==false))||typeof r.expiresAtMs!=='number'||r.expiresAtMs<=Date.now())throw Error();setReview(r as Review);setMessage('연결 대상을 확인해 주세요.');}
 function apply(){if(!review||review.expiresAtMs<=Date.now())return;const snapshot=structuredClone(review);clear();void request({action:'apply',operationId:crypto.randomUUID(),review:snapshot},value=>{if(value.connectionId!==snapshot.connectionId||value.mode!==snapshot.mode||!Number.isSafeInteger(value.revision))throw Error();setMessage(snapshot.mode==='connect'?'광고주를 조회 전용으로 연결했습니다.':'프로그램의 광고주 연결을 해제했습니다.');setItems([]);setSelected('');setDisconnect('');onChanged();});}
 return <section className="managed-connection-card" aria-label="광고주 연결">
  <div className="connection-heading"><h2>광고주 연결</h2><button type="button" disabled={busy} onClick={discover}>네이버 광고주 목록 조회</button></div>
  {items.length>0&&<fieldset disabled={busy} aria-label="광고주 선택"><label>연결할 광고주<select value={selected} onChange={e=>{setSelected(e.target.value);clear();}}><option value="">선택해 주세요</option>{items.map(v=><option key={v.adAccountId} value={v.adAccountId}>{v.name} · 고객 ID {v.customerId}</option>)}</select></label><button type="button" disabled={!selected} onClick={prepareConnect}>연결 내용 검토</button></fieldset>}
  {accounts.length>0&&<details className="connection-disconnect"><summary>연결 해제</summary><fieldset disabled={busy}><label>해제할 연결<select value={disconnect} onChange={e=>{setDisconnect(e.target.value);clear();}}><option value="">선택해 주세요</option>{accounts.map(v=><option key={v.scopeId} value={v.scopeId}>{v.name}</option>)}</select></label><button type="button" disabled={!disconnect} onClick={()=>{clear();void request({action:'review',mode:'disconnect',connectionId:disconnect},showReview);}}>연결 해제 내용 검토</button></fieldset></details>}
  {review&&<div className="connection-review"><h3>{review.mode==='connect'?'조회 전용 연결':'프로그램 연결 해제'}</h3><dl><dt>광고주</dt><dd>{review.mode==='connect'?items.find(v=>v.adAccountId===review.adAccountId)?.name:accounts.find(v=>v.scopeId===review.connectionId)?.name}</dd><dt>고객 ID</dt><dd>{review.customerId}</dd><dt>광고계정 번호</dt><dd>{review.adAccountId}</dd></dl><button type="button" disabled={busy} onClick={apply}>{review.mode==='connect'?'조회 전용 연결 적용':'프로그램 연결 해제 적용'}</button></div>}
  {message&&<p role="status">{message}</p>}
 </section>;
}