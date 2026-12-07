'use client';
import {useState,type ReactNode} from 'react';
import {waterfall,scenario,won,pct,count,koreanAmount,ceilCount,type Profitability,type GrowthTarget,type GrowthGap,type ScenarioKind} from '@/lib/player/analysis';
import {Transition,Metric,CountUp} from './player-ui';

/** Waterfall from sales to the entered-cost profit. Unknown cost groups are marked, not zeroed. */
export function Waterfall({p,compact}:{p:Profitability;compact?:boolean}){
 const steps=waterfall(p);
 const lo=Math.min(0,...steps.map(s=>Math.min(s.from,s.to))),hi=Math.max(...steps.map(s=>Math.max(s.from,s.to)),1);
 const span=hi-lo||1;
 const x=(v:number)=>(v-lo)/span*100;
 return <figure className="pl-waterfall" data-compact={compact||undefined}>
  <figcaption>월평균 매출에서 비용을 차례로 뺀 구조</figcaption>
  {steps.map(s=><div key={s.label} className="pl-wf-row" data-kind={s.kind} data-loss={s.kind==='result'&&s.to<0||undefined} data-unknown={s.unknown||undefined}>
   <span className="pl-wf-label">{s.label}</span>
   <span className="pl-wf-track" aria-hidden="true">{!s.unknown&&<i style={{left:x(Math.min(s.from,s.to))+'%',width:Math.max(.4,Math.abs(s.to-s.from)/span*100)+'%'}}/>}{lo<0&&<em style={{left:x(0)+'%'}}/>}</span>
   <b className="pl-wf-value">{s.unknown?'미확인':s.kind==='cost'?'−'+won(-s.value):won(s.value)}</b>
  </div>)}
 </figure>;
}

export function PlayerProfit({p,onNext,onBack}:{p:Profitability;onNext:()=>void;onBack:()=>void}){
 const scope=p.partial?'입력 비용 기준 ':'';
 return <section className="pl-stage pl-profit" aria-labelledby="pl-profit-title">
  <p className="pl-eyebrow">STEP 04 · PROFITABILITY</p>
  <h1 id="pl-profit-title" tabIndex={-1} className="pl-display"><span>매출은 발생하고 있습니다.</span><span>실제로 얼마를 남기고 있나요?</span></h1>
  <dl className="pl-metrics">
   <Metric label={`${scope}월평균 이익`} big value={<CountUp value={p.profit} format={won}/>} tone={p.profit<0?'neg':'pos'} note={koreanAmount(p.profit)}/>
   <Metric label={`${scope}이익률`} value={p.profitRate===null?'—':pct(p.profitRate)} tone={p.profit<0?'neg':undefined}/>
   <Metric label="월평균 매출" value={won(p.sales)}/>
   <Metric label={p.partial?'확인된 월평균 총비용':'월평균 총비용'} value={won(p.knownCosts)}/>
  </dl>
  <Waterfall p={p}/>
  <dl className="pl-defs">
   <div><dt>공헌이익 (광고비 차감 전)</dt><dd>{p.contribution===null?'판매 변동비 미확인':`${won(p.contribution)} · 매출의 ${pct(p.contributionRate!)}`}</dd></div>
   <div><dt>{scope}이익</dt><dd>매출 − 상품 원가 − 판매 변동비 − 광고비 − 고정 운영비</dd></div>
   {p.unitCost!==null&&<div><dt>상품 1개당 확인된 비용</dt><dd>{won(p.unitCost)}{p.unitsBasis==='estimated'?' (판매량 추정)':''}</dd></div>}
  </dl>
  {p.partial&&<p className="pl-notice">확인되지 않은 비용({p.unknownLabels.join(', ')})은 0원으로 계산하지 않았습니다. 위 이익은 입력한 비용만 반영한 값입니다.</p>}
  <p className="pl-quiet">세금과 입력하지 않은 비용은 반영하지 않아 순이익이 아닙니다.</p>
  <Transition lines={['매출이 두 배가 된다면,','이익도 두 배가 될까요?']} next="다음 성장 조건 확인하기" onNext={onNext} onBack={onBack} backLabel="사업 현황 수정"/>
 </section>;
}

const SCENARIOS:Record<ScenarioKind,{label:string;title:string;min:number;max:number;step:number;initial:number;unit:string}>={
 volume:{label:'SCENARIO 01',title:'판매량 확대',min:-50,max:300,step:10,initial:50,unit:'판매량'},
 price:{label:'SCENARIO 02',title:'판매 단가 개선',min:-20,max:30,step:1,initial:5,unit:'판매가'},
 cost:{label:'SCENARIO 03',title:'비용 구조 개선',min:0,max:30,step:1,initial:5,unit:'원가·변동비 절감'},
};

export function PlayerGrowth({g,gap,p,extra,onNext,onBack}:{g:GrowthTarget;gap:GrowthGap;p:Profitability;extra?:ReactNode;onNext:()=>void;onBack:()=>void}){
 const [kind,setKind]=useState<ScenarioKind>('volume');
 const [values,setValues]=useState<Record<ScenarioKind,number>>({volume:50,price:5,cost:5});
 const conf=SCENARIOS[kind],value=values[kind];
 const s=scenario(p,kind,value);
 const max=Math.max(gap.monthlyCurrent,gap.monthlyTarget,1);
 const rows=[
  ['매출',p.sales,s.sales],
  ['비용',p.knownCosts,s.costs],
  ['공헌이익',p.contribution,s.contribution],
  [p.partial?'입력 비용 기준 이익':'이익',p.profit,s.profit],
 ] as const;
 const scaleMax=Math.max(...rows.flatMap(r=>[Math.abs(r[1]??0),Math.abs(r[2]??0)]),1);
 return <section className="pl-stage pl-growth" aria-labelledby="pl-growth-title">
  <p className="pl-eyebrow">STEP 04 · GROWTH GAP</p>
  <h1 id="pl-growth-title" tabIndex={-1} className="pl-display"><span>{koreanAmount(g.target)}까지,</span><span>무엇이 달라져야 할까요?</span></h1>
  <figure className="pl-compare" aria-label="현재 월평균 매출과 목표 월매출 비교">
   <div><span>현재 월평균 매출</span><b>{won(gap.monthlyCurrent)}</b><i style={{width:gap.monthlyCurrent/max*100+'%'}}/></div>
   <div data-goal><span>목표 월매출 환산</span><b>{won(gap.monthlyTarget)}</b><i style={{width:gap.monthlyTarget/max*100+'%'}}/></div>
   <figcaption>목표 대비 현재 연매출 {g.currentShareOfTarget===null?'—':pct(g.currentShareOfTarget)} · 현재 연매출 {koreanAmount(g.current)} → 목표 {koreanAmount(g.target)}</figcaption>
  </figure>
  <dl className="pl-metrics">
   <Metric label="추가로 필요한 월매출" big value={won(Math.max(0,gap.monthlyGap))} tone={gap.monthlyGap<0?'muted':undefined} note={gap.monthlyGap<0?'현재 월평균 매출이 이미 목표 월매출을 넘습니다.':koreanAmount(gap.monthlyGap)}/>
   <Metric label="목표 월 판매량" value={gap.requiredUnits===null?'—':`약 ${count(ceilCount(gap.requiredUnits))}개`} note={p.price?`평균 판매가 ${won(p.price)} 기준`:'평균 판매가 미확인'}/>
   <Metric label="일평균 판매 목표" value={gap.dailyUnits===null?'—':`약 ${count(ceilCount(gap.dailyUnits))}개`} note="한 달 30일 기준"/>
  </dl>
  {gap.additionalUnits!==null&&gap.additionalUnits>0&&<p className="pl-statement">현재 판매 단가를 유지한다면,<br/>매월 약 <b>{count(ceilCount(gap.additionalUnits))}개</b>의 추가 판매가 필요합니다.</p>}
  {Math.abs(g.monthlyCurrent-gap.monthlyCurrent)>Math.max(gap.monthlyCurrent,g.monthlyCurrent)*.2&&<p className="pl-notice">성장 목표에 입력한 현재 연매출의 월평균({won(g.monthlyCurrent)})과 사업 현황의 월평균 매출({won(gap.monthlyCurrent)})이 다릅니다. 추가로 필요한 월매출은 사업 현황의 월평균 매출을 기준으로 계산했습니다. 두 값의 기준 기간을 확인해 보세요.</p>}
  <p className="pl-quiet">현재 판매 조건이 유지된다는 가정의 계산이며 실제 수요나 판매 가능성을 보장하지 않습니다.{gap.unitsBasis==='estimated'?' 현재 판매량은 매출 ÷ 평균 판매가로 추정했습니다.':''}</p>

  <section className="pl-scenarios" aria-labelledby="pl-scenario-title">
   <h2 id="pl-scenario-title">목표 매출을 만들기 위해서는 무엇이 더 필요할까요?</h2>
   <div className="pl-tabs" role="tablist" aria-label="성장 시나리오">{(Object.keys(SCENARIOS) as ScenarioKind[]).map(k=><button key={k} type="button" role="tab" aria-selected={kind===k} id={`pl-tab-${k}`} aria-controls="pl-scenario-panel" onClick={()=>setKind(k)}><small>{SCENARIOS[k].label}</small>{SCENARIOS[k].title}</button>)}</div>
   <div id="pl-scenario-panel" role="tabpanel" aria-labelledby={`pl-tab-${kind}`} className="pl-scenario-panel">
    <label className="pl-slider"><span>{conf.unit} {kind==='cost'?`${value}% 절감`:`${value>0?'+':''}${value}%`}</span>
     <input type="range" min={conf.min} max={conf.max} step={conf.step} value={value} onChange={e=>setValues({...values,[kind]:Number(e.target.value)})}/>
    </label>
    <div className="pl-scenario-table" role="table" aria-label="현재와 변경 조건 비교">
     <div role="row" className="pl-st-head"><span role="columnheader">항목</span><span role="columnheader">현재</span><span role="columnheader">변경 후</span></div>
     {rows.map(([label,now,next])=><div role="row" key={label}>
      <span role="rowheader">{label}</span>
      <span role="cell"><b data-tone={(now??0)<0?'neg':undefined}>{now===null?'미확인':won(now)}</b><i aria-hidden="true" style={{width:Math.abs(now??0)/scaleMax*100+'%'}} data-loss={(now??0)<0||undefined}/></span>
      <span role="cell"><b data-tone={(next??0)<0?'neg':undefined}>{next===null?'미확인':won(next)}</b><i aria-hidden="true" data-next style={{width:Math.abs(next??0)/scaleMax*100+'%'}} data-loss={(next??0)<0||undefined}/></span>
     </div>)}
     <div role="row"><span role="rowheader">이익률</span><span role="cell"><b>{p.profitRate===null?'—':pct(p.profitRate)}</b></span><span role="cell"><b>{s.profitRate===null?'—':pct(s.profitRate)}</b></span></div>
    </div>
    <p className="pl-quiet">가정: {s.assumptions.join(' · ')}.{kind==='cost'?' 비용 절감만으로 매출 목표가 달성되지는 않습니다.':''} 목표 규모에 따라 인력, 물류, 고정비가 늘어날 수 있으니 함께 점검하세요.</p>
   </div>
  </section>
  {extra}
  <Transition lines={['현재 시장의 수요는','우리 상품의 판매와 어떻게 연결되고 있을까요?']} next="시장 수요 확인하기" onNext={onNext} onBack={onBack} backLabel="수익성"/>
 </section>;
}
