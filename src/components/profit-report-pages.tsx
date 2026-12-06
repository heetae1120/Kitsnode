"use client";
import {useRef,useState,type ReactNode} from 'react';
import {AdvertisingDiagnosisIntro,AdvertisingReviewGuide} from './advertising-diagnosis-intro';

type Props={
 quantity:number;
 productName:string;
 months:number;
 initialAdIntro?:boolean;
 onAdCheck:()=>void;
 introActions?:ReactNode;
 simulation?:(back:()=>void,finish:()=>void)=>ReactNode;
 overview:(showAdGuide:()=>void,skip:()=>void)=>ReactNode;
};

type ReportPage='overview'|'guide'|'intro'|'simulation'|'summary';
export function ProfitReportPages({quantity,productName,months,initialAdIntro=false,onAdCheck,introActions,overview,simulation}:Props){
 const [page,setPage]=useState<ReportPage>(initialAdIntro?(simulation?'summary':'intro'):'overview');
 const [visited,setVisited]=useState(false);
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
  {simulation&&visited&&<div hidden={page!=='simulation'} inert={page!=='simulation'}>{simulation(()=>showPage('overview'),()=>showPage('summary'))}</div>}
  {page==='summary'&&<section><h2 tabIndex={-1}>판매 진단 결과</h2>{introActions}<div className="mp-actions"><button className="mp-secondary" data-diagnosis-back onClick={()=>showPage('overview')}>판매 계획으로 돌아가기</button><button className="mp-secondary" onClick={()=>showPage('simulation')}>광고비 시뮬레이션</button>{!simulation&&<button className="mp-primary" onClick={onAdCheck}>검색 키워드 및 CPC 확인하기 ↗</button>}</div></section>}
  {page==='guide' &&<AdvertisingReviewGuide quantity={quantity} months={months} onBack={()=>showPage('overview')} onContinue={()=>showPage('intro')}/>}
  {page==='intro'&&<>
   <AdvertisingDiagnosisIntro productName={productName} onBack={()=>showPage('guide')} onContinue={onAdCheck}/>
   {introActions}
  </>}
  <div hidden={page!=='overview'} inert={page!=='overview'}>{overview(()=>showPage(simulation?'simulation':'guide'),()=>showPage('summary'))}</div>
 </div>;
}

