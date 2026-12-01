import {useLayoutEffect,useRef,useState} from 'react';
type Identity={actorId:string;sessionId:string};
type Session={status:()=>Promise<unknown>};
export type DailyBudgetsApi={status:(input:{connectionId:string;productId:string})=>Promise<unknown>};
type BudgetState={date:string;budgetWon:number|null;spendWon:number|null;observedAtMs:number|null;status:'under_budget'|'reached'|'unavailable'|'not_configured';configuredRules:number;runningRules:number;stoppedRules:number;source:'cached'|'unavailable'|'fresh'};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const amount=(x:unknown):x is number|null=>x===null||typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const today=(time:number)=>new Date(time+32400000).toISOString().slice(0,10);
const money=(x:number|null)=>x===null?'확인 불가':`${x.toLocaleString('ko-KR')}원`;
function parse(value:unknown,identity:Identity,connectionId:string,productId:string,time:number):BudgetState|null{
 if(!object(value)||value.status!=='ready'||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId||value.connectionId!==connectionId||value.productId!==productId||!object(value.state))return null;
 const x=value.state;if(x.date!==today(time)||!amount(x.budgetWon)||!amount(x.spendWon)||typeof x.status!=='string'||!['under_budget','reached','unavailable','not_configured'].includes(x.status)||typeof x.source!=='string'||!['cached','unavailable','fresh'].includes(x.source)||x.basis!=='reported_cumulative'||x.coverage!=='unverified'||x.dataThroughMs!==null||x.mayBeDelayed!==true||!['configuredRules','runningRules','stoppedRules'].every(k=>typeof x[k]==='number'&&Number.isSafeInteger(x[k])&&x[k]>=0&&x[k]<=1000))return null;
 if(x.source==='unavailable'&&(x.spendWon!==null||x.observedAtMs!==null)||x.source!=='unavailable'&&(x.spendWon===null||typeof x.observedAtMs!=='number'||!Number.isSafeInteger(x.observedAtMs)||x.observedAtMs<0||x.observedAtMs>time||today(x.observedAtMs)!==x.date))return null;
 return {date:x.date as string,budgetWon:x.budgetWon,spendWon:x.spendWon,observedAtMs:x.observedAtMs as number|null,status:x.status as BudgetState['status'],configuredRules:x.configuredRules as number,runningRules:x.runningRules as number,stoppedRules:x.stoppedRules as number,source:x.source as BudgetState['source']};
}
/** Read-only DB status. No cost entry, start/resume control, credentials or network. */
export function ConnectedDailyBudget({identity,connectionId,productId,productName,session,budgets,now=Date.now}:{identity:Identity;connectionId:string;productId:string;productName:string;session:Session;budgets?:DailyBudgetsApi;now?:()=>number}){
 const [snapshot,setSnapshot]=useState<{key:string;state:BudgetState}|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const sequence=useRef(0),current=useRef(''),loading=useRef(false),refresh=useRef<()=>void>(()=>{});
 const key=`${identity.actorId}:${identity.sessionId}:${connectionId}:${productId}`;
 useLayoutEffect(()=>{
  current.current=key;sequence.current++;loading.current=false;setSnapshot(null);setBusy(false);setMessage('당일 예산 상태를 확인하고 있습니다.');let active=true,timer:ReturnType<typeof setTimeout>|undefined,midnight:ReturnType<typeof setTimeout>|undefined;
  const allowed=async()=>{const value=await session.status();return object(value)&&value.status==='authenticated'&&value.actorId===identity.actorId&&value.sessionId===identity.sessionId;};
  const run=async()=>{
   if(!active||current.current!==key||loading.current||!budgets)return;
   if(timer!==undefined)clearTimeout(timer);loading.current=true;setBusy(true);const ticket=++sequence.current;
   const matches=()=>active&&current.current===key&&sequence.current===ticket;
   try{
    if(!await allowed())throw Error('unavailable');if(!matches())return;
    const result=await budgets.status({connectionId,productId});if(!matches())return;
    if(!await allowed())throw Error('unavailable');if(!matches())return;
    const parsed=parse(result,identity,connectionId,productId,now());if(!parsed)throw Error('unavailable');setSnapshot({key,state:parsed});setMessage('');
   }catch{if(matches()){setSnapshot(null);setMessage('당일 예산 상태를 확인하지 못했습니다. 로그인 상태와 연결을 확인해 주세요.');}}
   finally{if(matches()){loading.current=false;setBusy(false);timer=setTimeout(()=>void run(),60000);}}
  };
  const armMidnight=()=>{const time=now(),delay=Date.parse(today(time)+'T00:00:00Z')-32400000+86400000-time;if(!Number.isFinite(delay)||delay<0)return;midnight=setTimeout(()=>{if(!active)return;setSnapshot(null);setMessage('당일 예산 상태를 확인하고 있습니다.');void run();armMidnight();},delay+1);};
  refresh.current=()=>void run();if(budgets){void run();armMidnight();}else setMessage('당일 예산 상태 연결을 사용할 수 없습니다.');
  return()=>{active=false;if(current.current===key)current.current='';sequence.current++;loading.current=false;if(timer!==undefined)clearTimeout(timer);if(midnight!==undefined)clearTimeout(midnight);};
 },[key,session,budgets,now]);
 const state=snapshot?.key===key&&snapshot.state.date===today(now())?snapshot.state:null;
 const title=state?.status==='reached'?(state.runningRules>0?'예산 도달 · 중지 확인 대기':'예산 도달 · 자동입찰 중지'):state?.status==='under_budget'?(state.runningRules>0?'확인한 광고비는 예산 미만':'확인한 광고비는 예산 미만 · 중지 상태'):state?.status==='not_configured'?'자동입찰 예산 미설정':'당일 광고비 확인 불가';
 return <section className="connected-performance-report connected-daily-budget" aria-label="상품 당일 광고비와 예산"><h3>당일 광고비와 예산</h3><p>{productName} · 한국 시간 기준 당일</p>
  <p role="status" aria-live="polite">{state?title:message||'당일 예산 상태를 확인하고 있습니다.'}</p>
  {state&&<><dl className="performance-report-summary"><div><dt>당일 마지막 확인 광고비 · VAT 포함</dt><dd>{money(state.spendWon)}</dd></div><div><dt>설정된 일일 예산</dt><dd>{money(state.budgetWon)}</dd></div><div><dt>예산 도달로 중지된 규칙</dt><dd>{state.stoppedRules}개</dd></div></dl>
   <p>{state.observedAtMs===null?'당일 확인한 광고비가 없습니다.':`확인 시각 ${new Date(state.observedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})} (한국 시간) · ${state.source==='cached'?'당일 마지막 저장값':'확인된 보고값'}`}</p>
   {state.status==='not_configured'&&<p>저장된 실행 규칙의 예산이 없습니다. 화면의 설정 초안 저장만으로 자동입찰이 시작되지는 않습니다.</p>}
   {state.status==='reached'&&<p>예산 도달로 중지된 대상은 다음 날 관리자 확인 후 다시 시작해야 합니다.</p>}</>}
  <p>보고 광고비는 지연되거나 수정될 수 있습니다. 자동입찰 중지는 프로그램의 추가 입찰가 변경을 멈추며 네이버 광고 자체를 OFF하지 않습니다.</p>
  {budgets&&<button type="button" onClick={()=>refresh.current()} disabled={busy}>예산 상태 새로고침</button>}
 </section>;
}
