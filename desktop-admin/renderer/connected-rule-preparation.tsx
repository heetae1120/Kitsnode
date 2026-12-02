import {useLayoutEffect,useRef,useState} from 'react';

type Identity={actorId:string;sessionId:string};
type Target={connectionId:string;productId:string};
type Save=Target&{operationId:string;preparationId:string;settingsFingerprint:string;singleWriterAgreement:true};
type Approve=Target&{operationId:string;preparationId:string;ruleId:string;ruleVersion:number;controlVersion:number;settingsFingerprint:string;evidenceRef:string;termsVersion:string;expiresAtMs:number;confirmed:true};
export type RulePreparationApi={prepare:(input:Target)=>Promise<unknown>;save:(input:Save)=>Promise<unknown>;approve:(input:Approve)=>Promise<unknown>};
type Window={day:number;startMinute:number;endMinute:number;pcRank:number;mobileRank:number;maxBid:number};
type Settings={minBid:number;maxBid:number;maxChange:number;dailyBudgetWon:number;windows:Window[];singleWriterAgreement:true};
type State={preparationId:string;stage:'prepared'|'saved'|'approved';draftGeneration:string;draftRevision:number;expiresAtMs:number;observedAtMs:number;currentBid:number;ruleId:string;ruleVersion:number;controlVersion:number;settingsFingerprint:string;settings:Settings;approvalExpiresAtMaxMs:number;approvalExpiresAtMs:number|null;running:false};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x:unknown,keys:string[]):x is Record<string,unknown>=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const integer=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const stamp=(x:unknown):x is number=>integer(x)&&x<=8640000000000000-32400000;
const bid=(x:unknown):x is number=>integer(x)&&x>=50&&x<=100000&&x%10===0;
const fields=['preparationId','stage','draftGeneration','draftRevision','expiresAtMs','observedAtMs','currentBid','ruleId','ruleVersion','controlVersion','settingsFingerprint','settings','approvalExpiresAtMaxMs','approvalExpiresAtMs','running'];
function parse(value:unknown,identity:Identity,target:Target,time:number):State|null{
 if(!object(value)||value.status!=='ready'||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId||value.connectionId!==target.connectionId||value.productId!==target.productId||!exact(value.state,fields))return null;
 const x=value.state;if(!uuid(x.preparationId)||!['prepared','saved','approved'].includes(String(x.stage))||!uuid(x.draftGeneration)||!integer(x.draftRevision)||x.draftRevision<1||!stamp(x.expiresAtMs)||x.expiresAtMs<=time||x.expiresAtMs-time>120000||!stamp(x.observedAtMs)||x.observedAtMs>time||time-x.observedAtMs>120000||!bid(x.currentBid)||!uuid(x.ruleId)||typeof x.settingsFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(x.settingsFingerprint)||x.running!==false||!stamp(x.approvalExpiresAtMaxMs)||x.approvalExpiresAtMaxMs<x.expiresAtMs||x.expiresAtMs-x.observedAtMs>120000)return null;
 if(x.stage==='prepared'?!(x.ruleVersion===-1&&x.controlVersion===-1||integer(x.ruleVersion)&&integer(x.controlVersion)):!integer(x.ruleVersion)||!integer(x.controlVersion))return null;
 if(x.stage==='approved'?!stamp(x.approvalExpiresAtMs)||x.approvalExpiresAtMs<=time||x.approvalExpiresAtMs>x.approvalExpiresAtMaxMs:x.approvalExpiresAtMs!==null)return null;
 const s=x.settings;if(!exact(s,['minBid','maxBid','maxChange','dailyBudgetWon','windows','singleWriterAgreement'])||!bid(s.minBid)||!bid(s.maxBid)||s.minBid>s.maxBid||!integer(s.maxChange)||s.maxChange<10||s.maxChange>100000||s.maxChange%10!==0||!integer(s.dailyBudgetWon)||s.dailyBudgetWon>1000000000||s.singleWriterAgreement!==true||!Array.isArray(s.windows)||s.windows.length<1||s.windows.length>42)return null;
 const keys=['day','startMinute','endMinute','pcRank','mobileRank','maxBid'];if(!s.windows.every(w=>exact(w,keys)&&keys.every(k=>integer(w[k]))&&Number(w.day)<=6&&Number(w.startMinute)<Number(w.endMinute)&&Number(w.endMinute)<=1440&&Number(w.pcRank)>=1&&Number(w.pcRank)<=3&&Number(w.mobileRank)>=1&&Number(w.mobileRank)<=4&&bid(w.maxBid)&&w.maxBid>=Number(s.minBid)&&w.maxBid<=Number(s.maxBid)))return null;
 return structuredClone(x) as State;
}
const money=(x:number)=>`${x.toLocaleString('ko-KR')}원`;
const moment=(x:number)=>new Date(x).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
const time=(minute:number)=>`${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`;
const localInput=(ms:number)=>new Date(ms+32400000).toISOString().slice(0,16);
const expiry=(text:string)=>{const ms=Date.parse(text+':00+09:00');return Number.isSafeInteger(ms)&&localInput(ms)===text?ms:null;};
/** A fresh server preparation binds a saved draft and observed individual bid.
 * Saving creates a stopped rule; independent approval never starts bidding. */
export function ConnectedRulePreparation({identity,connectionId,productId,productName,session,preparation,onRuleChanged,now=Date.now}:{identity:Identity;connectionId:string;productId:string;productName:string;session:{status:()=>Promise<unknown>};preparation?:RulePreparationApi;onRuleChanged?:()=>void;now?:()=>number}){
 const [snapshot,setSnapshot]=useState<{key:string;state:State}|null>(null),[busy,setBusy]=useState(false),[agreement,setAgreement]=useState(false),[approval,setApproval]=useState(false),[evidence,setEvidence]=useState(''),[terms,setTerms]=useState(''),[until,setUntil]=useState(''),[message,setMessage]=useState('저장한 설정 초안과 현재 개별 입찰가를 확인한 뒤 실행 규칙을 준비할 수 있습니다.');
 const key=`${identity.actorId}:${identity.sessionId}:${connectionId}:${productId}`,current=useRef(''),sequence=useRef(0),pending=useRef(false),mounted=useRef(false);
 const visible=snapshot?.key===key&&snapshot.state.expiresAtMs>now()?snapshot.state:null;
 useLayoutEffect(()=>{mounted.current=true;current.current=key;sequence.current++;pending.current=false;setSnapshot(null);setBusy(false);setAgreement(false);setApproval(false);setEvidence('');setTerms('');setUntil('');setMessage('저장한 설정 초안과 현재 개별 입찰가를 확인한 뒤 실행 규칙을 준비할 수 있습니다.');return()=>{mounted.current=false;current.current='';sequence.current++;pending.current=false;};},[key,session,preparation,now]);
 useLayoutEffect(()=>{if(!visible)return;const timer=setTimeout(()=>{if(current.current===key){sequence.current++;pending.current=false;setBusy(false);setSnapshot(null);setAgreement(false);setApproval(false);setMessage('검토 시간이 만료됐습니다. 저장한 초안과 현재 입찰가를 다시 확인해 주세요.');}},Math.max(1,visible.expiresAtMs-now()));return()=>clearTimeout(timer);},[snapshot,key,now]);
 const validText=(text:string,max:number)=>text.trim().length>0&&text.length<=max&&!/[\u0000-\u001f\u007f]/.test(text);
 const approvalExpiry=expiry(until),canApprove=visible?.stage==='saved'&&approval&&validText(evidence,500)&&validText(terms,100)&&approvalExpiry!==null&&approvalExpiry>now()&&approvalExpiry<=visible.approvalExpiresAtMaxMs;
 async function run(action:'prepare'|'save'|'approve'){
  if(!preparation||pending.current||current.current!==key)return;
  const reviewed=visible;if(action==='save'&&(!reviewed||reviewed.stage!=='prepared'||!agreement)||action==='approve'&&(!reviewed||!canApprove))return;
  const ticket=++sequence.current;pending.current=true;setBusy(true);setAgreement(false);setApproval(false);setMessage(action==='prepare'?'저장된 설정과 현재 개별 입찰가를 확인하고 있습니다.':action==='save'?'중지 상태의 실행 규칙을 저장하고 있습니다.':'표시된 실행 규칙의 승인을 확인하고 있습니다.');
  const matches=()=>mounted.current&&current.current===key&&ticket===sequence.current;
  const allowed=async()=>{const value=await session.status();return object(value)&&value.status==='authenticated'&&value.actorId===identity.actorId&&value.sessionId===identity.sessionId;};
  try{
   if(!await allowed()||!matches())throw Error('unavailable');
   const target={connectionId,productId};let result:unknown;
   if(action==='prepare'){setSnapshot(null);setEvidence('');setTerms('');setUntil('');result=await preparation.prepare(target);}
   else if(action==='save')result=await preparation.save({...target,operationId:crypto.randomUUID(),preparationId:reviewed!.preparationId,settingsFingerprint:reviewed!.settingsFingerprint,singleWriterAgreement:true});
   else result=await preparation.approve({...target,operationId:crypto.randomUUID(),preparationId:reviewed!.preparationId,ruleId:reviewed!.ruleId,ruleVersion:reviewed!.ruleVersion,controlVersion:reviewed!.controlVersion,settingsFingerprint:reviewed!.settingsFingerprint,evidenceRef:evidence.trim(),termsVersion:terms.trim(),expiresAtMs:approvalExpiry!,confirmed:true});
   if(!matches())return;if(!await allowed()||!matches())throw Error('unavailable');
   const state=parse(result,identity,target,now());if(!state||state.stage!==({prepare:'prepared',save:'saved',approve:'approved'} as const)[action]||action!=='prepare'&&(state.preparationId!==reviewed!.preparationId||state.settingsFingerprint!==reviewed!.settingsFingerprint||state.draftGeneration!==reviewed!.draftGeneration||state.draftRevision!==reviewed!.draftRevision||state.currentBid!==reviewed!.currentBid))throw Error('unavailable');
   setSnapshot({key,state});if(action==='prepare')setUntil(localInput(Math.min(state.approvalExpiresAtMaxMs,now()+86400000)));else onRuleChanged?.();
   setMessage(action==='prepare'?'저장한 초안과 현재 개별 입찰가를 확인했습니다.':action==='save'?'중지 상태로 실행 규칙을 저장했습니다. 별도 승인을 검토해 주세요.':'실행 규칙의 승인을 기록했습니다. 자동입찰은 중지 상태입니다.');
  }catch{if(matches()){setSnapshot(null);setMessage(action==='prepare'?'실행 준비를 확인하지 못했습니다. 저장된 초안의 일일 예산과 개별 입찰·권한을 확인한 뒤 다시 준비해 주세요.':'요청 결과를 확인하지 못했습니다. 자동으로 다시 요청하지 않습니다. 상태를 확인하고 실행 준비부터 다시 진행해 주세요.');}}
  finally{if(matches()){pending.current=false;setBusy(false);}}
 }
 return <section className="connected-performance-report connected-rule-preparation" aria-label="실행 규칙 준비와 승인"><h3>실행 규칙 준비·승인</h3><p>{productName} · 준비와 승인 후에도 자동입찰은 중지 상태입니다.</p><p role="status" aria-live="polite">{message}</p>
  {preparation?<button type="button" disabled={busy} onClick={()=>void run('prepare')}>저장한 초안으로 실행 준비</button>:<p>실행 규칙 준비 연결을 사용할 수 없습니다.</p>}
  {visible&&<><dl className="performance-report-summary"><div><dt>저장된 초안 버전</dt><dd>{visible.draftRevision}</dd></div><div><dt>확인한 현재 개별 입찰가</dt><dd>{money(visible.currentBid)}</dd></div><div><dt>입찰가 확인 시각</dt><dd>{moment(visible.observedAtMs)}</dd></div><div><dt>일일 예산</dt><dd>{money(visible.settings.dailyBudgetWon)}</dd></div></dl>
   <p>최소 입찰가 {money(visible.settings.minBid)} · 최대 입찰가 {money(visible.settings.maxBid)} · 1회 최대 변경폭 {money(visible.settings.maxChange)}</p><ul>{visible.settings.windows.map((w,i)=><li key={`${w.day}:${w.startMinute}:${i}`}>{'월화수목금토일'[w.day]}요일 {time(w.startMinute)}–{time(w.endMinute)} · PC {w.pcRank}위 / 모바일 {w.mobileRank}위 · 상한 {money(w.maxBid)}</li>)}</ul><p>현재 검토 유효 시간: {moment(visible.expiresAtMs)}까지</p>
   {visible.stage==='prepared'&&<><label className="rule-preparation-check"><input type="checkbox" checked={agreement} disabled={busy} onChange={e=>setAgreement(e.target.checked)}/>광고주와 합의한 범위의 설정을 확인했으며, 이 상품의 개별 입찰을 다른 자동화와 동시에 변경하지 않는 운영에 합의했습니다.</label><button type="button" disabled={busy||!agreement} onClick={()=>void run('save')}>중지 상태로 실행 규칙 저장</button></>}
   {visible.stage==='saved'&&<><h4>저장된 실행 규칙 별도 승인</h4><p>실행 규칙 버전 {visible.ruleVersion} · 위 설정과 현재 입찰가를 다시 확인해 주세요.</p><label>광고주 합의 근거 식별자<input value={evidence} maxLength={500} disabled={busy} onChange={e=>{setEvidence(e.target.value);setApproval(false);}}/></label><label>합의 문안 버전<input value={terms} maxLength={100} disabled={busy} onChange={e=>{setTerms(e.target.value);setApproval(false);}}/></label><label>승인 만료 일시 · 한국 시간<input type="datetime-local" value={until} max={localInput(visible.approvalExpiresAtMaxMs)} disabled={busy} onChange={e=>{setUntil(e.target.value);setApproval(false);}}/></label><p>위임에 따른 승인 가능 기한: {moment(visible.approvalExpiresAtMaxMs)}</p><label className="rule-preparation-check"><input type="checkbox" checked={approval} disabled={busy} onChange={e=>setApproval(e.target.checked)}/>표시된 실행 규칙과 합의 근거·기한을 확인했으며 해당 설정의 운영을 승인합니다.</label><button type="button" disabled={busy||!canApprove} onClick={()=>void run('approve')}>검토한 실행 규칙 승인</button></>}
   {visible.stage==='approved'&&<p>승인 기록을 확인했습니다. 승인 만료: {moment(visible.approvalExpiresAtMs!)}. 시작 조건을 별도로 확인한 뒤 시작해야 합니다.</p>}
  </>}
  <p>실행 중인 자동입찰은 먼저 중지해 주세요. 결과 확인이 필요한 입찰 요청이 남아 있으면 준비할 수 없습니다.</p>
  <p>일일 예산이 비어 있으면 초안에 금액을 입력해 먼저 저장해 주세요. 그룹 입찰을 개별 입찰로 자동 전환하지 않습니다. 합의 근거에는 비밀번호나 API 키를 입력하지 마세요.</p>
 </section>;
}
