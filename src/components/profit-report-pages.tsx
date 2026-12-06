"use client";
import {useRef,useState,type ReactNode} from 'react';
import {AdvertisingDiagnosisIntro,AdvertisingReviewGuide} from './advertising-diagnosis-intro';

type Props={
 profit?:number;
 quantity:number;
 productName:string;
 months:number;
 initialAdIntro?:boolean;
 onAdCheck:()=>void;
 introActions?:ReactNode;
 simulation?:(back:()=>void,finish:(spend?:number)=>void)=>ReactNode;
 overview:(showAdGuide:()=>void,skip:()=>void)=>ReactNode;
};

type ReportPage='overview'|'guide'|'intro'|'simulation'|'summary';
export function ProfitReportPages({profit,quantity,productName,months,initialAdIntro=false,onAdCheck,introActions,overview,simulation}:Props){
 const [page,setPage]=useState<ReportPage>(initialAdIntro?(simulation?'summary':'intro'):'overview');
 const [visited,setVisited]=useState(false);
 const [spend,setSpend]=useState<number>();
 function finish(amount?:number){setSpend(amount);showPage('summary');}
 const won=(value:number)=>Math.round(value).toLocaleString('ko-KR')+'원';
 const report=useRef<HTMLDivElement>(null);
 function showPage(next:ReportPage){
  if(next==='simulation')setVisited(true);
  setPage(next);
  requestAnimationFrame(()=>{
   const heading=report.current?.querySelector<HTMLElement>(':scope > section h2, :scope > div:not([hidden]) > section > h2');
   (heading??report.current)?.focus({preventScroll:true});
   report.current?.scrollIntoView({behavior:'instant',block:'start'});
  });
 }
 return <div className="mp-report-pages" ref={report} tabIndex={-1}>
  {simulation&&visited&&<div hidden={page!=='simulation'} inert={page!=='simulation'}>{simulation(()=>showPage('overview'),finish)}</div>}
  {page==='summary'&&<section className="sj sj-summary"><h2 tabIndex={-1}>판매 진단 결과</h2>
   <p>{productName} · {months}개월 · 목표 {quantity.toLocaleString('ko-KR')}개</p>
   {profit!==undefined&&<>
    <p>전량 판매 시 예상 이익 · 광고비 차감 전</p><strong className="sj-big" data-sign={Math.sign(profit)}>{won(profit)}</strong>
    {spend!==undefined&&<><p>광고비 {won(spend)} 반영 후 · 동일 판매량 가정</p><strong className="sj-big" data-sign={Math.sign(profit-spend)}>{won(profit-spend)}</strong><p>광고비 비교는 이 화면의 시뮬레이션입니다.</p></>}
   </>}{introActions}<div className="mp-actions"><button className="mp-secondary" data-diagnosis-back onClick={()=>showPage('overview')}>판매 계획으로 돌아가기</button><button className="mp-secondary" onClick={()=>showPage('simulation')}>광고비 시뮬레이션</button>{!simulation&&<button className="mp-primary" onClick={onAdCheck}>검색 키워드 및 CPC 확인하기 ↗</button>}</div></section>}
  {page==='guide' &&<AdvertisingReviewGuide quantity={quantity} months={months} onBack={()=>showPage('overview')} onContinue={()=>showPage('intro')}/>}
  {page==='intro'&&<>
   <AdvertisingDiagnosisIntro productName={productName} onBack={()=>showPage('guide')} onContinue={onAdCheck}/>
   {introActions}
  </>}
  <div hidden={page!=='overview'} inert={page!=='overview'}>{overview(()=>showPage(simulation?'simulation':'guide'),()=>finish())}</div>
 </div>;
}

