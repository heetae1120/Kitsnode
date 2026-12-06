'use client';
import {motion,useReducedMotion} from 'framer-motion';
import './starter-journey.css';

import {ArrowLeft,ArrowRight} from 'lucide-react';

const chapters=[
 ['얼마가 남는지 알았습니다.','이제 얼마나 팔아야 할까요?', '목표 판매량과 재고 소진 시점, 다음 발주 일정을 확인해 보세요.', '재고 일정 확인하기'],
 ['재고 계획은 세웠습니다.','이제 판매 목표를 확인할 차례입니다.', '목표 기간 동안 얼마나 판매해야 하는지 한눈에 확인합니다.', '판매 계획 확인하기'],
 ['계획대로,','실제로 팔 수 있을까요?', '내 상품을 찾는 고객이 얼마나 있는지 네이버 검색 데이터를 통해 살펴봅니다.', '검색 수요 확인하기'],
 ['고객은 상품을 찾고 있습니다.','어떻게 내 상품을 보여줄 수 있을까요?', '상품을 찾는 고객과 만나는 방법 중 하나인 검색광고에 대해 알아봅니다.'],
 ['광고비를 사용한다면,','얼마나 달라질까요?', '내 예산과 상품의 수익 구조를 기준으로 예상되는 비용과 결과를 확인합니다.', '광고비에 따른 결과 확인하기'],
 ['판매 전에 확인해야 할','숫자가 준비되었습니다.', '예상 이익, 판매 계획, 시장 수요, 광고비에 따른 수익 변화를 확인했습니다.', '전체 진단 결과 보기']
];
export function StarterTransition({step,next,back,skip,description,hasDemand}:{step:number;next?:()=>void;back?:()=>void;skip?:()=>void;description?:string;hasDemand?:boolean}){
 const [line,accent,sub,action]=chapters[step];
 const reduced=useReducedMotion();
 return <section className="sj-next" data-step={step}>
  <motion.h2 key={step} initial={reduced?false:{y:8}} whileInView={{y:0}} viewport={{once:true}}>{step===3&&!hasDemand?'검색 결과에서':line}<br/><em>{accent}</em></motion.h2>
  <p>{description??sub}</p>
  {next&&<nav aria-label="진단 단계 이동">
   {back&&<button type="button" className="mp-secondary" data-diagnosis-back onClick={back}><ArrowLeft size={18}/>{step===0?'비용 수정':'이전 결과'}</button>}
   <button type="button" className="mp-primary sj-go" onClick={next}>{action}<ArrowRight size={18}/></button>
   {skip&&<button type="button" className="sj-skip" onClick={skip}>광고 분석 건너뛰기</button>}
  </nav>}
 </section>;
}
