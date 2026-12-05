"use client";
import {reorderTimeline} from '@/lib/reorder-timeline';
import {useId} from 'react';
import {ArrowLeft,ArrowRight,Search} from 'lucide-react';
import '@/app/tools/advertising-diagnosis-intro.css';

export function AdvertisingReviewGuide({quantity,months,onContinue,onBack}:{quantity:number;months:number;onContinue:()=>void;onBack:()=>void}){
 const id=useId();
 const plan=reorderTimeline(quantity,months,0);
 const count=(n:number)=>n.toLocaleString('ko-KR',{maximumFractionDigits:1});
 return <section className="ds-ad-review-guide" aria-labelledby={id}>
  <header>
   <h2 id={id} tabIndex={-1}>계획은 세웠습니다.<br/><em>이제 고객을 만날 차례입니다.</em></h2>
   <p>목표한 기간 안에 상품을 판매하려면, 얼마나 많은 고객에게 도달해야 할까요?</p>
  </header>
  {plan&&<div className="ad-pace"><span>{months}개월 · {count(quantity)}개 판매 목표</span><strong>하루 평균 {count(plan.dailySales)}개</strong><small>주 평균 {count(plan.dailySales*7)}개 · 1개월은 30일 기준</small></div>}
  <dl>
   <div><dt>고객이 찾는 상품인가요?</dt><dd>상품과 관련된 검색어와 월간 검색 수요를 확인하세요.</dd></div>
   <div><dt>충분한 고객이 방문할 수 있나요?</dt><dd>구매 전환율에 따라 목표 주문 수에 필요한 방문량이 달라집니다.</dd></div>
   <div><dt>광고비를 써도 이익이 남나요?</dt><dd>클릭 비용으로 계산한 주문당 광고비와 상품의 공헌이익을 비교하세요.</dd></div>
  </dl>
  <p>목표 기간 안에 판매하는 것만큼 중요한 것은 이익을 남기는 것입니다.</p>
  <div className="ds-ad-intro-actions">
   <button type="button" className="mp-primary" onClick={onContinue}>내 상품의 광고 가능성 확인하기 <ArrowRight size={20}/></button>
   <button type="button" className="mp-secondary" data-diagnosis-back onClick={onBack}><ArrowLeft size={16}/>판매 계획으로 돌아가기</button>
  </div>
 </section>;
}

export function AdvertisingDiagnosisIntro({productName,onContinue,onBack}:{productName:string;onContinue:()=>void;onBack:()=>void}){
 const id=useId();
 const product=productName.trim()||'내 상품';
 return <section className="ds-ad-intro" aria-labelledby={id}>
  <div className="ds-search-world" aria-hidden="true">
   <div className="ds-search-window"><div className="ds-search-browser"><i/><i/><i/></div>
    <div className="ds-search-box"><b>N</b><div className="ds-search-typing">{[product,product+' 추천',product+' 후기'].map((query,index)=><span key={index} style={{animationDelay:index*4+'s'}}>{query}</span>)}</div><Search size={30}/></div>
    <div className="ds-search-results">{[0,1,2].map(index=><div className="ds-search-result" key={index} style={{animationDelay:index*.65+'s'}}><span className={'ds-search-thumb ds-search-thumb-'+index}/><div><span className="ds-search-ad-label">광고</span><b>{product}{index===1?' 추천':index===2?' 살펴보기':''}</b><i/><i/></div></div>)}</div>
   </div>
  </div>
  <div className="ds-ad-intro-copy">
   <h2 id={id} tabIndex={-1}>고객은 어떤 검색어로<br/><em>당신의 상품을 찾을까요?</em></h2>
   <p><strong>‘{product}’</strong> 관련 검색어, 검색량, 클릭당 비용(CPC)을 살펴보세요.</p>
   <div className="ds-ad-intro-actions"><button type="button" className="mp-primary" onClick={onContinue}>광고 키워드 진단하러 가기 <ArrowRight size={20}/></button><button type="button" className="mp-secondary" data-diagnosis-back onClick={onBack}><ArrowLeft size={16}/>광고 검토 기준으로 돌아가기</button></div>
  </div>
 </section>;
}
