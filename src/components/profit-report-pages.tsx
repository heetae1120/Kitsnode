"use client";
import {useRef,useState,type ReactNode} from 'react';
import {AdvertisingDiagnosisIntro,AdvertisingReviewGuide} from './advertising-diagnosis-intro';

type Props={
 complete?:(evidence?:import('@/lib/starter-document').Evidence)=>void;
 summary?:(back:()=>void,market:(search?:boolean)=>void)=>ReactNode;
 quantity:number;
 productName:string;
 months:number;
 initialAdIntro?:boolean;
 onAdCheck:()=>void;
 introActions?:ReactNode;
 simulation?:(back:()=>void,finish:(evidence?:import("@/lib/starter-document").Evidence)=>void,searchRequest:number)=>ReactNode;
 overview:(showAdGuide:()=>void,skip:()=>void)=>ReactNode;
};

type ReportPage='overview'|'guide'|'intro'|'simulation'|'summary';
export function ProfitReportPages({complete,summary,quantity,productName,months,initialAdIntro=false,onAdCheck,introActions,overview,simulation}:Props){
 const [page,setPage]=useState<ReportPage>(initialAdIntro?(simulation?'summary':'intro'):'overview');
 const [searchRequest,setSearchRequest]=useState(0);
 const [visited,setVisited]=useState(false);
 function finish(data?:import('@/lib/starter-document').Evidence){complete?.(data);showPage('summary');}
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
  {simulation&&visited&&<div hidden={page!=='simulation'} inert={page!=='simulation'}>{simulation(()=>showPage('overview'),finish,searchRequest)}</div>}
  {page==='summary'&&(summary?.(()=>showPage('overview'),search=>{if(search)setSearchRequest(n=>n+1);showPage('simulation');})??introActions)}
  {page==='guide' &&<AdvertisingReviewGuide quantity={quantity} months={months} onBack={()=>showPage('overview')} onContinue={()=>showPage('intro')}/>}
  {page==='intro'&&<>
   <AdvertisingDiagnosisIntro productName={productName} onBack={()=>showPage('guide')} onContinue={onAdCheck}/>
   {introActions}
  </>}
  <div hidden={page!=='overview'} inert={page!=='overview'}>{overview(()=>showPage(simulation?'simulation':'guide'),()=>finish())}</div>
 </div>;
}

