'use client';

import {useEffect, useRef, useState} from 'react';

type Identity={actorId:string;sessionId:string;connectionId:string;contextId:string};
type Ready=Identity&{status:'ready';productId:string;loadId:string;serverNowMs:number;dayKst:string;budgetWon:number|null;running:boolean;stopReason:'budget'|'manual'|'unknown'|null;stoppedOn:string|null;dataStatus:'current'|'stale'|'unavailable';spendWon:number|null;asOfMs:number|null;observedAtMs:number|null};
type Props=Identity&{enabled?:boolean;productId:string;productName:string;latestLoadId:string;view:Ready|{status:'loading'|'unavailable'};clock?:()=>number};
const systemClock=()=>Date.now();
const staleAfterMs=10*60*1000;
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const product=(x:unknown):x is string=>typeof x==='string'&&/^nad-[A-Za-z0-9-]{1,100}$/.test(x);
const text=(x:unknown):x is string=>typeof x==='string'&&x.trim().length>0&&x.length<=120&&!/[\u0000-\u001f\u007f]/.test(x);
const amount=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<=1_000_000_000;
const time=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000-32400000;
const day=(x:number)=>new Date(x+32400000).toISOString().slice(0,10);
const date=(x:unknown):x is string=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(`${x}T00:00:00Z`))&&new Date(`${x}T00:00:00Z`).toISOString().slice(0,10)===x;
const won=(x:number|null)=>x===null?'확인 불가':`${new Intl.NumberFormat('ko-KR').format(x)}원`;
const at=(x:number|null)=>x===null?'확인 불가':new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'short'}).format(new Date(x));

/** Candidate projection: the trusted host must independently authorize and
 * refresh the snapshot for this exact context and pass its latest request ID.
 * The local clock only hides or warns about possibly old data; it cannot
 * authorize bids or replace server-side budget decisions. This component neither starts
 * nor stops bids and provides no restart callback. */
export function AutobidProductBudgetStatus({enabled=false,clock=systemClock,...props}:Props){
 const [,refresh]=useState(0);
 const now=clock();
 // Once the observed wall clock moves backwards, keep this response hidden
 // until the trusted host supplies a different request ID.
 const clockState=useRef({loadId:props.latestLoadId,max:now,invalid:false});
 if(clockState.current.loadId!==props.latestLoadId)clockState.current={loadId:props.latestLoadId,max:now,invalid:false};
 else if(!time(now)||!time(clockState.current.max)||now<clockState.current.max)clockState.current.invalid=true;
 else clockState.current.max=now;
 // Re-render at the next KST midnight or stale threshold, and periodically
 // detect clock adjustments. This is display-only and grants no authority.
 useEffect(()=>{
  let delay=30000;
  if(time(now)){
   delay=Math.min(delay,86400000-((now+32400000)%86400000));
   if(props.view.status==='ready'&&props.view.dataStatus==='current'&&time(props.view.asOfMs)){
    const untilStale=props.view.asOfMs+staleAfterMs+1-now;
    if(untilStale>0)delay=Math.min(delay,untilStale);
   }
  }
  const timer=setTimeout(()=>refresh(n=>n+1),Math.max(1,delay));
  return ()=>clearTimeout(timer);
 });
 if(!enabled||![props.actorId,props.sessionId,props.connectionId,props.contextId].every(uuid)||!product(props.productId)||!text(props.productName)||!uuid(props.latestLoadId))return null;
 const v=props.view;
 if(!v||v.status==='loading')return <p role="status">상품 예산 상태를 불러오는 중입니다.</p>;
 if(v.status!=='ready'||v.actorId!==props.actorId||v.sessionId!==props.sessionId||v.connectionId!==props.connectionId||v.contextId!==props.contextId||v.productId!==props.productId||v.loadId!==props.latestLoadId||clockState.current.invalid||!time(now)||!time(v.serverNowMs)||now<v.serverNowMs||day(now)!==v.dayKst||!date(v.dayKst)||day(v.serverNowMs)!==v.dayKst||!(v.budgetWon===null||amount(v.budgetWon))||typeof v.running!=='boolean'||![null,'budget','manual','unknown'].includes(v.stopReason)||!(v.stoppedOn===null||date(v.stoppedOn)&&v.stoppedOn<=v.dayKst)||v.running&&v.stopReason!==null||v.stopReason==='budget'&&(!v.stoppedOn||v.running)||!['current','stale','unavailable'].includes(v.dataStatus))return <p role="status">상품 예산 상태를 확인하지 못했습니다. 다시 불러와 주세요.</p>;
 const available=v.dataStatus!=='unavailable';
 if(available?(!amount(v.spendWon)||!time(v.asOfMs)||!time(v.observedAtMs)||v.asOfMs>v.observedAtMs||v.observedAtMs>v.serverNowMs||day(v.asOfMs)!==v.dayKst):(v.spendWon!==null||!(v.asOfMs===null||time(v.asOfMs)&&v.asOfMs<=v.serverNowMs)||v.observedAtMs!==null))return <p role="status">상품 예산 상태를 확인하지 못했습니다. 다시 불러와 주세요.</p>;
 const stale=v.dataStatus==='stale'||v.dataStatus==='current'&&v.asOfMs!==null&&now-v.asOfMs>staleAfterMs;
 const reached=v.budgetWon!==null&&(v.budgetWon===0||v.spendWon!==null&&v.spendWon>=v.budgetWon);
 return <section aria-label="상품별 일일 예산 상태">
  <h2>상품별 일일 예산 상태</h2><p>{props.productName}</p><p>예산 상태 검토 화면입니다. 실제 예산 중지와 재시작은 연결되지 않았습니다.</p>
  <dl><div><dt>기준일</dt><dd>{v.dayKst} (한국 시간)</dd></div><div><dt>일일 예산</dt><dd>{v.budgetWon===null?'설정되지 않음':won(v.budgetWon)}</dd></div><div><dt>오늘 마지막 확인 광고비</dt><dd>{won(v.spendWon)}</dd></div><div><dt>비용 반영 기준 시각</dt><dd>{at(v.asOfMs)}{v.asOfMs!==null?' (한국 시간)':''}</dd></div><div><dt>광고비 조회 시각</dt><dd>{at(v.observedAtMs)}{v.observedAtMs!==null?' (한국 시간)':''}</dd></div><div><dt>상태 서버 조회 시각</dt><dd>{at(v.serverNowMs)} (한국 시간)</dd></div><div><dt>상태 조회 후 화면 기준 경과</dt><dd>약 {Math.floor((now-v.serverNowMs)/60000)}분</dd></div></dl>
  {stale&&<p role="status">광고비가 지연되었거나 마지막 비용 기준 시각부터 화면 시계상 10분이 지났습니다. 오늘의 마지막 확인 비용을 기준으로 사용할 예정이며 실제 비용은 더 클 수 있습니다. 10분은 화면 경과 기준이며 네이버의 집계 지연 시간이 아닙니다. 최신 상태를 다시 조회해 주세요.</p>}
  {v.dataStatus==='unavailable'&&<p role="status">오늘 확인된 광고비가 없어 상태 확인이 필요합니다. 이전 날짜의 수치는 오늘 광고비로 사용하지 않습니다.</p>}
  {v.dataStatus==='current'&&!stale&&<p>확인된 광고비도 실제 집행보다 늦게 반영될 수 있습니다.</p>}
  {v.stopReason==='budget'?<><p role="status">서버 조회 시 예산 도달로 중지된 상태로 기록되었습니다. {v.stoppedOn===v.dayKst?'다음 날':'다음 날 이후'} 관리자가 확인한 뒤 수동으로 재시작하며 자동 재시작하지 않습니다.</p><button type="button" disabled>수동 재시작 준비 중</button></>:<p>서버 조회 시 기록된 실행 상태: {v.running?'실행 중':v.stopReason==='manual'?'관리자 중지':'중지 또는 확인 필요'}</p>}
  {v.running&&reached&&<p role="alert">확인된 비용이 예산에 도달했지만 중지가 기록되지 않았습니다. 상태 확인이 필요합니다.</p>}
  <p>상태는 위 서버 조회 시점의 기록입니다. 현재 상태는 다시 조회해 확인해 주세요.</p><p>일일 예산은 클릭당 최대 입찰가와 별개이며, 통계 지연으로 실제 광고비가 예산을 초과할 수 있습니다.</p>
 </section>;
}
