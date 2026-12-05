'use client';
import {StarterMarketJourney} from './starter-market-journey';
import './starter-sales-plan.css';

const format=(n:number)=>n.toLocaleString('ko-KR',{maximumFractionDigits:2});
const won=(n:number)=>(Math.round(n)||0).toLocaleString('ko-KR')+'원';

export function StarterSalesGraph({months,quantity,profit}:{months:number;quantity:number;profit:number}){
 const days=months*30;
 const count=months<=3?4:Math.min(months,6);
 const milestones=Array.from({length:count},(_,i)=>{
  const day=Math.round(days*(i+1)/count);
  return {day,quantity:Math.round(quantity*day/days)};
 });
 return <section className="starter-plan" id="report-budget">
  <h2>{months}개월 동안<br/>{format(quantity)}개를 판매한다면.</h2>
  <p>전량 판매 시 예상 이익<strong className="starter-total">{won(profit)}</strong><small>광고비 차감 전 · 전량 판매 가정</small></p>
  <div className="plan-averages">{[['하루',quantity/days],['주간',quantity*7/days],['월간',quantity/months]].map(([label,value])=><div key={label}>{label} 평균 목표<strong>{format(Number(value))}개</strong></div>)}</div>
  <figure className="milestones"><figcaption>누적 목표 판매량 · 1개월은 30일 기준</figcaption>
  <div className="milestone-plot"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points={['0,100',...milestones.map(m=>m.day/days*100+','+(100-m.quantity/quantity*100))].join(' ')} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"/></svg>
  {milestones.map((m,i)=><div className="milestone" key={m.day} style={{left:m.day/days*100+'%',height:m.quantity/quantity*100+'%',animationDelay:i*.09+'s'}}><b>{format(m.quantity)}개</b><i/><small>{m.day===days?months+'개월':m.day+'일'}</small></div>)}<span>시작 · 0개</span></div></figure>
  <small>목표 판매량을 기간별로 배분한 판매 계획입니다. 실제 판매량은 시장 상황에 따라 달라질 수 있습니다.</small>
  <h3>그런데, 실제로 이렇게 팔 수 있을까요?</h3><p>이제 내 상품을 찾는 사람이 얼마나 있는지 확인해 볼 차례입니다.</p>
 </section>;
}

export const StarterAdSimulation=StarterMarketJourney;
