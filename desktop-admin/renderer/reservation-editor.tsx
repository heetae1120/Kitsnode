import type {WeeklyCatalog} from './weekly-catalog';
import {WeeklyReservation} from './weekly-reservation';
import {useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {reservationPeriod,reservationProductKey,reviewReservations,registerReservations,type ReservationDates,type ReservationProduct,type ReservationResult,type ReservationReview,type ReservationServices} from './batch-reservation';
import {OperatingProductPicker} from './operating-product-picker';
import type {PortfolioApi} from './registered-products';
import type {MonitoredProduct} from './product-advertising-monitor';

type Identity={actorId:string;sessionId:string};
const kst=32400000;
const labels={waiting:'미요청',saved:'설정 저장 · 예약 전',reserved:'예약 등록 완료',unconfirmed:'결과 확인 필요'};
const message=(error:unknown)=>error instanceof Error?error.message:'처리 결과를 확인하지 못했습니다.';
function initialDates():ReservationDates{
 const start=new Date(Math.ceil((Date.now()+kst+15*60000)/3600000)*3600000).toISOString();
 const end=new Date(Date.parse(start)+3600000).toISOString();
 return {startDate:start.slice(0,10),startTime:start.slice(11,16),endDate:end.slice(0,10),endTime:end.slice(11,16)};
}
const dateLabel=(at:number)=>new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(at);

export function ReservationEditor({identity,connectionId,initialTargets,portfolio,services,onProducts,onEditSettings,advanced,management,profileReader,catalog,renderBoard}:{renderBoard?:(back:()=>void)=>ReactNode;identity:Identity;connectionId:string;initialTargets:ReservationProduct[];portfolio?:PortfolioApi;services?:ReservationServices;onProducts:()=>void;onEditSettings?:(target:MonitoredProduct)=>void;advanced?:ReactNode;management?:ReactNode;profileReader?:ReservationServices["profiles"];catalog?:WeeklyCatalog}){
 if(management)return <WeeklyReservation {...{identity,connectionId,initialTargets,portfolio,services,onEditSettings,advanced,management,profileReader,catalog,renderBoard}}/>;
 return <StandaloneReservation {...{identity,connectionId,initialTargets,portfolio,services,onProducts,onEditSettings,advanced}}/>;
}
function StandaloneReservation({identity,connectionId,initialTargets,portfolio,services,onProducts,onEditSettings,advanced}:Parameters<typeof ReservationEditor>[0]){
 const [targets,setTargets]=useState(initialTargets),[dates,setDates]=useState(initialDates),[review,setReview]=useState<ReservationReview|null>(null),[results,setResults]=useState<ReservationResult[]>([]);
 const [busy,setBusy]=useState(false),[mode,setMode]=useState<'dates'|'advanced'>('dates'),[status,setStatus]=useState('');
 const live=useRef(true),pending=useRef(false);
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 let period:ReturnType<typeof reservationPeriod>|null=null;
 try{period=reservationPeriod(dates);}catch{/* Show validation when the user requests review. */}
 const setDate=(field:keyof ReservationDates,value:string)=>{setDates(old=>({...old,[field]:value}));setReview(null);setStatus('');};
 const nextDay=()=>{const start=Date.parse(dates.startDate+'T00:00:00Z');if(Number.isFinite(start))setDate('endDate',new Date(start+86400000).toISOString().slice(0,10));};
 function choose(product:ReservationProduct){if(targets.length) setMode('dates');if(!targets.some(item=>reservationProductKey(item)===reservationProductKey(product)))setTargets(old=>[...old,product]);setReview(null);setStatus('');}
 async function run(action:()=>Promise<void>){if(pending.current)return;pending.current=true;setBusy(true);setStatus('');try{await action();}catch(error){if(live.current)setStatus(message(error));}finally{pending.current=false;if(live.current)setBusy(false);}}
 function prepare(event:FormEvent){event.preventDefault();if(!services)return;void run(async()=>{setResults([]);const value=await reviewReservations({identity,connectionId,products:targets,period:reservationPeriod(dates),services,current:()=>live.current});if(live.current)setReview(value);});}
 function confirm(){if(!services||!review)return;void run(async()=>{const plan=review;setReview(null);const values=await registerReservations({identity,review:plan,services,current:()=>live.current,progress:text=>{if(live.current)setStatus(text);},results:value=>{if(live.current)setResults(value);}});if(live.current)setStatus(values.filter(r=>r.status==='reserved').length+'개 상품의 예약 등록을 확인했습니다.');});}
 const primary=targets[0];
 return <section className="attached-reservation" aria-label="예약 편집">
  <section className="board-card reservation-targets"><header className="board-card-heading"><div><h3>같은 시간에 예약할 상품</h3><p>선택한 {targets.length}개 상품에 같은 시작·종료 시각을 적용합니다.</p></div><button type="button" disabled={busy} onClick={onProducts}>상품 등록·관리</button></header>
   <fieldset disabled={busy}><OperatingProductPicker identity={identity} connectionId={connectionId} api={portfolio} selected={null} onChoose={choose} onFind={onProducts}/></fieldset>
   {targets.length>0&&<ul>{targets.map(t=><li key={reservationProductKey(t)}><span>{t.productName??'선택 상품'}<small>{t.campaignName} {t.groupName}</small></span><button type="button" aria-label={(t.productName??'상품')+' 선택 해제'} disabled={busy} onClick={()=>{setTargets(old=>old.filter(p=>reservationProductKey(p)!==reservationProductKey(t)));setReview(null);}}>선택 해제</button></li>)}</ul>}
  </section>
  <div className="reservation-modes" role="group" aria-label="예약 방식"><button type="button" disabled={busy} aria-pressed={mode==='dates'} onClick={()=>setMode('dates')}>날짜·시각 직접 입력</button>{advanced&&targets.length<=1&&<button type="button" disabled={busy} aria-pressed={mode==='advanced'} onClick={()=>setMode('advanced')}>반복·개별 설정</button>}</div>
  {mode==='advanced'?advanced:<>
   <div className="attached-bid-editor">
    <form className="board-card reservation-date-form" onSubmit={prepare} noValidate><header className="attached-bid-heading"><h3>시작·종료 직접 입력</h3><p>시작과 종료 날짜를 각각 지정하세요. 자정을 넘어도 한 번에 예약합니다.</p></header>
     <fieldset disabled={busy||!!review}>
      <div className="reservation-date-row"><strong>시작</strong><label>시작 날짜<input type="date" value={dates.startDate} onChange={event=>setDate('startDate',event.target.value)} required/></label><label>시작 시각<input type="time" value={dates.startTime} onChange={event=>setDate('startTime',event.target.value)} required/></label></div>
      <div className="reservation-date-row"><strong>종료</strong><label>종료 날짜<input type="date" min={dates.startDate} value={dates.endDate} onChange={event=>setDate('endDate',event.target.value)} required/></label><label>종료 시각<input type="time" value={dates.endTime} onChange={event=>setDate('endTime',event.target.value)} required/></label></div>
      <button type="button" onClick={nextDay} disabled={!dates.startDate}>시작일 다음 날로 종료일 설정</button>
     </fieldset>
     <div className="attached-bid-actions"><button type="submit" className="board-primary" disabled={busy||!!review||!services||targets.length===0}>{busy?'확인 중…':'예약 내용 확인'}</button></div>
     {!services&&<p role="status">예약에 필요한 프로그램 연결을 확인하고 있습니다.</p>}
    </form>
    <aside className="board-card reservation-preview" aria-label="예약 미리보기"><header className="attached-bid-heading"><h3>예약 미리보기</h3><p>한국 시간 · {targets.length}개 상품</p></header>
     {period?<dl><div><dt>시작</dt><dd>{dateLabel(period.startsAt)}</dd></div><div><dt>종료</dt><dd>{dateLabel(period.endsAt)}</dd></div><div><dt>운영 시간</dt><dd>{Math.floor((period.endsAt-period.startsAt)/3600000)}시간 {Math.round((period.endsAt-period.startsAt)/60000)%60}분</dd></div></dl>:<p>시작과 종료 날짜·시각을 확인하세요.</p>}
     {period&&dates.startDate!==dates.endDate&&<p className="bid-preparation-note">자정을 넘겨 이어지는 한 번의 예약입니다.</p>}
     <div className="bid-preparation-note"><strong>종료 동작</strong><p>광고와 자동입찰 중지</p></div>
    </aside>
   </div>
   {review&&<section className="board-card reservation-review" aria-label="예약 등록 최종 확인"><div className="board-card-heading"><div><h3>{review.targets.length}개 상품 예약 등록</h3><p>{dateLabel(review.period.startsAt)} → {dateLabel(review.period.endsAt)}</p></div></div>
    <ul>{review.targets.map(({product,profile,data})=><li key={reservationProductKey(product)}><strong>{product.productName??'선택 상품'}</strong> · {profile.representativeKeyword} · PC {[...new Set(data.settings.windows.map(w=>w.pcRank))].join('·')}위</li>)}</ul>
    {review.cohorts.some(c=>c.preview.groups.some(g=>g.add.length||g.remove.length))&&<details><summary>교차 제외 검색어 변경 확인</summary>{review.cohorts.flatMap(c=>c.preview.groups.filter(g=>g.add.length||g.remove.length).map(g=><p key={g.groupId}>{g.profileName} · 추가 {g.add.map(r=>r.keyword).join(', ')||'없음'} · 제거 {g.remove.map(r=>r.keyword).join(', ')||'없음'}</p>))}</details>}
    <p>확인 즉시 광고그룹과 소재를 켜고, 시작 시각에 캠페인을 켜고 자동입찰을 시작합니다.</p>
    <div className="attached-bid-actions"><button type="button" disabled={busy} onClick={()=>setReview(null)}>취소</button><button type="button" className="board-primary" disabled={busy} onClick={confirm}>예약 {review.targets.length}개 등록</button></div>
   </section>}
   {(status||results.length>0)&&<section className="board-card reservation-results" aria-label="상품별 예약 결과"><h3>예약 결과</h3><p role="status" aria-live="polite">{status}</p>{results.length>0&&<ul>{results.map(r=><li key={reservationProductKey(r.product)}>{r.product.productName??'선택 상품'} · <strong>{labels[r.status]}</strong></li>)}</ul>}{!busy&&status&&primary&&onEditSettings&&<button type="button" onClick={()=>onEditSettings(primary)}>상품 입찰 설정 열기</button>}</section>}
  </>}
 </section>;
}
