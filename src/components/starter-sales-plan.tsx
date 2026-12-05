'use client';
import {useState} from 'react';
import {simulateAds,type AdPlan} from '@/lib/ad-simulation';
import {KeywordBudgetReport} from './keyword-budget-report';
import './starter-sales-plan.css';

const format=(n:number)=>n.toLocaleString('ko-KR',{maximumFractionDigits:2});
const won=(n:number)=>(Math.round(n)||0).toLocaleString('ko-KR')+'원';

export function StarterSalesGraph({months,quantity,profit}:{months:number;quantity:number;profit:number}){
 return <section className="starter-plan" id="report-budget">
  <h2>{months}개월 동안<br/>{format(quantity)}개를 판매한다면.</h2>
  <p>전량 판매 시 예상 이익<strong className="starter-total">{won(profit)}</strong><small>광고비 차감 전 · 전량 판매 가정</small></p>
  <figure className="starter-chart" aria-label={months+'개월 동안 누적 목표 판매량 0개에서 '+quantity+'개까지 균등 증가'}>
   <figcaption>누적 목표 판매량</figcaption>
   <div className="starter-axis-y"><b>{format(quantity)}개</b><span>0개</span></div>
   <div className="starter-chart-area"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <path d="M0 100L100 0V100Z" fill="currentColor" opacity=".12"/>
    <path className="starter-plan-line" d="M0 100L100 0" fill="none" stroke="currentColor" strokeWidth="3" vectorEffect="non-scaling-stroke"/>
   </svg><i/><i/></div>
   <div className="starter-axis-x"><span>판매 시작</span><b>{months}개월</b></div>
  </figure>
  <small>*목표 판매량을 기간별로 균등 배분한 판매 계획입니다.</small>
 </section>;
}

type ControlProps={label:string;help:string;unit:string;value:string;max:number;step:number;change:(v:string)=>void};
function Control({label,help,unit,value,max,step,change}:ControlProps){
 return <div className="starter-control"><label>{label} ({unit})<input type="number" min="0" max={unit==='%'?100:undefined} step="any" value={value} onChange={e=>change(e.target.value)}/></label>
  <input type="range" aria-label={label+' 슬라이더'} min="0" max={max} step={step} value={Number(value)} onChange={e=>change(e.target.value)}/><small>{help}</small></div>;
}

export function StarterAdSimulation({name,plan,onBack,onFinish}:{name:string;plan:AdPlan;onBack:()=>void;onFinish:()=>void}){
 const [cpc,setCpc]=useState('300'),[rate,setRate]=useState('2'),[share,setShare]=useState('0'),[units,setUnits]=useState('1');
 const [source,setSource]=useState('예시 CPC'),[keywords,setKeywords]=useState(false),[compare,setCompare]=useState(false);
 const calculated=simulateAds(plan,Number(cpc),Number(rate),share===''?NaN:Number(share),Number(units));
 const bars=calculated?[{label:'광고비 차감 전',value:plan.profit},{label:'광고비 차감액',value:-calculated.spend},{label:'광고비 차감 후',value:calculated.totalProfit}]:[];
 const low=Math.min(0,...bars.map(b=>b.value)),high=Math.max(0,...bars.map(b=>b.value));
 const scale=100/(high-low||1);
 return <section className="starter-sim">
  <h2 tabIndex={-1}>광고비를 사용한다면,<br/>예상 이익은 어떻게 달라질까요?</h2>
  <p>동일한 판매 목표를 기준으로 광고 조건에 따른 비용과 예상 이익의 변화를 확인해 보세요.</p>
  <p className="starter-recap"><strong>{name}</strong> · 판매가 {won(plan.price)} · {plan.months}개월 · {format(plan.quantity)}개<br/>광고비 차감 전 예상 이익 {won(plan.profit)}</p>
  <div className="starter-controls">
   <Control label="클릭당 광고비" unit="원" value={cpc} max={Math.max(5000,Number(cpc))} step={10} change={v=>{setCpc(v);setSource('직접 입력');}} help={'광고 클릭 한 번의 예상 비용 · '+source}/>
   <Control label="구매 전환율" unit="%" value={rate} max={100} step={0.1} change={setRate} help="클릭 중 구매로 이어지는 비율입니다. 입력값은 비교용 가정입니다."/>
   <Control label="전체 판매량 중 광고 판매 비중" unit="%" value={share} max={100} step={1} change={setShare} help="전체 목표 수량 중 광고를 통해 판매한다고 가정하는 비율입니다."/>
  </div>
  <details><summary>상세 설정 · 주문당 {units||'—'}개 구매 가정</summary><label>주문당 평균 구매 수량<input type="number" min="1" step="any" value={units} onChange={e=>setUnits(e.target.value)}/></label></details>
  <button className="mp-secondary" aria-expanded={keywords} onClick={()=>setKeywords(!keywords)}>검색 키워드 및 CPC 확인하기 ↗</button>
  {keywords&&<KeywordBudgetReport productName={name} keywordOnly onUseCpc={row=>{setCpc(String(row.cpc));setSource(row.keyword+' 관련 광고 평균 · 2026년 10월');setKeywords(false);}}/>}
  {calculated?<div className="starter-sim-result">
   <h3>{calculated.sales===0?'광고 미집행 조건':'광고비 반영 후 예상 이익'}</h3><strong className="starter-total">{won(calculated.totalProfit)}</strong>
   <p>{calculated.sales===0?'광고비를 사용하지 않는 조건입니다. 기존 판매 계획의 예상 이익이 유지됩니다.':'광고 미집행 대비 '+won(calculated.spend)+' 감소'}</p>
   {calculated.sales>0&&<p>{calculated.totalProfit>0?'현재 설정한 광고 조건에서는 광고비 차감 후 '+won(calculated.totalProfit)+'의 이익이 예상됩니다.':calculated.totalProfit===0?'현재 설정한 광고 조건에서는 예상 이익과 광고비가 동일합니다.':'현재 설정한 광고 조건에서는 광고비가 기존 예상 이익을 초과합니다.'}</p>}
   <figure aria-label="광고비 차감 전후 예상 이익 비교">{bars.map(({label,value})=><div className="starter-bar" key={label}><span>{label}</span><b>{won(value)}</b><div><i style={{left:(Math.min(value,0)-low)*scale+'%',width:Math.abs(value)*scale+'%'}} data-negative={value<0}/><em style={{left:-low*scale+'%'}}/></div></div>)}</figure>
   <dl>{[['광고 판매 목표',format(calculated.sales)+'개'],['광고 외 판매 목표',format(plan.quantity-calculated.sales)+'개'],['필요 광고 클릭',format(calculated.clicks)+'회'],['주문당 광고비',calculated.cpa===null?'해당 없음':won(calculated.cpa)],['상품당 광고비',won(calculated.unitCost)],['하루 평균 광고비',won(calculated.daily)],['전체 예상 광고비',won(calculated.spend)]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
   <button className="mp-secondary" aria-expanded={compare} onClick={()=>setCompare(!compare)}>광고 미집행 조건과 비교하기</button>
   {compare&&<p>동일 수량 {format(plan.quantity)}개 기준 · 미집행 {won(plan.profit)} / 현재 조건 {won(calculated.totalProfit)}</p>}
  </div>:<p role="status">계산할 수 없습니다. 광고 판매 비중이 양수이면 CPC와 전환율은 0보다 커야 합니다. 비율은 0~100%, 주문당 수량은 1개 이상으로 입력해 주세요.</p>}
  <small>설정한 조건에 따른 시뮬레이션입니다. 실제 판매량과 광고 성과는 달라질 수 있으며, 광고 미집행 시에도 목표 판매량을 보장하지 않습니다. 일평균은 1개월을 30일로 계산합니다.</small>
  <nav className="mp-actions"><button className="mp-secondary" data-diagnosis-back onClick={onBack}>← 판매 계획</button><button className="mp-primary" onClick={onFinish}>진단 결과 확인하기 →</button></nav>
 </section>;
}
