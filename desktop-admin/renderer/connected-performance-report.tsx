import {HourlyPerformance} from './hourly-performance';
import {buildReportPresentation,renderDailyCharts,renderMetricInsights} from '../report-presentation.cjs';
import {useLayoutEffect,useRef,useState,type FormEvent} from 'react';

type Identity={actorId:string;sessionId:string};
type Session={status:()=>Promise<unknown>};
export type PerformanceReportsApi={generate:(input:{connectionId:string;productId:string;since:string;until:string;timeScope?:'scheduled'})=>Promise<unknown>;save:(input:{reportId:string})=>Promise<unknown>};
type Slot={date:string;hour:number;observed:boolean;cost:number|null;purchaseRevenue:number|null;roas:number|null};
type Summary={expectedHours:number;observedHours:number;cost:number|null;purchaseRevenue:number|null;roas:number|null};
type Source={date:string;status:'observed'|'no_data'|'unavailable';observedAtMs:number|null;storage:'history'|'live'|null;reason:string|null};
type DailyValues={impressions:number|null;clicks:number|null;cost:number|null;conversions:number|null;conversionRevenue:number|null;ctr:number|null;cpc:number|null;cvr:number|null;cpa:number|null;roas:number|null};
type Daily={grain:'day';conversionScope:'all_conversions';rows:(DailyValues&{date:string;status:'observed'|'no_data'|'unavailable'})[];total:DailyValues&{expectedDays:number;observedDays:number};feedback:string[]};
type Preview={reportId:string;reportStatus:'partial'|'observed'|'no_data';generatedAtMs:number;accountSuffix:string;slots:Slot[];total:Summary;sources:Source[];daily:Daily|null};
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const dayMs=86400000,kst=32400000;
const date=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const money=(value:unknown):value is number|null=>value===null||typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=Number.MAX_SAFE_INTEGER;
const stamp=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=8640000000000000;
const digest=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const format=(value:number|null)=>value===null?'확인 불가':value.toLocaleString('ko-KR',{maximumFractionDigits:2});
const formatUnit=(value:number|null,unit:string)=>value===null?'확인 불가':format(value)+unit;
const reportErrors:Record<string,string>={schedule_unavailable:'예약 기록을 확인하지 못했습니다. 전체 시간으로 조회하거나 프로그램의 예약 상태를 확인해 주세요.',schedule_not_found:'선택한 기간에 이 상품의 예약 등록 기록이 없습니다. 기간을 바꾸거나 전체 시간으로 조회해 주세요.',signed_out:'로그인 상태를 다시 확인해 주세요.',access_denied:'광고주 연결과 상품 조회 권한을 확인하지 못했습니다. 연결 상태를 확인한 뒤 다시 분석해 주세요.',rate_limited:'네이버 조회 요청이 많습니다. 잠시 후 다시 분석해 주세요.',timeout:'자료 조회가 완료되지 않았습니다. 잠시 후 다시 분석해 주세요.',cancelled:'이전 분석이 취소됐습니다. 선택한 기간으로 다시 분석해 주세요.'};
const saveErrors:Record<string,{stage:string;text:string;keepPreview?:boolean}>={
 report_receipt_unavailable:{stage:'receipt',text:'이 보고서의 저장 확인이 만료됐습니다. 같은 상품과 기간으로 보고서를 다시 만들어 주세요.'},
 session_changed:{stage:'session',text:'로그인 세션이 바뀌어 저장 확인을 중단했습니다. 선택한 파일 위치와 로그인 상태를 확인하고 보고서를 다시 만들어 주세요.'},
 session_refreshing:{stage:'session',text:'로그인 정보를 갱신하고 있습니다. 갱신이 끝난 뒤 HTML 보고서 저장을 다시 눌러 주세요.',keepPreview:true},
 session_unavailable:{stage:'session',text:'로그인 상태를 확인하지 못해 저장 확인을 중단했습니다. 선택한 파일 위치를 먼저 확인하고 다시 로그인해 주세요.'},
 scope_verification_failed:{stage:'verify',text:'이 상품의 현재 조회 권한이나 연결 상태를 확인하지 못해 파일 저장을 중단했습니다. 업체·상품 연결을 확인하고 보고서를 다시 만들어 주세요.'},
 verification_timeout:{stage:'verify',text:'파일 저장 전 권한 확인 시간이 초과됐습니다. 자동으로 다시 저장하지 않습니다. 연결 상태를 확인한 뒤 HTML 보고서 저장을 다시 눌러 주세요.',keepPreview:true},
 verification_unavailable:{stage:'verify',text:'파일 저장 전 서버 권한 확인에 실패했습니다. 자동으로 다시 저장하지 않습니다. 연결 상태를 확인한 뒤 HTML 보고서 저장을 다시 눌러 주세요.',keepPreview:true},
 dialog_unavailable:{stage:'dialog',text:'저장 창을 열거나 확인하지 못했습니다. HTML 보고서 저장을 다시 눌러 주세요.',keepPreview:true},
 invalid_destination:{stage:'path',text:'선택한 저장 위치를 사용할 수 없습니다. 쓰기 가능한 폴더와 .html 파일 이름을 선택해 주세요.',keepPreview:true},
 file_write_failed:{stage:'write',text:'보고서 파일을 쓰지 못했습니다. 폴더 권한과 저장 공간을 확인한 뒤 다른 위치에 저장해 주세요.',keepPreview:true},
 file_commit_failed:{stage:'commit',text:'보고서 파일의 최종 저장에 실패했습니다. 기존 파일은 보호하며 자동 재저장하지 않습니다. 파일 사용 여부와 폴더 권한을 확인해 주세요.',keepPreview:true},
 destination_changed:{stage:'commit',text:'선택한 파일이 저장 도중 바뀌어 덮어쓰지 않았습니다. 다른 파일 이름으로 저장해 주세요.',keepPreview:true},
 export_unconfirmed:{stage:'commit',text:'파일 저장 완료를 확인하지 못했습니다. 선택한 위치를 먼저 확인하고, 필요하면 보고서를 다시 만들어 주세요.'}
};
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
 let daily:Daily|null=null;
 if(report.daily!==undefined){
  const d=report.daily,fields=['impressions','clicks','cost','conversions','conversionRevenue','ctr','cpc','cvr','cpa','roas'];
  if(!object(d)||d.grain!=='day'||d.conversionScope!=='all_conversions'||!Array.isArray(d.rows)||d.rows.length!==expected||!object(d.total)||!fields.every(key=>money((d.total as Record<string,unknown>)[key]))||d.total.expectedDays!==expected||!Number.isInteger(d.total.observedDays)||!Array.isArray(d.feedback)||!d.feedback.every(x=>typeof x==='string'&&x.length<=400))return null;
  if(!d.rows.every((r,i)=>object(r)&&r.date===new Date(Date.parse(since)+i*dayMs).toISOString().slice(0,10)&&['observed','no_data','unavailable'].includes(String(r.status))&&fields.every(key=>money(r[key]))))return null;
  daily=d as unknown as Daily;
 }
 return {reportId:value.reportId,reportStatus:value.reportStatus as Preview['reportStatus'],generatedAtMs:report.generatedAtMs,accountSuffix:scope.accountSuffix,slots,total:{expectedHours:slots.length,observedHours:Number(total.observedHours),cost:total.cost,purchaseRevenue:total.purchaseRevenue,roas:total.roas},sources,daily};
}

/** Preview only: main owns proof validation, native file selection and export.
 * Renderer receives data, never HTML, file paths, credentials or network tools. */
export function ConnectedPerformanceReport({identity,connectionId,productId,productName,session,reports,view='report',now=Date.now}:{identity:Identity;connectionId:string;productId:string;productName:string;session:Session;reports?:PerformanceReportsApi;view?:'analysis'|'report';now?:()=>number}){
 const [timeScope,setTimeScope]=useState<'scheduled'|'all'>(view==='report'?'scheduled':'all');
 const [initial]=useState(()=>period(now())),[since,setSince]=useState(initial.recent),[until,setUntil]=useState(initial.today);
 const [preview,setPreview]=useState<{key:string;value:Preview}|null>(null),[busy,setBusy]=useState<'generate'|'save'|null>(null),[message,setMessage]=useState('');
 const range=period(now()),validPeriod=date(since)&&date(until)&&since<=until&&since>=range.cutoff&&until<=range.today&&(Date.parse(until+'T00:00:00Z')-Date.parse(since+'T00:00:00Z'))/dayMs<7;
 const key=`${identity.actorId}:${identity.sessionId}:${connectionId}:${productId}:${since}:${until}:${timeScope}`;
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
   const result=await reports.generate({connectionId,productId,since,until,...(timeScope==='scheduled'?{timeScope:'scheduled' as const}:{})});if(!active(expected,ticket))return;
   if(object(result)&&result.status==='unavailable'&&typeof result.reason==='string'&&Object.hasOwn(reportErrors,result.reason))throw Error(result.reason);
   if(!await authorized())throw Error('unavailable');if(!active(expected,ticket))return;
   const parsed=parsePreview(result,identity,connectionId,productId,since,until);if(!parsed)throw Error('unavailable');
   if(timeScope==='scheduled'){
    if(!object(result)||!Array.isArray(result.scheduledSlots)||!result.scheduledSlots.length||result.scheduledSlots.length>parsed.slots.length)throw Error('unavailable');
    const selected:Slot[]=[],seen=new Set<string>();
    for(const candidate of result.scheduledSlots){const row=parsed.slots.find(s=>object(candidate)&&s.date===candidate.date&&s.hour===candidate.hour&&s.observed===candidate.observed&&s.cost===candidate.cost&&s.purchaseRevenue===candidate.purchaseRevenue&&s.roas===candidate.roas);if(!row||seen.has(row.date+':'+row.hour))throw Error('unavailable');seen.add(row.date+':'+row.hour);selected.push(row);}
    const sum=(field:'cost'|'purchaseRevenue')=>selected.every(s=>s.observed&&s[field]!==null)?selected.reduce((n,s)=>n+(s[field] as number),0):null;
    const safe=(n:number|null)=>n!==null&&Number.isFinite(n)&&n<=Number.MAX_SAFE_INTEGER?n:null;
    const cost=safe(sum('cost')),purchaseRevenue=safe(sum('purchaseRevenue'));parsed.slots=selected;parsed.daily=null;parsed.sources=parsed.sources.filter(s=>selected.some(r=>r.date===s.date));parsed.total={expectedHours:selected.length,observedHours:selected.filter(s=>s.observed).length,cost,purchaseRevenue,roas:cost!==null&&cost>0&&purchaseRevenue!==null?safe(purchaseRevenue/cost*100):null};parsed.reportStatus=parsed.total.observedHours===selected.length?'observed':parsed.total.observedHours?'partial':'no_data';
   }
   setPreview({key:expected,value:parsed});setMessage(view==='report'?'보고서를 확인한 후 HTML 파일로 저장할 수 있습니다.':'광고 지표를 불러왔습니다.');
  }catch(error){if(active(expected,ticket)){setPreview(null);setMessage(error instanceof Error&&Object.hasOwn(reportErrors,error.message)?reportErrors[error.message]:'보고서를 확인하지 못했습니다. 로그인 상태와 조회 기간을 확인해 주세요.');}}
  finally{if(active(expected,ticket))setBusy(null);}
 };
 const save=async()=>{
  const selected=preview?.key===key?preview.value:null;if(!reports||busy||!selected||current.current!==key)return;
  const saveIdentity=async(committed=false)=>{const state=await session.status();const same=object(state)&&state.actorId===identity.actorId&&state.sessionId===identity.sessionId;if(same&&state.status==='refreshing'){if(committed)return true;throw Error('save:session_refreshing');}return same&&state.status==='authenticated';};
  const expected=key,ticket=++sequence.current;setBusy('save');setMessage('저장할 파일을 선택해 주세요.');
  try{
   if(!await saveIdentity())throw Error('unavailable');if(!active(expected,ticket))return;
   const result=await reports.save({reportId:selected.reportId});if(!active(expected,ticket))return;
   if(!await saveIdentity(object(result)&&result.status==='saved'))throw Error('unavailable');if(!active(expected,ticket))return;
   if(object(result)&&result.status==='unavailable'&&typeof result.reason==='string'&&Object.hasOwn(saveErrors,result.reason)&&result.stage===saveErrors[result.reason].stage)throw Error('save:'+result.reason);
   if(!object(result)||typeof result.status!=='string'||!['saved','cancelled'].includes(result.status))throw Error('unavailable');
   setMessage(result.status==='saved'?'HTML 보고서를 저장했습니다.':'저장을 취소했습니다.');
  }catch(error){if(active(expected,ticket)){const code=error instanceof Error&&error.message.startsWith('save:')?error.message.slice(5):'',failure=Object.hasOwn(saveErrors,code)?saveErrors[code]:null;if(!failure?.keepPreview)setPreview(null);setMessage(failure?.text??'저장 결과를 확인하지 못했습니다. 보고서를 다시 만들어 주세요.');}}
  finally{if(active(expected,ticket))setBusy(null);}
 };
 const displayed=preview?.key===key?preview.value:null;
 const presentation=displayed?.daily&&view==='report'?buildReportPresentation(displayed.daily):null;
 return <section className="connected-performance-report product-performance-report" aria-label="상품 성과 보고서" data-performance-view={view}><h3>{view==='analysis'?'광고 지표':'성과 보고서'}</h3><p>{productName} · 선택한 상품 1개의 성과입니다. 최근 365일 안에서 최대 7일을 선택하세요.</p><p>이전 광고 실적도 네이버의 일별 자료로 조회합니다. 최근 7일 이전의 시간별 성과는 저장된 기록이 있을 때만 확인할 수 있습니다.</p>
  {!reports?<p>성과 보고서 연결을 사용할 수 없습니다.</p>:<>
   <form onSubmit={event=>void generate(event)}>{view==='report'&&<label>집계 시간<select value={timeScope} onChange={event=>{const next=event.target.value==='scheduled'?'scheduled':'all';if(next!==timeScope){invalidate();setTimeScope(next);}}}><option value="scheduled">예약 시간만</option><option value="all">전체 시간</option></select></label>}<label>보고서 시작일<input type="date" value={since} min={range.cutoff} max={until<=range.today?until:range.today} onChange={event=>{if(event.target.value!==since){invalidate();setSince(event.target.value);}}}/></label><label>보고서 종료일<input type="date" value={until} min={since>=range.cutoff?since:range.cutoff} max={range.today} onChange={event=>{if(event.target.value!==until){invalidate();setUntil(event.target.value);}}}/></label><button type="submit" disabled={!!busy||!validPeriod}>{view==='analysis'?'분석하기':'성과 보고서 만들기'}</button></form>
   {!validPeriod&&<p role="alert">오늘을 포함한 최근 365일 안에서 최대 7일의 기간을 선택해 주세요.</p>}
   <p role="status" aria-live="polite">{message}</p>
   {displayed&&<div className="performance-report-preview">{view==='report'&&<header className="client-report-cover"><p>KITSNODE · PERFORMANCE REPORT</p><h2>광고 성과 보고서</h2><p>{productName}</p><p>{since} ~ {until} · 한국 시간</p></header>}<h4>{displayed.daily?'일별 광고 실적':displayed.reportStatus==='partial'?'일부 자료만 확인됨':displayed.reportStatus==='no_data'?'조회 자료 없음':'성과 응답 관측'}</h4><p>광고계정 끝 4자리 {displayed.accountSuffix} · 작성 {new Date(displayed.generatedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})} (한국 시간)</p>
    {timeScope==='scheduled'&&<section className="client-report-summary" aria-label="예약 시간 성과"><h4>예약 시간 성과</h4><p>예약 등록 기록과 겹치는 시간만 표시합니다. 실제 광고 노출을 입증하는 기록은 아닙니다. 분 단위 경계는 해당 1시간 전체 통계가 포함됩니다. 일별 전체 실적은 예약 시간 실적으로 환산하지 않습니다.</p><p>확인 {displayed.total.observedHours}/{displayed.total.expectedHours}시간 · 광고비 {formatUnit(displayed.total.cost,'원')} · 구매 매출 {formatUnit(displayed.total.purchaseRevenue,'원')} · 구매 ROAS {formatUnit(displayed.total.roas,'%')}</p></section>}{presentation&&<section className="client-report-summary" aria-label="성과 요약"><h4>성과 요약</h4>{presentation.summary.map((text,i)=><p key={i}>{text}</p>)}</section>}{displayed.daily&&view==='report'&&<section className="client-report-metric-insights" aria-label="지표별 분석과 통계" dangerouslySetInnerHTML={{__html:renderMetricInsights(displayed.daily)}}/>}{displayed.daily&&view==='report'&&<section className="client-report-charts" aria-label="광고 성과 그래프" dangerouslySetInnerHTML={{__html:renderDailyCharts(displayed.daily)}}/>}{displayed.daily&&<section aria-label="일별 광고 분석"><h4>일별 광고 분석 · 선택 상품</h4><p>전체 전환은 구매 외 전환을 포함할 수 있습니다. 계정 전체·캠페인 전체 합계와 구분해 확인하세요. 일별 응답 {displayed.daily.total.observedDays} / {displayed.daily.total.expectedDays}일.</p>{displayed.daily.total.observedDays<displayed.daily.total.expectedDays&&<p>기간 합계 확인 불가 · 아래 자료가 확인된 날짜의 실적을 확인하세요.</p>}<dl className="performance-report-summary"><div><dt>광고비 · VAT 포함</dt><dd>{formatUnit(displayed.daily.total.cost,"원")}</dd></div><div><dt>노출 / 클릭</dt><dd>{format(displayed.daily.total.impressions)} / {format(displayed.daily.total.clicks)}</dd></div><div><dt>CTR / 평균 CPC</dt><dd>{formatUnit(displayed.daily.total.ctr,"%")} / {formatUnit(displayed.daily.total.cpc,"원")}</dd></div><div><dt>전체 전환 / 전환 매출</dt><dd>{format(displayed.daily.total.conversions)} / {formatUnit(displayed.daily.total.conversionRevenue,"원")}</dd></div><div><dt>전체 전환율 / 전환당 비용</dt><dd>{formatUnit(displayed.daily.total.cvr,"%")} / {formatUnit(displayed.daily.total.cpa,"원")}</dd></div><div><dt>전체 전환 ROAS</dt><dd>{formatUnit(displayed.daily.total.roas,"%")}</dd></div></dl><div className="performance-report-table"><table><caption>일별 광고 실적</caption><thead><tr><th>날짜</th><th>상태</th><th>노출</th><th>클릭</th><th>광고비</th><th>CTR</th><th>CPC</th><th>전체 전환</th><th>전체 전환매출</th><th>ROAS</th></tr></thead><tbody>{displayed.daily.rows.map(row=><tr key={row.date}><td>{row.date}</td><td>{row.status==='observed'?'응답 있음':row.status==='no_data'?'자료 없음':'조회 확인 불가'}</td><td>{format(row.impressions)}</td><td>{format(row.clicks)}</td><td>{format(row.cost)}</td><td>{format(row.ctr)}</td><td>{format(row.cpc)}</td><td>{format(row.conversions)}</td><td>{format(row.conversionRevenue)}</td><td>{format(row.roas)}</td></tr>)}</tbody></table></div></section>}
    {presentation&&<section className="client-report-feedback" aria-label="운영 피드백"><h4>운영 피드백</h4><ul>{presentation.feedback.map((text,i)=><li key={i}>{text}</li>)}</ul><h4>해석 범위</h4><ul>{presentation.limitations.map((text,i)=><li key={i}>{text}</li>)}</ul></section>}{view==='report'&&<button type="button" onClick={()=>void save()} disabled={!!busy}>HTML 보고서 저장</button>}<HourlyPerformance key={displayed.reportId} slots={displayed.slots} selectedOnly={timeScope==='scheduled'}/>
    <details><summary>날짜별 수집 상태</summary><ul>{displayed.sources.map(source=><li key={source.date}>{source.date} · {source.status==='unavailable'?(source.reason==='history_not_collected'?'저장된 자료 없음':'수집 확인 불가'):source.status==='no_data'?'자료 없음':'응답 관측'}{source.storage==='history'?' · 저장 자료':source.storage==='live'?' · 이번 조회 자료':''}{source.observedAtMs===null?'':` · 확인 ${new Date(source.observedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}`}</li>)}</ul></details>
   </div>}
  </>}
 </section>;
}
