'use client';
import {motion,useReducedMotion} from 'framer-motion';
import './starter-journey.css';

const chapters=[
 ['얼마가 남는지 알았습니다.','이제 얼마나 팔아야 할까요?', '재고를 모두 판매하기 위해 필요한 판매량과 재발주 시점을 확인합니다.', '재고 일정 확인하기'],
 ['목표 기간 안에 팔려면,','매달 얼마나 팔아야 할까요?', '목표 판매 기간을 기준으로 상품의 판매 계획을 그려봅니다.', '판매 계획 확인하기'],
 ['계획대로,','팔 수 있을까요?', '내 상품을 찾는 고객은 얼마나 되는지, 시장의 검색 데이터부터 확인합니다.', '시장의 수요 확인하기'],
 ['상품을 찾는 고객과','내 상품이 만나는 방법.', '네이버 검색 결과에서 상품이 노출되는 방식과 검색광고에 대해 알아봅니다.'],
 ['광고비를 사용하면,','얼마나 달라질까요?', '내 상품의 판매 조건과 예산을 기준으로 예상 광고비와 수익의 변화를 확인합니다.', '광고비에 따른 결과 확인하기'],
 ['당신의 첫 판매를 위한','숫자가 준비되었습니다.', '상품의 예상 이익부터 판매 계획, 시장 수요와 광고비까지 확인했습니다.', '전체 진단 결과 보기']
];
export function StarterTransition({step,next,back,skip,description}:{step:number;next?:()=>void;back?:()=>void;skip?:()=>void;description?:string}){
 const [line,accent,sub,action]=chapters[step];
 const reduced=useReducedMotion();
 return <footer className="sj-next" data-step={step}>
  <motion.h2 key={step} initial={reduced?false:{y:12}} whileInView={{y:0}} viewport={{once:true}}>{line}<br/><em>{accent}</em></motion.h2>
  <p>{description??sub}</p>
  {next&&<button type="button" className="sj-go" onClick={next}>{action} <span>→</span></button>}
  {back&&<nav><button type="button" data-diagnosis-back onClick={back}>← {step===0?'비용 수정':'이전 결과'}</button>{skip&&<button type="button" onClick={skip}>광고 분석 건너뛰기</button>}</nav>}
 </footer>;
}
