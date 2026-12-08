import {useEffect,useRef,useState} from 'react';
type Identity={actorId:string;sessionId:string};
type Candidate={adAccountId:string;customerId:string;name:string;role:string};
type Account={scopeId:string;name:string;adAccountId?:string;customerId?:string};
type Review={version:1;mode:'connect'|'disconnect'|'authorize';connectionId:string;customerId:string;adAccountId:string;expiresAtMs:number;[key:string]:unknown};
type Api={request:(input:unknown)=>Promise<unknown>};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const matches=(v:unknown,id:Identity):v is Record<string,unknown>=>object(v)&&v.status==='ready'&&v.ok===true&&v.actorId===id.actorId&&v.sessionId===id.sessionId;
/** The server supplies the standing association policy. No editable authority
 * evidence or connection deadline crosses this form. Provider rights are live. */
export function ManagedConnections({identity,session,api,accounts,onChanged}:{identity:Identity;session:{status:()=>Promise<unknown>};api:Api;accounts:Account[];onChanged:(connectionId?:string,advertiser?:Candidate)=>void}){
 const [items,setItems]=useState<Candidate[]>([]),[selected,setSelected]=useState(''),[disconnect,setDisconnect]=useState('');
 const [review,setReview]=useState<Review|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const live=useRef(true),sequence=useRef(0),pending=useRef(false);
 useEffect(()=>{live.current=true;return()=>{live.current=false;sequence.current++;};},[]);
 useEffect(()=>{if(!review)return;const timer=setTimeout(()=>{sequence.current++;pending.current=false;setBusy(false);setReview(null);setMessage('연결 해제 확인이 만료됐습니다. 다시 확인해 주세요.');},Math.max(0,review.expiresAtMs-Date.now()));return()=>clearTimeout(timer);},[review]);
 const clear=()=>setReview(null);
 async function request(input:unknown,accept:(value:Record<string,unknown>,step:(input:unknown)=>Promise<Record<string,unknown>>)=>void|Promise<void>){
  if(pending.current)return;pending.current=true;setBusy(true);const ticket=++sequence.current;setMessage('확인하고 있습니다.');
  const valid=()=>live.current&&ticket===sequence.current;
  const authorized=async()=>{const s=await session.status();return object(s)&&['authenticated','refreshing'].includes(String(s.status))&&s.actorId===identity.actorId&&s.sessionId===identity.sessionId;};
  const step=async(payload:unknown)=>{if(!valid()||!await authorized()||!valid())throw Error();const value=await api.request(payload);if(!valid()||!await authorized()||!valid()||!matches(value,identity))throw Error();return value;};
  try{const value=await step(input);if(valid())await accept(value,step);}
  catch{if(valid()){clear();setMessage('연결 결과를 확인하지 못했습니다. 목록을 다시 조회해 확인해 주세요.');}}
  finally{if(valid()){pending.current=false;setBusy(false);}}
 }
 function discover(){clear();setItems([]);setSelected('');void request({action:'discover'},value=>{
  if(!Array.isArray(value.items)||value.items.length>100||!value.items.every(v=>object(v)&&typeof v.adAccountId==='string'&&typeof v.customerId==='string'&&typeof v.name==='string'&&['OWNER','MASTER','READ_ONLY'].includes(String(v.role))))throw Error();
  setItems(value.items as Candidate[]);setMessage(value.items.length?'':'연결 가능한 광고주가 없습니다.');
 });}
 function connectSelected(){
  const item=items.find(v=>v.adAccountId===selected);if(!item)return;clear();
  const existing=accounts.find(a=>a.adAccountId===item.adAccountId&&a.customerId===item.customerId);
  const canOperate=['OWNER','MASTER'].includes(item.role);
  if(existing){setMessage('선택한 광고주로 전환했습니다.');onChanged(existing.scopeId,item);return;}
  const input={action:'review',mode:'connect',adAccountId:item.adAccountId,customerId:item.customerId};
  void request(input,async(value,step)=>{
   const r=value.review;if(!object(r)||r.mode!==input.mode||r.adAccountId!==item.adAccountId||r.customerId!==item.customerId||typeof r.connectionId!=='string')throw Error();
   const connected=await step({action:'apply',operationId:crypto.randomUUID(),review:r});
   if(connected.mode!==r.mode||connected.connectionId!==r.connectionId)throw Error();
   if(!existing&&canOperate){
     const authorized=await step({action:'review',mode:'authorize',connectionId:r.connectionId,adAccountId:item.adAccountId,customerId:item.customerId});
     const a=authorized.review;if(!object(a)||a.mode!=='authorize'||a.connectionId!==r.connectionId||a.adAccountId!==item.adAccountId||a.customerId!==item.customerId)throw Error();
     const applied=await step({action:'apply',operationId:crypto.randomUUID(),review:a});if(applied.mode!=='authorize'||applied.connectionId!==r.connectionId)throw Error();
   }
   setMessage(canOperate?'광고주를 연결했습니다. 자동입찰 설정과 보고서를 사용할 수 있습니다. 입찰은 시작하지 않았습니다.':'조회 전용 계정으로 연결했습니다.');
   onChanged(r.connectionId,item);
  });
 }
 function reviewDisconnect(){clear();void request({action:'review',mode:'disconnect',connectionId:disconnect},value=>{const r=value.review;if(!object(r)||r.mode!=='disconnect'||r.connectionId!==disconnect||typeof r.expiresAtMs!=='number'||r.expiresAtMs<=Date.now())throw Error();setReview(r as Review);setMessage('연결 해제할 광고주를 확인해 주세요.');});}
 function applyDisconnect(){if(!review||review.expiresAtMs<=Date.now())return;const snapshot=review;clear();void request({action:'apply',operationId:crypto.randomUUID(),review:snapshot},value=>{if(value.connectionId!==snapshot.connectionId||value.mode!=='disconnect')throw Error();setDisconnect('');setMessage('프로그램의 광고주 연결을 해제했습니다.');onChanged();});}
 return <section className="managed-connection-card" aria-label="광고주 연결">
  <div className="connection-heading"><h2>광고주 연결</h2><button type="button" disabled={busy} onClick={discover}>네이버 광고주 목록 조회</button></div>
  {items.length>0&&<fieldset disabled={busy} aria-label="광고주 선택"><label>연결할 광고주<select value={selected} onChange={e=>{setSelected(e.target.value);clear();}}><option value="">선택해 주세요</option>{items.map(v=><option key={v.adAccountId} value={v.adAccountId}>{v.name} · 고객 ID {v.customerId}</option>)}</select></label><button type="button" disabled={!selected} onClick={connectSelected}>선택 광고주 연결</button></fieldset>}
  {accounts.length>0&&<details className="connection-disconnect"><summary>연결 해제</summary><fieldset disabled={busy}><label>해제할 연결<select value={disconnect} onChange={e=>{setDisconnect(e.target.value);clear();}}><option value="">선택해 주세요</option>{accounts.map(v=><option key={v.scopeId} value={v.scopeId}>{v.name}</option>)}</select></label><button type="button" disabled={!disconnect} onClick={reviewDisconnect}>연결 해제 내용 검토</button></fieldset></details>}
  {review&&<div className="connection-review"><h3>프로그램 연결 해제</h3><dl><dt>광고주</dt><dd>{accounts.find(v=>v.scopeId===review.connectionId)?.name}</dd><dt>고객 ID</dt><dd>{review.customerId}</dd><dt>광고계정 번호</dt><dd>{review.adAccountId}</dd></dl><button type="button" disabled={busy} onClick={applyDisconnect}>프로그램 연결 해제 적용</button></div>}
  {message&&<p role="status">{message}</p>}
 </section>;
}
