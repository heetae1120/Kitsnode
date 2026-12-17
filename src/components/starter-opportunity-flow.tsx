'use client';
import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {ArrowLeft, ArrowRight, ChevronDown} from 'lucide-react';
import type {DiagnosisDocument} from '@/lib/diagnosis-document';
import type {MarketingPlanInput} from '@/lib/marketing-plan';
import {completeReport, num, won} from '@/lib/starter-document';
import {adEconomics, initialScenario, type OpportunityDraft, type Scenario} from '@/lib/starter-opportunity';
import {analyzeFinance} from '@/lib/starter-finance';
import {FinanceView} from './starter-finance-view';
import {StarterReport} from './starter-report';
import {ReorderTimeline} from './reorder-timeline';
import {StarterSalesGraph} from './starter-sales-plan';
import {DiagnosisDownload} from './diagnosis-download';
import {CostDetails} from './starter-opportunity-view';
import './starter-opportunity.css';

type Props = {
  onPriceChange:(price:number)=>void; name:string; input:MarketingPlanInput; months:number; onMonthsChange:(months:number)=>void;
  draft?:OpportunityDraft; onProgress:(draft:OpportunityDraft)=>void;
  platform:string; examples:string[]; seed?:DiagnosisDocument; initialReport?:boolean;
  onEdit:(record?:DiagnosisDocument)=>void;
};
function scenarioFor(seed?:DiagnosisDocument):Scenario {
  if(seed?.starter?.financeAd)return seed.starter.financeAd;
  const ad = seed?.starter?.opportunity?.ad;
  if (ad) return {cpc:ad.cpc,rate:ad.rate,units:ad.units,mode:ad.mode,value:ad.value};
  const legacy = seed?.starter?.ad;
  if (!legacy || legacy.rate<=0 || legacy.cpc<=0) return initialScenario;
  return {cpc:legacy.cpc,rate:legacy.rate,units:legacy.units,mode:legacy.share===undefined?'budget':'share',
    value:legacy.share??legacy.result.spend};
}

export function StarterOpportunityFlow(props:Props) {
  const {initialReport,seed}=props;
  if(initialReport&&seed&&(seed.starter?.entry||seed.starter?.opportunity))
    return <StarterReport record={seed}><DiagnosisDownload report={seed} snapshot={seed}/></StarterReport>;
  return <FinanceFlow {...props}/>;
}

function FinanceFlow({onPriceChange,draft,onProgress,name,input,months,onMonthsChange,platform,examples,seed,initialReport,onEdit}:Props) {
  const [full,setFull] = useState(!!initialReport||!!draft?.full);
  const [dates,setDates] = useState(draft?.dates??seed?.starter?.dates??{});
  const [scenario,setScenario] = useState(()=>draft?.scenario??scenarioFor(seed));
  const root = useRef<HTMLDivElement>(null);
  const finance=useMemo(()=>analyzeFinance(input),[input]);
  const totalCosts=finance.purchase+finance.selling+finance.fixed;
  useEffect(()=>{onProgress({full,term:'',scenario,dates});},[full,scenario,dates,onProgress]);

  function show(report:boolean) {

    setFull(report);
    requestAnimationFrame(()=>{
      const title=root.current?.querySelector('h1');
      title?.focus({preventScroll:true});
      window.scrollTo({top:0,behavior:'instant'});
    });
  }
  const record = useMemo(()=>completeReport({
      name,months,contribution:finance.contribution,cashRoom:finance.remaining,price:input.price,
      productCost:input.cost,quantity:input.quantity,sales:finance.revenue,costs:totalCosts,profit:finance.profit,
      margin:finance.unit,marketing:0,breakEven:finance.breakEven,priority:finance.message,action:finance.advice[0].title,examples:examples.length>0,
    },input,dates,platform,examples,{finance,financeAd:scenario}),[dates,finance,scenario,input,months,name,platform,examples,totalCosts]);

  return <div ref={root} className="op-root">
    {!full ? <>
      <div className="op-heading"><div className="op-label">STARTER · 예상 수익 확인</div>
        <h1 tabIndex={-1}>전량 판매하면 얼마가 남을까요?</h1>
        <p>{name} · 판매가 {won(input.price)} × 재고 {num(input.quantity)}개</p>
      </div>
      <div className="op-glass op-overview">
        <div><p>광고비 차감 전 예상 {finance.profit<0?'손실':'이익'}</p>
          <strong className="op-amount" data-loss={finance.profit<0}>{won(finance.profit)}</strong>
          <p>개당 {won(finance.unit)} · 이익률 {num(finance.netRate)}%</p>
        </div>
        <div className="op-ledger">
          <p>총매출 <b>{won(finance.revenue)}</b></p>
          <p>상품 매입비 <b>{won(input.cost*input.quantity)}</b></p>
          <p>추가 비용 <b>{won(finance.selling+finance.fixed)}</b></p>
          <p>총 판매 비용 <b>{won(totalCosts)}</b></p>
        </div>
        <div className="op-wide">
          <div className="op-cost-bar" aria-hidden>
            <i style={{width:100*input.cost*input.quantity/Math.max(finance.revenue,totalCosts)+'%'}}/>
            <i style={{width:100*(finance.selling+finance.fixed)/Math.max(finance.revenue,totalCosts)+'%'}}/>
          </div>
          <p className="op-key"><span>상품 원가</span><span>추가 비용</span>{finance.profit>0&&<span>이익</span>}</p>
          <p>광고비와 입력하지 않은 세금은 제외했어요.{record.examples&&' 추가 비용에 참고값이 포함되어 있어요.'}</p>
          <CostDetails input={input}/>
        </div>
      </div>
      <div className="op-next">
        <div><h2>몇 개를 팔아야 비용을 회수할까요?</h2>
          <p>내 상품의 수익성, 손익분기점과 초기 자금을 함께 점검해 보세요.</p></div>
        <div className="op-buttons">
          <button className="op-button" data-diagnosis-back onClick={()=>onEdit(record)}><ArrowLeft/> 비용 수정</button>
          <button className="op-button op-primary" onClick={()=>show(true)}>결과 보기 <ArrowRight/></button>
        </div>
      </div>
    </> : <FinanceView record={record} onPriceChange={onPriceChange} onEdit={()=>onEdit(record)} back={()=>show(false)}
      details={<>
        <details><summary>재고 및 재발주 일정 확인하기 <ChevronDown/></summary>
          <Period months={months} onChange={onMonthsChange}/>
          {months>0&&<div className="mp-workspace-report">
            <ReorderTimeline quantity={input.quantity} months={months} onMonthsChange={onMonthsChange} dates={dates} onDatesChange={setDates}/>
            <StarterSalesGraph months={months} quantity={input.quantity} profit={finance.profit}/>
          </div>}
        </details>
        <ScenarioForm input={input} current={scenario} onApply={setScenario}/>
      </>}>
      <DiagnosisDownload report={record} snapshot={record}/>
    </FinanceView>}
  </div>;
}

function Period({months,onChange}:{months?:number;onChange:(value:number)=>void}) {
  return <form className="op-form" onSubmit={event=>{
    event.preventDefault();
    onChange(Number(new FormData(event.currentTarget).get('months')));
  }}>
    <label>목표 기간 (개월)<input key={months} type="number" name="months" min="1" max="120" required defaultValue={months||''} placeholder="미설정"/></label>
    <button className="op-button">기간 적용</button>
  </form>;
}

function ScenarioForm({input,current,onApply}:{input:MarketingPlanInput;current:Scenario;onApply:(v:Scenario)=>void}) {
  const [mode,setMode] = useState(current.mode);
  const [budget,setBudget] = useState(current.mode==='budget'?String(current.value):'0');
  const [share,setShare] = useState(current.mode==='share'?String(current.value):'100');
  const [message,setMessage] = useState('');
  function apply(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields=new FormData(e.currentTarget);
    const next={mode,cpc:Number(fields.get('cpc')),rate:Number(fields.get('rate')),units:Number(fields.get('units')),value:Number(fields.get('value'))};
    if (!adEconomics(input,next)) return setMessage('광고비와 주문 조건을 확인하세요.');
    onApply(next);
    setMessage('광고 시뮬레이션에 적용했습니다. 진단 점수는 그대로입니다.');
  }
  const {result,remaining}=adEconomics(input,current)!;
  const limit=Math.max(100000,Math.ceil(input.price*input.quantity*0.1),Number(budget)||0);
  return <details id="op-scenario"><summary>광고를 진행한다면? <ChevronDown/></summary>
    <p>입력 예시로 계산한 가정입니다. 실제 단가나 업계 평균을 나타내지 않으며 진단 점수와 등급에 영향을 주지 않아요. 반품과 정산 지연에 대비할 예비비도 남겨 두세요.</p>
    <form className="op-form" onSubmit={apply} onChange={()=>setMessage('가정을 적용하면 아래 광고 결과가 바뀝니다.')}>
      <label>클릭당 광고비 (원)<input name="cpc" type="number" min="0.01" step="any" required defaultValue={current.cpc}/></label>
      <label>구매 전환율 (%)<input name="rate" type="number" min="0.001" max="100" step="any" required defaultValue={current.rate}/></label>
      <label>주문당 평균 수량<input name="units" type="number" min="1" step="any" required defaultValue={current.units}/></label>
      <label>계산 기준<select value={mode} onChange={e=>setMode(e.target.value as Scenario['mode'])}>
        <option value="share">광고 판매 비중</option><option value="budget">사용할 광고비</option></select></label>
      <label>{mode==='share'?'광고 판매 비중 (%)':'사용할 광고비 (원)'}
        <input key={mode} name="value" type="number" min="0" max={mode==='share'?100:undefined} step="any" required
          value={mode==='share'?share:budget} onChange={e=>mode==='share'?setShare(e.target.value):setBudget(e.target.value)}/></label>
      {mode==='budget'&&limit>0&&<>
        <input className="op-range" aria-label="광고비 슬라이더" type="range" min={0} max={limit}
          value={Math.min(Number(budget),limit)} onChange={e=>setBudget(e.target.value)}/>
        <div className="op-presets">{[...new Set([0,100000,300000,500000].map(v=>Math.min(v,limit)))].map(n=>
          <button className="op-link" type="button" key={n} onClick={()=>{setBudget(String(n));setMessage('가정 적용을 눌러 결과를 확인하세요.');}}>{won(n)}</button>)}</div>
      </>}
      <button className="op-button op-primary">가정 적용</button>
    </form>
    <p role="status">{message}</p>
    <p>적용한 광고비 {won(result.spend)} · 클릭 {num(result.clicks)}회 → 주문 {num(result.orders)}건 → 재고 내 판매 {num(result.fulfilled)}개</p>
    <p>광고비 차감 후 전량 판매 이익 <b>{won(result.totalProfit)}</b></p>
    <p>광고 매출 {won(result.revenue)} · ROAS {result.roas===null?'해당 없음':num(result.roas)+'%'} · 광고 판매로 남는 금액(고정비 제외) {won(result.paidProfit)} · 광고 차감 후 운영자금 {won(remaining)}</p>
    {result.excess>0&&<p>재고 초과분 {num(result.excess)}개는 광고 매출에서 제외했습니다.</p>}
    <p>광고 주문도 전량 판매 목표에 포함합니다. 주문 수는 가정에 따른 기대값입니다.</p>
  </details>;
}
