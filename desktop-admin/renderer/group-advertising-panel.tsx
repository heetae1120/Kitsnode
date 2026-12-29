import {useEffect,useRef,useState} from 'react';

export type GroupAdvertisingApi={request:(input:Record<string,unknown>)=>Promise<unknown>};
type Scope={connectionId:string;campaignId:string;groupId:string;productId:string};
type Identity={actorId:string;sessionId:string};
type Snapshot={context:string;groupEnabled:boolean;groupStatus:string|null;campaignEnabled:boolean;campaignStatus:string|null;adEnabled:boolean;adStatus:string|null;servingEligible:boolean|null;automationRunning:boolean;inFlight:boolean;writeEnabled:boolean;fetchedAtMs:number};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const statusLabel=(value:string|null)=>value==='ELIGIBLE'?'집행 가능':value==='PAUSED'?'집행 중지':value==='DELETED'?'삭제됨':value==='PENDING'?'집행 대기':value==='UNDER_REVIEW'?'검토 중':'상태 확인 필요';
function snapshotOf(value:unknown,identity:Identity,scope:Scope,context:string):Snapshot|null{
 if(!object(value)||value.status!=='ready'||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId||Object.entries(scope).some(([k,v])=>value[k]!==v)||!['groupEnabled','campaignEnabled','adEnabled','automationRunning','inFlight','writeEnabled'].every(k=>typeof value[k]==='boolean')||!['groupStatus','campaignStatus','adStatus'].every(k=>value[k]===null||typeof value[k]==='string')||![true,false,null].includes(value.servingEligible as boolean|null)||!Number.isSafeInteger(value.fetchedAtMs))return null;
 return {context,groupEnabled:value.groupEnabled as boolean,groupStatus:value.groupStatus as string|null,campaignEnabled:value.campaignEnabled as boolean,campaignStatus:value.campaignStatus as string|null,adEnabled:value.adEnabled as boolean,adStatus:value.adStatus as string|null,servingEligible:value.servingEligible as boolean|null,automationRunning:value.automationRunning as boolean,inFlight:value.inFlight as boolean,writeEnabled:value.writeEnabled as boolean,fetchedAtMs:Number(value.fetchedAtMs)};
}

/** The group-ad switch controls the actual Naver group independently of the
 * automated bidding switch. It never activates a parent campaign or an ad. */
export function GroupAdvertisingPanel({api,identity,connectionId,campaignId,groupId,productId,groupName,allowControl=true,compact=false,boardSummary=false,creativeOnly=false,onReady,onChanged}:{creativeOnly?:boolean;boardSummary?:boolean;allowControl?:boolean;compact?:boolean;onReady?:(ready:boolean)=>void;onChanged?:()=>void;api?:GroupAdvertisingApi;identity:Identity;groupName?:string}&Scope){
 const context=[identity.actorId,identity.sessionId,connectionId,campaignId,groupId,productId].join(':'),scope={connectionId,campaignId,groupId,productId};
 const [stored,setStored]=useState<Snapshot|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[creativeReview,setCreativeReview]=useState<{context:string;desired:boolean}|null>(null);
 const proofAvailable=useRef(false);
 const version=useRef(0),pending=useRef<number|null>(null),live=useRef(true),currentContext=useRef(context);currentContext.current=context;
 const snapshot=stored?.context===context?stored:null;
 useEffect(()=>{onReady?.(!busy&&!!snapshot&&snapshot.adEnabled&&!snapshot.automationRunning&&!snapshot.inFlight&&snapshot.writeEnabled);},[busy,snapshot?.adEnabled,snapshot?.automationRunning,snapshot?.inFlight,snapshot?.writeEnabled,snapshot?.context,onReady]);
 const current=(ticket:number)=>live.current&&version.current===ticket&&currentContext.current===context;
 async function read(){
  if(!api||pending.current!==null)return;const ticket=++version.current;pending.current=ticket;proofAvailable.current=false;setBusy(true);setMessage('');
  try{
   const value=await api.request({action:'read',...scope});if(!current(ticket))return;const next=snapshotOf(value,identity,scope,context);if(!next)throw Error('unavailable');proofAvailable.current=true;setStored(next);
  }catch{if(current(ticket)){setStored(null);setMessage('그룹 광고 상태를 확인하지 못했습니다. 다시 확인해 주세요.');}}
  finally{if(pending.current===ticket)pending.current=null;if(current(ticket))setBusy(false);}
 }
 useEffect(()=>{live.current=true;version.current++;pending.current=null;proofAvailable.current=false;setStored(null);setBusy(false);setMessage('');void read();return()=>{live.current=false;version.current++;pending.current=null;proofAvailable.current=false;};},[api,identity.actorId,identity.sessionId,connectionId,campaignId,groupId,productId]);
 async function apply(target:'group'|'ad',desired:boolean){
  if(!api||!snapshot?.writeEnabled||snapshot.automationRunning||snapshot.inFlight||pending.current!==null)return;
  const label=target==='ad'?'상품 소재':'그룹 광고',field=target==='ad'?'adEnabled':'groupEnabled',ticket=++version.current;pending.current=ticket;setBusy(true);setMessage(`${label} ${desired?'ON':'OFF'} 처리 중…`);
  try{
   let before=snapshot;const age=Date.now()-before.fetchedAtMs;
   if(creativeOnly||!proofAvailable.current||age<0||age>30000){proofAvailable.current=false;const value=await api.request({action:'read',...scope});if(!current(ticket))return;const next=snapshotOf(value,identity,scope,context);if(!next)throw Error('unavailable');before=next;setStored(next);proofAvailable.current=true;}
   if(!before.writeEnabled||before.automationRunning||before.inFlight){setMessage('자동입찰 실행 상태 또는 광고 변경 권한이 바뀌었습니다. 상태를 다시 확인해 주세요.');return;}
   if(creativeOnly&&desired&&(before.campaignEnabled||before.groupEnabled)){setMessage('소재를 준비하려면 캠페인과 그룹이 모두 OFF인지 확인하세요.');return;}
   if(before[field]===desired){setMessage(`이미 ${label}가 ${desired?'ON':'OFF'} 상태입니다.`);return;}
   // Consume the existing main-process proof once; a second click refreshes it.
   proofAvailable.current=false;
   const result=await api.request({action:'update',...scope,operationId:crypto.randomUUID(),enabled:desired,...(target==='ad'?{target:'ad'}:{})});if(!current(ticket))return;
   const next=snapshotOf(result,identity,scope,context);setStored(null);
   if(next&&object(result)&&result.applied===true&&next[target==='ad'?'adEnabled':'groupEnabled']===desired){setStored(next);setMessage(`${label} ${desired?'ON':'OFF'} 반영을 확인했습니다.`);onChanged?.();}
   else setMessage(object(result)&&result.reason==='automation_stop_required'?'자동입찰을 먼저 중지하고 진행 중인 변경이 끝난 뒤 다시 확인해 주세요.':'광고 변경 결과를 확인하지 못했습니다. 자동 재전송하지 않습니다. 상태를 새로고침해 주세요.');
  }catch{if(current(ticket)){proofAvailable.current=false;setStored(null);setMessage('광고 변경 결과를 확인하지 못했습니다. 자동 재전송하지 않습니다. 상태를 새로고침해 주세요.');}}
  finally{if(pending.current===ticket)pending.current=null;if(current(ticket))setBusy(false);}
 }
 if(boardSummary)return <div className="board-switches" aria-label="네이버애즈 광고 상태"><dl>{[
  ['캠페인',snapshot?.campaignEnabled],['그룹',snapshot?.groupEnabled],['소재',snapshot?.adEnabled],['자동입찰',snapshot?.automationRunning]
 ].map(([label,value])=><div key={String(label)}><dt>{label}</dt><dd>{value===undefined?'확인 필요':label==='자동입찰'?value?'진행':'중지':value?'ON':'OFF'}</dd></div>)}</dl>
 {creativeOnly&&<><label className="bid-creative-control"><input type="checkbox" checked={snapshot?.adEnabled===true} disabled={!snapshot?.writeEnabled||busy||snapshot.automationRunning||snapshot.inFlight||(!snapshot.adEnabled&&(snapshot.campaignEnabled||snapshot.groupEnabled))} onChange={event=>setCreativeReview({context,desired:event.target.checked})}/><span>선택 소재 ON</span></label>
 {creativeReview?.context===context&&<div className="bid-creative-review" role="group" aria-label="소재 상태 변경 확인"><p>선택한 상품 소재를 {creativeReview.desired?'ON':'OFF'}으로 변경할까요?</p><button type="button" disabled={busy} onClick={()=>{const {desired}=creativeReview;setCreativeReview(null);void apply('ad',desired);}}>소재 {creativeReview.desired?'ON':'OFF'} 확정</button><button type="button" onClick={()=>setCreativeReview(null)}>취소</button></div>}
 <section className="bid-preparation-note"><strong>소재를 준비할 때</strong><p>캠페인과 그룹이 OFF인지 확인하고 선택 소재를 준비하세요.</p></section></>}
 {api&&(!snapshot||message)&&<p role="status">{busy?'광고 스위치 확인 중…':message||'광고 스위치 확인 대기'} {!busy&&<button type="button" onClick={()=>void read()}>다시 조회</button>}</p>}</div>;
 if(!api)return null;
 const serving=snapshot?.servingEligible===true?'ON AIR':snapshot?.servingEligible===false?'OFF AIR':'확인 필요';
 const blocked=snapshot&&(snapshot.automationRunning||snapshot.inFlight);
 return <section className="group-advertising-panel" aria-label="그룹 광고 ON/OFF">
  <div className="profile-heading"><h3>{groupName?`${groupName} · `:''}그룹 광고</h3><button type="button" disabled={busy} onClick={()=>void read()}>광고 상태 새로고침</button></div>
  {!compact&&<p className="scope-note">광고 스위치와 집행 가능 여부입니다. ON AIR도 실제 검색결과 노출이나 첫 노출 시각을 확인한 결과는 아닙니다.</p>}<p><strong className={`advertising-air-state ${snapshot?.servingEligible===true?'is-on':snapshot?.servingEligible===false?'is-off':'is-unknown'}`}>● {serving}</strong>{snapshot&&` · 그룹 스위치 ${snapshot.groupEnabled?'ON':'OFF'}`}</p>
  {snapshot&&<>
   <p className="scope-note">캠페인 {snapshot.campaignEnabled?'ON':'OFF'} · {statusLabel(snapshot.campaignStatus)} / 소재 {snapshot.adEnabled?'ON':'OFF'} · {statusLabel(snapshot.adStatus)}</p>
   {!compact&&<p className="scope-note">마지막 확인 {new Date(snapshot.fetchedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}</p>}
   {allowControl&&blocked&&<p>자동입찰 {snapshot.automationRunning?'실행 중':'중지'}{snapshot.inFlight?' · 변경 처리 중':''}입니다. 광고 상태를 바꾸려면 자동입찰 중지 후 처리가 끝날 때까지 기다려 주세요.</p>}
   {allowControl&&!snapshot.writeEnabled&&<p>광고 상태 조회 모드입니다.</p>}
   {allowControl&&<div className="advertising-switch-actions" role="group" aria-label="그룹·상품 소재 개별 스위치">{!compact&&<p className="scope-note">한 번 누르면 바로 전환합니다. 캠페인·그룹·소재가 모두 ON이면 광고비가 발생할 수 있습니다.</p>}<button type="button" aria-pressed={snapshot.groupEnabled} aria-label={snapshot.groupEnabled?'그룹 광고 OFF로 변경':'그룹 광고 ON으로 변경'} disabled={busy||!snapshot.writeEnabled||!!blocked} onClick={()=>void apply('group',!snapshot.groupEnabled)}>그룹 {snapshot.groupEnabled?'ON':'OFF'}</button><button type="button" aria-pressed={snapshot.adEnabled} aria-label={snapshot.adEnabled?'상품 소재 OFF로 변경':'상품 소재 ON으로 변경'} disabled={busy||!snapshot.writeEnabled||!!blocked} onClick={()=>void apply('ad',!snapshot.adEnabled)}>소재 {snapshot.adEnabled?'ON':'OFF'}</button></div>}
   {!snapshot.adEnabled&&<p role="status">상품 소재가 OFF입니다. 소재를 ON으로 변경한 뒤 자동입찰 시작·예약을 등록해 주세요.</p>}
   {!compact&&snapshot.groupEnabled&&snapshot.servingEligible!==true&&<p>그룹 스위치가 켜져 있어도 캠페인·소재·예산 등의 조건으로 광고가 노출되지 않을 수 있습니다.</p>}
  </>}
  <p role="status" aria-live="polite">{busy?'광고 상태 확인·처리 중…':message}</p>
 </section>;
}
