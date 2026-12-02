import {useEffect,useRef,useState} from 'react';
type Identity={actorId:string;sessionId:string};
type Candidate={adAccountId:string;customerId:string;name:string;role:string};
type Review={version:1;mode:'connect'|'disconnect';connectionId:string;customerId:string;adAccountId:string;evidence:{reference:string;scope:string;termsVersion:string;expiresAt:string};readAllowed:boolean;configureAllowed:boolean;writeAllowed:boolean;reviewedAtMs:number;expiresAtMs:number;[key:string]:unknown};
type Api={request:(input:unknown)=>Promise<unknown>};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const matches=(v:unknown,id:Identity):v is Record<string,unknown>=>object(v)&&v.status==='ready'&&v.ok===true&&v.actorId===id.actorId&&v.sessionId===id.sessionId;
const localTime=(ms:number)=>new Date(ms+32400000).toISOString().slice(0,16);
function expiry(value:string){const ms=Date.parse(`${value}:00+09:00`);return Number.isFinite(ms)&&localTime(ms)===value&&ms>Date.now()?new Date(ms).toISOString():null;}
/** The server owns account identity, authorization and immutable review details. */
export function ManagedConnections({identity,session,api,accounts,onChanged}:{identity:Identity;session:{status:()=>Promise<unknown>};api:Api;accounts:{scopeId:string;name:string}[];onChanged:()=>void}){
 const [items,setItems]=useState<Candidate[]>([]),[selected,setSelected]=useState(''),[reference,setReference]=useState(''),[until,setUntil]=useState(''),[disconnect,setDisconnect]=useState('');
 const [review,setReview]=useState<Review|null>(null),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const live=useRef(true),sequence=useRef(0),pending=useRef(false);
 useEffect(()=>{live.current=true;return()=>{live.current=false;sequence.current++;};},[]);
 useEffect(()=>{if(!review)return;const timer=setTimeout(()=>{sequence.current++;pending.current=false;setBusy(false);setReview(null);setConfirmed(false);setMessage('검토가 만료되었습니다. 다시 검토해 주세요.');},Math.max(0,review.expiresAtMs-Date.now()));return()=>clearTimeout(timer);},[review]);
 const clear=()=>{setReview(null);setConfirmed(false);};
 async function request(input:unknown,accept:(value:Record<string,unknown>)=>void){
  if(pending.current)return;pending.current=true;setBusy(true);const ticket=++sequence.current;setMessage('확인하고 있습니다.');
  const valid=()=>live.current&&ticket===sequence.current;
  const same=(s:unknown)=>object(s)&&['authenticated','refreshing'].includes(String(s.status))&&s.actorId===identity.actorId&&s.sessionId===identity.sessionId;
  try{if(!same(await session.status()))throw Error();if(!valid())return;const value=await api.request(input);if(!valid())return;if(!same(await session.status())||!matches(value,identity))throw Error();if(valid())accept(value);}
  catch{if(valid()){clear();setMessage('결과를 확인하지 못했습니다. 광고계정을 다시 불러오고 새로 검토해 주세요. 적용 요청은 자동으로 재시도하지 않습니다.');}}
  finally{if(valid()){pending.current=false;setBusy(false);}}
 }
 function discover(){clear();setItems([]);setSelected('');void request({action:'discover'},value=>{
  if(!Array.isArray(value.items)||value.items.length>100||!value.items.every(v=>object(v)&&typeof v.adAccountId==='string'&&typeof v.customerId==='string'&&typeof v.name==='string'&&typeof v.role==='string'))throw Error();
  setItems(value.items as Candidate[]);setMessage(value.items.length?'연결할 광고주를 선택해 주세요.':'현재 네이버 운영 계정에서 조회 가능한 광고주가 없습니다.');
 });}
 function prepareConnect(){const item=items.find(v=>v.adAccountId===selected),expiresAt=expiry(until);if(!item||!reference.trim()||!expiresAt){setMessage('광고주, 운영 동의 근거와 미래의 만료 일시를 입력해 주세요.');return;}clear();void request({action:'review',mode:'connect',adAccountId:item.adAccountId,customerId:item.customerId,evidence:{reference:reference.trim(),termsVersion:'managed-read-v1',scope:'READ_ONLY',expiresAt}},showReview);}
 function showReview(value:Record<string,unknown>){const r=value.review;if(!object(r)||r.version!==1||!['connect','disconnect'].includes(String(r.mode))||typeof r.connectionId!=='string'||typeof r.customerId!=='string'||typeof r.adAccountId!=='string'||!object(r.evidence)||typeof r.evidence.reference!=='string'||typeof r.evidence.expiresAt!=='string'||![r.readAllowed,r.configureAllowed,r.writeAllowed].every(v=>typeof v==='boolean')||(r.mode==='connect'&&(r.readAllowed!==true||r.configureAllowed!==false||r.writeAllowed!==false))||typeof r.expiresAtMs!=='number'||r.expiresAtMs<=Date.now())throw Error();setReview(r as Review);setConfirmed(false);setMessage('검토 내용을 확인하고 아래 적용 버튼을 눌러 주세요.');}
 function apply(){if(!review||!confirmed||review.expiresAtMs<=Date.now())return;const snapshot=structuredClone(review);clear();void request({action:'apply',operationId:crypto.randomUUID(),review:snapshot},value=>{if(value.connectionId!==snapshot.connectionId||value.mode!==snapshot.mode||!Number.isSafeInteger(value.revision))throw Error();setMessage(snapshot.mode==='connect'?'광고주를 조회 전용으로 연결했습니다.':'프로그램의 광고주 연결을 해제했습니다.');setItems([]);setSelected('');setDisconnect('');onChanged();});}
 return <section aria-label="광고주 연결"><h3>광고주 연결</h3><p>kitsnode 네이버 운영 계정에 위임된 광고주를 선택합니다. 프로그램 관리자는 현재 로그인한 지정 관리자입니다.</p><p>처음 연결은 조회 전용입니다. 설정 변경과 실제 입찰 변경 권한은 활성화하지 않습니다.</p>
  <button type="button" disabled={busy} onClick={discover}>네이버 광고주 목록 조회</button>
  {items.length>0&&<fieldset disabled={busy}><legend>광고주 조회 전용 연결</legend><label>연결할 광고주<select value={selected} onChange={e=>{setSelected(e.target.value);clear();}}><option value="">선택해 주세요</option>{items.map(v=><option key={v.adAccountId} value={v.adAccountId}>{v.name} · 고객 ID {v.customerId} · 광고계정 번호 {v.adAccountId} · {v.role}</option>)}</select></label><p>네이버 위임 권한과 별도로 광고주의 프로그램 조회 운영 동의 근거가 필요합니다.</p><label>운영 동의 근거<input maxLength={500} value={reference} onChange={e=>{setReference(e.target.value);clear();}} placeholder="동의 문서 또는 확인 기록의 참조"/></label><label>운영 동의 만료 일시 (한국 시간)<input type="datetime-local" value={until} onChange={e=>{setUntil(e.target.value);clear();}}/></label><button type="button" onClick={prepareConnect}>연결 내용 검토</button></fieldset>}
  {accounts.length>0&&<fieldset disabled={busy}><legend>프로그램 연결 해제</legend><label>해제할 연결<select value={disconnect} onChange={e=>{setDisconnect(e.target.value);clear();}}><option value="">선택해 주세요</option>{accounts.map(v=><option key={v.scopeId} value={v.scopeId}>{v.name}</option>)}</select></label><p>연결 해제는 이 프로그램의 접근 연결을 해제합니다. 네이버 광고를 삭제하지 않습니다.</p><button type="button" disabled={!disconnect} onClick={()=>{clear();void request({action:'review',mode:'disconnect',connectionId:disconnect},showReview);}}>연결 해제 내용 검토</button></fieldset>}
  {review&&<fieldset disabled={busy}><legend>{review.mode==='connect'?'조회 전용 연결 검토':'프로그램 연결 해제 검토'}</legend><dl><dt>고객 ID</dt><dd>{review.customerId}</dd><dt>광고계정 번호</dt><dd>{review.adAccountId}</dd><dt>프로그램 관리자</dt><dd>현재 로그인한 지정 관리자</dd><dt>운영 동의 근거</dt><dd>{review.evidence.reference}</dd><dt>동의 만료</dt><dd>{localTime(Date.parse(review.evidence.expiresAt)).replace('T',' ')} (한국 시간)</dd><dt>권한</dt><dd>조회 {review.readAllowed?'허용':'불가'} · 설정 변경 {review.configureAllowed?'허용':'불가'} · 입찰 변경 {review.writeAllowed?'허용':'불가'}</dd></dl><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>대상 광고주와 운영 동의 범위를 확인했습니다.</label><button type="button" disabled={!confirmed} onClick={apply}>{review.mode==='connect'?'조회 전용 연결 적용':'프로그램 연결 해제 적용'}</button></fieldset>}
  <p role="status">{message}</p>
 </section>;
}
