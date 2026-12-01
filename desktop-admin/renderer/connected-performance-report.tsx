import {useLayoutEffect,useRef,useState,type FormEvent} from 'react';

type Identity={actorId:string;sessionId:string};
type Session={status:()=>Promise<unknown>};
export type PerformanceReportsApi={generate:(input:{connectionId:string;productId:string;since:string;until:string})=>Promise<unknown>;save:(input:{reportId:string})=>Promise<unknown>};
type Slot={date:string;hour:number;observed:boolean;cost:number|null;purchaseRevenue:number|null;roas:number|null};
type Summary={expectedHours:number;observedHours:number;cost:number|null;purchaseRevenue:number|null;roas:number|null};
type Source={date:string;status:'observed'|'no_data'|'unavailable';observedAtMs:number|null;storage:'history'|'live'|null;reason:string|null};
type Preview={reportId:string;reportStatus:'partial'|'observed'|'no_data';generatedAtMs:number;accountSuffix:string;slots:Slot[];total:Summary;sources:Source[]};
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const dayMs=86400000,kst=32400000;
const date=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const money=(value:unknown):value is number|null=>value===null||typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=Number.MAX_SAFE_INTEGER;
const stamp=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=8640000000000000;
const digest=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const format=(value:number|null)=>value===null?'확인 불가':value.toLocaleString('ko-KR',{maximumFractionDigits:2});
function period(now:number){const today=new Date(now+kst).toISOString().slice(0,10),start=Date.parse(today+'T00:00:00Z');return {today,cutoff:new Date(start-364*dayMs).toISOString().slice(0,10),recent:new Date(start-6*dayMs).toISOString().slice(0,10)};}
function parsePreview(value:unknown,identity:Identity,connectionId:string,productId:string,since:string,until:string):Preview|null{
 if(!object(value)||value.status!=='ready'||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId||value.connectionId!==connectionId||value.productId!==productId||!digest(value.reportId)||typeof value.reportStatus!=='string'||!['partial','observed','no_data'].includes(value.reportStatus)||!object(value.report))return null;
 const report=value.report,scope=report.scope,metrics=report.metrics;
 if(report.version!==1||report.id!==value.reportId||report.coverage!=='unverified'||report.budgetEligible!==false||report.delivery!=='manual_review'||!stamp(report.generatedAtMs)||!object(scope)||scope.connectionId!==connectionId||scope.productId!==productId||typeof scope.accountSuffix!=='string'||!/^\d{4}$/.test(scope.accountSuffix)||!object(metrics)||metrics.since!==since||metrics.until!==until||metrics.timezone!=='Asia/Seoul'||!Array.isArray(metrics.slots)||!object(metrics.total)||!Array.isArray(report.sources))return null;
 const expected=(Date.parse(until+'T00:00:00Z')-Date.parse(since+'T00:00:00Z'))/dayMs+1;
 if(!Number.isInteger(expected)||expected<1||expected>7||metrics.slots.length!==expected*24||report.sources.length!==expected)return null;
 const slots:Slot[]=[];
 for(let i=0;i<metrics.slots.length;i++){
  const row=metrics.slots[i],slotDate=new Date(Date.parse(since+'T00:00:00Z')+Math.floor(i/24)*dayMs).toISOString().slice(0,10);
  if(!object(row)||row.date!==slotDate||row.hour!==i%24||typeof row.observed!=='boolean'||!money(row.cost)||!money(row.purchaseRevenue)||!money(row.roas)||!row.observed&&(row.cost!==null||row.purchaseRevenue!==null||row.roas!==null)||row.roas!==null&&(row.cost===null||row.cost<=0||row.purchaseRevenue===null))return null;
  slots.push({date:slotDate,hour:i%24,observed:row.observed,cost:row.cost,purchaseRevenue:row.purchaseRevenue,roas:row.roas});
 }
 const total=metrics.total;
 if(total.expectedHours!==slots.length||total.observedHours!==slots.filter(row=>row.observed).length||!money(total.cost)||!money(total.purchaseRevenue)||!money(total.roas)||total.roas!==null&&(total.cost===null||total.cost<=0||total.purchaseRevenue===null))return null;
 const sources:Source[]=[];
 for(let i=0;i<report.sources.length;i++){
  const row=report.sources[i],sourceDate=new Date(Date.parse(since+'T00:00:00Z')+i*dayMs).toISOString().slice(0,10);
  if(!object(row)||row.date!==sourceDate||typeof row.status!=='string'||!['observed','no_data','unavailable'].includes(row.status)||row.status!=='unavailable'&&!stamp(row.observedAtMs))return null;
  if(row.storage!==undefined&&row.storage!=='history'&&row.storage!=='live')return null;
  sources.push({date:sourceDate,status:row.status as Source['status'],observedAtMs:stamp(row.observedAtMs)?row.observedAtMs:null,storage:row.storage==='history'||row.storage==='live'?row.storage:null,reason:typeof row.reason==='string'?row.reason:null});
 }
 return {reportId:value.reportId,reportStatus:value.reportStatus as Preview['reportStatus'],generatedAtMs:report.generatedAtMs,accountSuffix:scope.accountSuffix,slots,total:{expectedHours:slots.length,observedHours:Number(total.observedHours),cost:total.cost,purchaseRevenue:total.purchaseRevenue,roas:total.roas},sources};
}

/** Preview only: main owns proof validation, native file selection and export.
 * Renderer receives data, never HTML, file paths, credentials or network tools. */
export function ConnectedPerformanceReport({identity,connectionId,productId,productName,session,reports,now=Date.now}:{identity:Identity;connectionId:string;productId:string;productName:string;session:Session;reports?:PerformanceReportsApi;now?:()=>number}){
 const [initial]=useState(()=>period(now())),[since,setSince]=useState(initial.recent),[until,setUntil]=useState(initial.today);
 const [preview,setPreview]=useState<{key:string;value:Preview}|null>(null),[busy,setBusy]=useState<'generate'|'save'|null>(null),[message,setMessage]=useState('');
 const range=period(now()),validPeriod=date(since)&&date(until)&&since<=until&&since>=range.cutoff&&until<=range.today&&(Date.parse(until+'T00:00:00Z')-Date.parse(since+'T00:00:00Z'))/dayMs<7;
 const key=`${identity.actorId}:${identity.sessionId}:${connectionId}:${productId}:${since}:${until}`;
 const current=useRef(key),sequence=useRef(0),mounted=useRef(false);
 useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;current.current='';sequence.current++;};},[]);
 useLayoutEffect(()=>{current.current=key;sequence.current++;setPreview(null);setBusy(null);setMessage('');},[key]);
 const active=(expected:string,ticket:number)=>mounted.current&&current.current===expected&&sequence.current===ticket;
 const authorized=async()=>{try{const result=await session.status();return object(result)&&result.status==='authenticated'&&result.actorId===identity.actorId&&result.sessionId===identity.sessionId;}catch{return false;}};
 const invalidate=()=>{current.current='';sequence.current++;setPreview(null);setBusy(null);setMessage('');};
 const generate=async(event:FormEvent)=>{
  event.preventDefault();if(!reports||busy||!validPeriod||current.current!==key)return;
  const expected=key,ticket=++sequence.current;setPreview(null);setBusy('generate');setMessage('성과 자료를 확인하고 있습니다.');
  try{
   if(!await authorized())throw Error('unavailable');if(!active(expected,ticket))return;
   const result=await reports.generate({connectionId,productId,since,until});if(!active(expected,ticket))return;
   if(!await authorized())throw Error('unavailable');if(!active(expected,ticket))return;
   const parsed=parsePreview(result,identity,connectionId,productId,since,until);if(!parsed)throw Error('unavailable');
   setPreview({key:expected,value:parsed});setMessage('보고서를 확인한 후 HTML 파일로 저장할 수 있습니다.');
  }catch{if(active(expected,ticket)){setPreview(null);setMessage('보고서를 확인하지 못했습니다. 로그인 상태와 조회 기간을 확인해 주세요.');}}
  finally{if(active(expected,ticket))setBusy(null);}
 };
 const save=async()=>{
  const selected=preview?.key===key?preview.value:null;if(!reports||busy||!selected||current.current!==key)return;
  const expected=key,ticket=++sequence.current;setBusy('save');setMessage('저장할 파일을 선택해 주세요.');
  try{
   if(!await authorized())throw Error('unavailable');if(!active(expected,ticket))return;
   const result=await reports.save({reportId:selected.reportId});if(!active(expected,ticket))return;
   if(!await authorized())throw Error('unavailable');if(!active(expected,ticket))return;
   if(!object(result)||typeof result.status!=='string'||!['saved','cancelled'].includes(result.status))throw Error('unavailable');
   setMessage(result.status==='saved'?'HTML 보고서를 저장했습니다.':'저장을 취소했습니다.');
  }catch{if(active(expected,ticket)){setPreview(null);setMessage('저장 결과를 확인하지 못했습니다. 보고서를 다시 만들어 주세요.');}}
  finally{if(active(expected,ticket))setBusy(null);}
 };
 const displayed=preview?.key===key?preview.value:null;
 return <section className="connected-performance-report" aria-label="상품 성과 보고서"><h3>성과 보고서</h3><p>{productName} · 최근 365일 안에서 최대 7일의 시간별 성과를 확인합니다.</p><p>지표는 수집한 날짜부터 확인할 수 있습니다. 최근 7일보다 이전 날짜는 저장된 자료만 조회하며, 수집을 시작하기 전의 자료는 복원하지 않습니다.</p>
  {!reports?<p>성과 보고서 연결을 사용할 수 없습니다.</p>:<>
   <form onSubmit={event=>void generate(event)}><label>보고서 시작일<input type="date" value={since} min={range.cutoff} max={until<=range.today?until:range.today} onChange={event=>{if(event.target.value!==since){invalidate();setSince(event.target.value);}}}/></label><label>보고서 종료일<input type="date" value={until} min={since>=range.cutoff?since:range.cutoff} max={range.today} onChange={event=>{if(event.target.value!==until){invalidate();setUntil(event.target.value);}}}/></label><button type="submit" disabled={!!busy||!validPeriod}>성과 보고서 만들기</button></form>
   {!validPeriod&&<p role="alert">오늘을 포함한 최근 365일 안에서 최대 7일의 기간을 선택해 주세요.</p>}
   <p role="status" aria-live="polite">{message}</p>
   {displayed&&<div className="performance-report-preview"><h4>{displayed.reportStatus==='partial'?'일부 자료만 확인됨':displayed.reportStatus==='no_data'?'조회 자료 없음':'성과 응답 관측'}</h4><p>광고계정 끝 4자리 {displayed.accountSuffix} · 작성 {new Date(displayed.generatedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})} (한국 시간)</p>
    <p className="performance-report-coverage">집계 범위 미검증 · 누락값은 확인 불가로 표시합니다. 이 보고서를 예산 판정에 사용하지 않습니다.</p>
    <dl className="performance-report-summary"><div><dt>관측 시간</dt><dd>{displayed.total.observedHours} / {displayed.total.expectedHours}</dd></div><div><dt>총비용 · VAT 포함</dt><dd>{format(displayed.total.cost)}{displayed.total.cost===null?'':'원'}</dd></div><div><dt>구매 전환 매출</dt><dd>{format(displayed.total.purchaseRevenue)}{displayed.total.purchaseRevenue===null?'':'원'}</dd></div><div><dt>구매 ROAS</dt><dd>{format(displayed.total.roas)}{displayed.total.roas===null?'':'%'}</dd></div></dl>
    <p>구매 전환 필드가 확인된 매출만 표시합니다. HTML 파일은 직접 저장하며 PDF 저장은 아직 제공하지 않습니다.</p><button type="button" onClick={()=>void save()} disabled={!!busy}>HTML 보고서 저장</button>
    <div className="performance-report-table"><table><caption>시간별 관측 성과</caption><thead><tr><th scope="col">날짜</th><th scope="col">시간</th><th scope="col">관측</th><th scope="col">비용 · 원</th><th scope="col">구매 전환 매출 · 원</th><th scope="col">구매 ROAS</th></tr></thead><tbody>{displayed.slots.map(row=><tr key={`${row.date}:${row.hour}`}><td>{row.date}</td><td>{row.hour}시</td><td>{row.observed?'응답 있음':'자료 없음'}</td><td>{format(row.cost)}</td><td>{format(row.purchaseRevenue)}</td><td>{format(row.roas)}{row.roas===null?'':'%'}</td></tr>)}</tbody></table></div>
    <details><summary>날짜별 수집 상태</summary><ul>{displayed.sources.map(source=><li key={source.date}>{source.date} · {source.status==='unavailable'?(source.reason==='history_not_collected'?'저장된 자료 없음':'수집 확인 불가'):source.status==='no_data'?'자료 없음':'응답 관측'}{source.storage==='history'?' · 저장 자료':source.storage==='live'?' · 이번 조회 자료':''}{source.observedAtMs===null?'':` · 확인 ${new Date(source.observedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}`}</li>)}</ul></details>
   </div>}
  </>}
 </section>;
}
