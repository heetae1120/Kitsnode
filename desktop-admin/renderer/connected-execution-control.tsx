import {automationRunningLabel,useAutomationLabelClock} from './automation-running-label';
import {type ProductSettings} from '../../src/components/agency/autobid-product-settings-panel';
import {useLayoutEffect,useRef,useState} from 'react';

type Identity={actorId:string;sessionId:string};
type Target={connectionId:string;productId:string};
type Review={ruleId:string;ruleVersion:number;controlVersion:number;settingsFingerprint:string;date:string;spendWon:number;observedAtMs:number};
export type ExecutionControlsApi={startSaved?:(input:Target&{operationId:string;expectedRevision:number;settings:ProductSettings})=>Promise<unknown>;status:(input:Target)=>Promise<unknown>;start:(input:Target&{operationId:string;review:Review})=>Promise<unknown>;stop:(input:Target&{operationId:string;ruleId:string})=>Promise<unknown>};
type TimeWindow={day:number;startMinute:number;endMinute:number;pcRank:number;mobileRank:number;maxBid:number};
type Settings={minBid:number;maxBid:number;maxChange:number;windows:TimeWindow[];singleWriterAgreement:boolean};
type State={ruleId:string|null;ruleVersion:number|null;controlVersion:number|null;running:boolean;stopReason:string|null;startAllowed:boolean;blockReason:string;settingsFingerprint:string|null;date:string;spendWon:number|null;observedAtMs:number|null;dailyBudgetWon:number|null;inFlight:boolean;settings:Settings|null};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const count=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const validWindows=(x:unknown):x is TimeWindow[]=>Array.isArray(x)&&x.length>=1&&x.length<=42&&x.every(w=>object(w)&&['day','startMinute','endMinute','pcRank','mobileRank','maxBid'].every(k=>count(w[k]))&&Number(w.day)<=6&&Number(w.startMinute)<Number(w.endMinute)&&Number(w.endMinute)<=1440&&Number(w.pcRank)>=1&&Number(w.pcRank)<=3&&Number(w.mobileRank)>=1&&Number(w.mobileRank)<=4);
const today=(time:number)=>new Date(time+32400000).toISOString().slice(0,10);
const money=(x:number|null)=>x===null?'확인 불가':`${x.toLocaleString('ko-KR')}원`;
const startErrors:Record<string,string>={individual_bid_setup_unavailable:'상품 입찰 방식을 확인하지 못했습니다. 상태를 다시 조회해 주세요.',product_observation_unavailable:'네이버 상품·광고그룹의 입찰 정보를 조회하지 못했습니다.',individual_bid_setup_unconfirmed:'개별 입찰 전환 결과를 확인하지 못했습니다. 자동으로 다시 전송하지 않습니다. 상태를 다시 조회해 주세요.',current_bid_outside_bounds:'현재 적용된 입찰가가 입력한 최소·최대 범위 밖입니다. 입찰 범위를 확인해 주세요.'};
const reasons:Record<string,string>={none:'시작 조건을 확인했습니다.',not_configured:'실행 설정 준비 필요: 설정 초안 저장만으로 실행 규칙이 만들어지지는 않습니다.',execution_disabled:'실제 자동입찰 실행이 비활성 상태입니다.',permission_required:'광고계정의 입찰 변경 권한 확인이 필요합니다.',target_unverified:'최신 상품 조회와 권한 확인이 필요합니다.',approval_required:'승인된 실행 설정이 필요합니다.',agreement_required:'동일 대상의 단일 입찰 운영 합의가 필요합니다.',budget_unavailable:'당일 광고비를 확인할 수 없어 시작을 보류합니다.',budget_reached:'당일 예산에 도달해 시작할 수 없습니다.',unresolved_attempt:'확인되지 않은 입찰 요청이 있어 검토가 필요합니다.',already_running:'자동입찰 규칙이 실행 상태입니다.',authority_changed:'관리자 또는 광고계정 권한을 다시 확인해야 합니다.'};
function parse(value:unknown,identity:Identity,target:Target,time:number):State|null{
 if(!object(value)||value.status!=='ready'||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId||value.connectionId!==target.connectionId||value.productId!==target.productId||!object(value.state))return null;
 const x=value.state;if(x.date!==today(time)||typeof x.running!=='boolean'||typeof x.startAllowed!=='boolean'||typeof x.inFlight!=='boolean'||typeof x.blockReason!=='string'||!Object.hasOwn(reasons,x.blockReason)||!(x.spendWon===null||count(x.spendWon))||!(x.dailyBudgetWon===null||count(x.dailyBudgetWon))||!(x.observedAtMs===null||count(x.observedAtMs)&&x.observedAtMs<=time&&today(x.observedAtMs)===x.date))return null;
 if(x.ruleId===null){if(x.ruleVersion!==null||x.controlVersion!==null||x.settings!==null||x.settingsFingerprint!==null||x.running||x.startAllowed||x.inFlight||x.blockReason!=='not_configured')return null;}
 else if(!uuid(x.ruleId)||!count(x.ruleVersion)||!count(x.controlVersion)||typeof x.settingsFingerprint!=='string'||! /^[a-f0-9]{64}$/.test(x.settingsFingerprint)||!object(x.settings)||!count(x.settings.minBid)||!count(x.settings.maxBid)||!count(x.settings.maxChange)||!validWindows(x.settings.windows)||typeof x.settings.singleWriterAgreement!=='boolean')return null;
 if(x.startAllowed&&(x.running||x.inFlight||x.blockReason!=='none'||x.spendWon===null||x.observedAtMs===null||x.dailyBudgetWon===null||Number(x.spendWon)>=Number(x.dailyBudgetWon)))return null;
 return structuredClone(x) as State;
}
const clockText=(minute:number)=>`${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`;
/** Renderer submits reviewed versions and cost only; main retains credentials and server revalidates authority. */
export function ConnectedExecutionControl({identity,connectionId,productId,productName,session,controls,simple=false,overview=false,compactStatus=false,savedDraft=null,dirty=false,startBlockedReason=null,hideStart=false,onRunningChange,onStatusChange,now=Date.now}:{identity:Identity;connectionId:string;productId:string;productName:string;session:{status:()=>Promise<unknown>};controls?:ExecutionControlsApi;simple?:boolean;overview?:boolean;compactStatus?:boolean;savedDraft?:{revision:number;settings:ProductSettings}|null;dirty?:boolean;startBlockedReason?:string|null;hideStart?:boolean;onRunningChange?:(running:boolean)=>void;onStatusChange?:(known:boolean)=>void;now?:()=>number}){
 const [snapshot,setSnapshot]=useState<{key:string;state:State}|null>(null),[busy,setBusy]=useState(false),[confirmed,setConfirmed]=useState(false),[message,setMessage]=useState('자동입찰 상태를 확인하고 있습니다.');
 const statusCallback=useRef(onStatusChange);statusCallback.current=onStatusChange;
 const runningCallback=useRef(onRunningChange);useLayoutEffect(()=>{runningCallback.current=onRunningChange;},[onRunningChange]);
 const saved=useRef({savedDraft,dirty});useLayoutEffect(()=>{saved.current={savedDraft,dirty};},[savedDraft,dirty]);
 const startBlock=useRef(startBlockedReason);startBlock.current=startBlockedReason;
 const mutationFailure=useRef('');
 const lastRule=useRef<{key:string;ruleId:string}|null>(null);
 const current=useRef(''),sequence=useRef(0),pending=useRef(false),pendingAction=useRef<'status'|'start'|'stop'|'start_saved'|null>(null),invoke=useRef<(action:'status'|'start'|'stop'|'start_saved')=>void>(()=>{});
 const key=`${identity.actorId}:${identity.sessionId}:${connectionId}:${productId}`;
 const labelNow=useAutomationLabelClock(now);
 const visible=snapshot?.key===key&&snapshot.state.date===today(now())?snapshot.state:null;
 const latest=useRef<State|null>(visible);useLayoutEffect(()=>{latest.current=visible;},[visible]);
 useLayoutEffect(()=>{
  statusCallback.current?.(false);current.current=key;mutationFailure.current='';lastRule.current=null;sequence.current++;pending.current=false;pendingAction.current=null;setSnapshot(null);setConfirmed(false);setBusy(false);let active=true,timer:ReturnType<typeof setTimeout>|undefined;
  const allowed=async()=>{const value=await session.status();return object(value)&&value.status==='authenticated'&&value.actorId===identity.actorId&&value.sessionId===identity.sessionId;};
  const run=async(action:'status'|'start'|'stop'|'start_saved',quiet=false)=>{
   if(!active||current.current!==key||pending.current&&(action!=='stop'||pendingAction.current==='stop')||!controls)return;
   const savedSettings=saved.current.savedDraft;
   if((action==='start'||action==='start_saved')&&startBlock.current)return;
   if(action==='start_saved'&&(!simple||!controls.startSaved||saved.current.dirty||!savedSettings||!(Number(savedSettings.settings.dailyBudget)>0)||latest.current?.running||latest.current?.inFlight))return;
   const reviewed=latest.current,stopRuleId=lastRule.current?.key===key?lastRule.current.ruleId:null;
   if(action==='start'&&(!reviewed?.ruleId||reviewed.date!==today(now())||!reviewed.startAllowed)||action==='stop'&&!stopRuleId)return;
   if(timer!==undefined)clearTimeout(timer);pending.current=true;pendingAction.current=action;setBusy(true);setConfirmed(false);if(!quiet){mutationFailure.current='';setMessage(action==='stop'?'중지 상태를 확인하고 있습니다.':action==='start'||action==='start_saved'?'시작 요청 결과를 확인하고 있습니다.':'자동입찰 상태를 확인하고 있습니다.');}const ticket=++sequence.current;
   const matches=()=>active&&current.current===key&&ticket===sequence.current;
   try{
    if(!await allowed())throw Error('unavailable');if(!matches())return;if((action==='start'||action==='start_saved')&&startBlock.current)return;
    const target={connectionId,productId};let result:unknown;
    if(action==='status')result=await controls.status(target);
    else if(action==='stop')result=await controls.stop({...target,operationId:crypto.randomUUID(),ruleId:stopRuleId!});
    else if(action==='start_saved')result=await controls.startSaved!({...target,operationId:crypto.randomUUID(),expectedRevision:savedSettings!.revision,settings:savedSettings!.settings});
    else{const r=reviewed!;result=await controls.start({...target,operationId:crypto.randomUUID(),review:{ruleId:r.ruleId!,ruleVersion:r.ruleVersion!,controlVersion:r.controlVersion!,settingsFingerprint:r.settingsFingerprint!,date:r.date,spendWon:r.spendWon!,observedAtMs:r.observedAtMs!}});}
    if(!matches())return;if(!await allowed())throw Error('unavailable');if(!matches())return;
    if(object(result)&&result.status==='unavailable'&&typeof result.reason==='string'&&Object.hasOwn(startErrors,result.reason))throw Error(result.reason);
    const state=parse(result,identity,{connectionId,productId},now());if(!state)throw Error('unavailable');lastRule.current=state.ruleId?{key,ruleId:state.ruleId}:null;setSnapshot({key,state});statusCallback.current?.(true);runningCallback.current?.(state.running);if((action==='start'||action==='start_saved')&&!state.running)mutationFailure.current=reasons[state.blockReason];setMessage(quiet&&!state.running&&mutationFailure.current?mutationFailure.current:action==='start'||action==='start_saved'?(state.running?'서버에서 시작 상태를 확인했습니다.':simple?reasons[state.blockReason]:'시작 요청 후 중지 상태를 확인했습니다. 시작 조건을 다시 확인해 주세요.'):action==='stop'?(state.running?'중지 상태를 확인하지 못했습니다. 상태를 다시 조회해 주세요.':'서버에서 중지 상태를 확인했습니다.'):'');
   }catch(error){if(matches()){statusCallback.current?.(false);setSnapshot(null);const failure=error instanceof Error&&Object.hasOwn(startErrors,error.message)?startErrors[error.message]:action==='status'?'자동입찰 상태를 확인하지 못했습니다. 다시 조회해 주세요.':'요청 결과를 확인하지 못했습니다. 시작을 다시 요청하기 전에 상태를 새로고침해 주세요. 같은 대상의 중지는 요청할 수 있습니다.';if(action!=='status')mutationFailure.current=failure;setMessage(failure);}}
   finally{if(matches()){pending.current=false;pendingAction.current=null;setBusy(false);timer=setTimeout(()=>void run('status',true),15000);}}
  };
  invoke.current=action=>void run(action);if(controls)void run('status');else setMessage('자동입찰 제어 연결을 사용할 수 없습니다.');
  return()=>{active=false;if(current.current===key)current.current='';lastRule.current=null;sequence.current++;pending.current=false;pendingAction.current=null;if(timer!==undefined)clearTimeout(timer);};
 },[key,session,controls,now,simple]);
 const simpleBlock=visible&&['execution_disabled','permission_required','budget_reached','unresolved_attempt','authority_changed'].includes(visible.blockReason)?reasons[visible.blockReason]:null;
 const canStart=!startBlockedReason&&(simple?!simpleBlock&&!!controls?.startSaved&&!!visible&&!visible.running&&!visible.inFlight&&!dirty&&!!savedDraft&&Number(savedDraft.settings.dailyBudget)>0&&!busy:!!visible?.startAllowed&&!busy);
 if(compactStatus)return <p className="setup-state-line" role="status">{!visible?(busy?'운영 상태 확인 중…':'운영 상태 조회 필요'):visible.inFlight?'처리 중인 요청이 있습니다. 운영 상세에서 확인해 주세요.':visible.running?'입찰 조정 켜짐 · 운영 상세에서 현재 예약을 확인하세요.':'현재 입찰 조정 중지 · 설정 작성 가능'}</p>;
 if(simple&&overview)return <section className="connected-execution-control operation-rule-card" aria-label="상품 자동입찰 시작과 중지"><div className="operation-rule-heading"><h4>현재 적용된 자동입찰 규칙</h4><strong className="operation-state" role="status">{!visible?(busy?'불러오는 중':'상태 확인 실패'):visible.ruleId?automationRunningLabel(visible,labelNow):'설정 없음'}</strong></div>
 <p className="scope-note">{visible?.running?'이 상품의 규칙이 켜져 있어 현재 설정 수정이 잠겨 있습니다. 예약 대기도 규칙이 켜진 상태입니다.':visible?.ruleId?'기존 규칙은 중지 상태입니다. 아래에서 운영 조건을 수정할 수 있습니다.':visible?'등록된 실행 규칙이 없습니다. 아래에서 조건과 일정을 설정하세요.':message}</p>
 {visible?.ruleId&&<><dl className="operation-rule-values"><div><dt>입찰가 범위</dt><dd>{money(visible.settings?.minBid??null)} ~ {money(visible.settings?.maxBid??null)}</dd></div><div><dt>1회 변경 금액</dt><dd>{money(visible.settings?.maxChange??null)}</dd></div><div><dt>입찰 조정 중지 기준</dt><dd>{money(visible.dailyBudgetWon)}</dd></div><div><dt>오늘 보고 광고비</dt><dd>{money(visible.spendWon)}</dd></div></dl><div className="operation-rule-windows"><h4>적용된 요일·시간 · 한국 시간</h4><ul>{visible.settings?.windows.map((w,i)=><li key={`${w.day}:${w.startMinute}:${i}`}>{'월화수목금토일'[w.day]} {clockText(w.startMinute)}~{clockText(w.endMinute)} · PC {w.pcRank}위 · 최대 {money(w.maxBid)}</li>)}</ul></div></>}
 <div className="execution-actions"><button type="button" disabled={busy&&pendingAction.current==='stop'||lastRule.current?.key!==key} onClick={()=>invoke.current('stop')}>입찰 조정만 중지</button>{controls&&<button type="button" disabled={busy} onClick={()=>invoke.current('status')}>상태 새로고침</button>}</div><p className="scope-note">입찰 조정만 중지하면 네이버 광고 스위치는 유지됩니다. 예약과 그룹 광고를 함께 끄려면 저장 설정의 운영 중지를 사용하세요.</p>{visible?.inFlight&&<p role="alert">진행 중이거나 확인이 필요한 요청이 있습니다. 중지 전에 전송된 요청은 완료될 수 있습니다.</p>}<p role="status">{message}</p></section>;
 if(simple)return <section className="connected-performance-report connected-execution-control" aria-label="상품 자동입찰 시작과 중지"><h3>자동입찰</h3><p role="status" aria-live="polite">{busy?message:startBlockedReason??(dirty?'변경한 설정을 먼저 저장해 주세요.':message||simpleBlock||(!savedDraft?'설정을 저장한 뒤 시작하세요.':visible?.running?'자동입찰 '+automationRunningLabel(visible,labelNow):visible?.blockReason==='budget_reached'?'일일 예산에 도달했습니다.':visible?.blockReason==='execution_disabled'?'입찰 실행 서버를 확인해 주세요.':'저장한 설정으로 시작할 수 있습니다.'))}</p><div className="execution-actions">{!hideStart&&<button type="button" disabled={!canStart} onClick={()=>invoke.current('start_saved')}>자동입찰 시작</button>}<button type="button" disabled={busy&&pendingAction.current==='stop'||lastRule.current?.key!==key} onClick={()=>invoke.current('stop')}>자동입찰 중지</button>{controls&&<button type="button" disabled={busy} onClick={()=>invoke.current('status')}>상태 새로고침</button>}</div>{visible?.ruleId&&<p className="scope-note">{automationRunningLabel(visible,labelNow)} · 오늘 보고 광고비 {money(visible.spendWon)} / 일일 예산 {money(visible.dailyBudgetWon)}</p>}</section>;
 return <section className="connected-performance-report connected-execution-control" aria-label="상품 자동입찰 시작과 중지"><h3>자동입찰 시작·중지</h3><p>{productName} · 한국 시간 기준 당일</p>
  <p id="execution-start-status" role="status" aria-live="polite">{message||(!visible?'자동입찰 상태를 확인하고 있습니다.':visible.running?'자동입찰 '+automationRunningLabel(visible,labelNow):'자동입찰 규칙 중지 상태')}</p>
  {visible&&<><p>{reasons[visible.blockReason]}</p>{visible.ruleId&&<><dl className="performance-report-summary"><div><dt>실행 설정 버전</dt><dd>{visible.ruleVersion}</dd></div><div><dt>당일 마지막 확인 광고비 · VAT 포함</dt><dd>{money(visible.spendWon)}</dd></div><div><dt>일일 예산</dt><dd>{money(visible.dailyBudgetWon)}</dd></div><div><dt>광고비 확인 시각</dt><dd>{visible.observedAtMs===null?'확인 불가':new Date(visible.observedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}</dd></div></dl>
   {visible.settings&&<details><summary>시작할 실행 설정 확인</summary><p>최소 입찰가 {money(visible.settings.minBid)} · 최대 입찰가 {money(visible.settings.maxBid)} · 1회 최대 변경폭 {money(visible.settings.maxChange)}</p><ul>{visible.settings.windows.map((w,i)=><li key={`${w.day}:${w.startMinute}:${i}`}>{'월화수목금토일'[w.day]}요일 {clockText(w.startMinute)}–{clockText(w.endMinute)} · PC {w.pcRank}위 / 모바일 {w.mobileRank}위 · 상한 {money(w.maxBid)}</li>)}</ul></details>}
   {visible.inFlight&&<p role="alert">이미 전송됐거나 확인 중인 요청이 있습니다. 중지해도 기존 요청이 취소되는 것은 아닙니다.</p>}
   {visible.stopReason==='daily_budget_reached'&&<p>예산 도달로 중지됐습니다. 다음 날 관리자 확인 후 다시 시작해야 합니다.</p>}
  </>}</>}
  {canStart&&<label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>표시된 실행 설정과 당일 광고비·예산을 확인했으며 자동입찰 시작에 동의합니다.</label>}
  <div className="execution-actions"><button type="button" aria-describedby="execution-start-status" disabled={!canStart||!confirmed} onClick={()=>{if(confirmed)invoke.current('start');}}>자동입찰 시작</button><button type="button" disabled={busy&&pendingAction.current==='stop'||lastRule.current?.key!==key} onClick={()=>invoke.current('stop')}>자동입찰 중지</button></div>
  {controls&&<button type="button" disabled={busy} onClick={()=>invoke.current('status')}>자동입찰 상태 새로고침</button>}
  <p>시작은 현재 승인된 규칙에만 적용됩니다. 중지는 프로그램의 추가 입찰가 변경을 멈추며 네이버 광고 자체를 OFF하지 않습니다. 보고 광고비는 지연되거나 수정될 수 있습니다.</p>
 </section>;
}
