'use client';
import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {ArrowLeft, ArrowRight, ChevronDown} from 'lucide-react';
import type {DiagnosisDocument} from '@/lib/diagnosis-document';
import {salesFundedMarketingPlan, type MarketingPlanInput} from '@/lib/marketing-plan';
import {completeReport, num, won, day} from '@/lib/starter-document';
import {adEconomics, analyzeOpportunity, initialScenario, type OpportunityDraft, type Scenario} from '@/lib/starter-opportunity';
import {reviewedPrices} from '@/lib/starter-ad-prices';
import {emptyMarket, fetchMarket} from '@/lib/starter-market';
import {productKeywordSeed} from '@/lib/product-keywords';
import {formatRange} from '@/lib/naver-keywords';
import {ReorderTimeline} from './reorder-timeline';
import {StarterSalesGraph} from './starter-sales-plan';
import {DiagnosisDownload} from './diagnosis-download';
import {OpportunityView, CostDetails} from './starter-opportunity-view';
import './starter-opportunity.css';

type Props = {
  name:string; input:MarketingPlanInput; months:number; onMonthsChange:(months:number)=>void;
  draft?:OpportunityDraft; onProgress:(draft:OpportunityDraft)=>void;
  platform:string; examples:string[]; seed?:DiagnosisDocument; initialReport?:boolean;
  onEdit:(record?:DiagnosisDocument)=>void;
};
function keywordFor(name:string) {
  try { return productKeywordSeed(name); } catch { return ''; }
}
function scenarioFor(seed?:DiagnosisDocument):Scenario {
  const ad = seed?.starter?.opportunity?.ad;
  if (ad) return {cpc:ad.cpc,rate:ad.rate,units:ad.units,mode:ad.mode,value:ad.value};
  const legacy = seed?.starter?.ad;
  if (!legacy || legacy.rate<=0 || legacy.cpc<=0) return initialScenario;
  return {cpc:legacy.cpc,rate:legacy.rate,units:legacy.units,mode:legacy.share===undefined?'budget':'share',
    value:legacy.share??legacy.result.spend};
}

export function StarterOpportunityFlow({draft,onProgress,name,input,months,onMonthsChange,platform,examples,seed,initialReport,onEdit}:Props) {
  const [full,setFull] = useState(draft?.full??!!initialReport);
  const [dates,setDates] = useState(draft?.dates??seed?.starter?.dates??{});
  const [scenario,setScenario] = useState(()=>draft?.scenario??scenarioFor(seed));
  const restored = initialReport ? seed?.starter?.opportunity : undefined;
  const [term,setTerm] = useState(()=>draft?.term || seed?.name===name && seed.starter?.market?.term || keywordFor(name));
  const [market,setMarket] = useState(()=>restored?.market??emptyMarket(term));
  const [request,setRequest] = useState(0);
  const [started,setStarted] = useState(full);
  const root = useRef<HTMLDivElement>(null);
  const r = useMemo(()=>salesFundedMarketingPlan(input),[input]);
  const pending = market.demand==='loading' || market.shopping==='loading';

  useEffect(()=>{
    onProgress({full,term,scenario,dates});
  },[full,term,scenario,dates,onProgress]);

  useEffect(()=>{
    if (!started || (restored && !request)) return;
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(),15000);
    let current = true;
    fetchMarket(term,controller.signal).then(next=>{
      if (current) setMarket(next);
    }).catch(()=>{
      if (current) setMarket({...emptyMarket(term),demand:'failed',shopping:'failed'});
    }).finally(()=>clearTimeout(timer));
    return ()=>{current=false;clearTimeout(timer);controller.abort();};
  },[started,term,request,restored]);

  function lookup(next:string) {
    setTerm(next);
    setMarket(emptyMarket(next));
    setRequest(n=>n+1);
  }
  function show(report:boolean) {
    if (report) setStarted(true);
    setFull(report);
    requestAnimationFrame(()=>{
      const title=root.current?.querySelector('h1');
      title?.focus({preventScroll:true});
      window.scrollTo({top:0,behavior:'instant'});
    });
  }
  const record = useMemo(()=>{
    const prices=restored && !request ? restored.ads : reviewedPrices(name,term);
    const opportunity=analyzeOpportunity(input,scenario,market,prices);
    const {ad,verdict,reason}=opportunity;
    const base={
      name,months,contribution:r.margin,cashRoom:input.available-r.reserved,price:input.price,
      productCost:input.cost,quantity:input.quantity,sales:r.sales,costs:r.reserved,profit:r.profitRoom,
      margin:ad.unit,marketing:r.marketing,breakEven:r.breakEvenUnits,priority:verdict,action:reason,examples:examples.length>0,
    };
    return completeReport(base,input,dates,platform,examples,{
      opportunity,market:{term,volume:market.volume?formatRange(market.volume):null,date:market.searchedAt?day(market.searchedAt):''},
      ad:{cpc:ad.cpc,rate:ad.rate,units:ad.units,result:ad.result,remaining:ad.remaining,share:ad.mode==='share'?ad.value:undefined},
    });
  },[dates,examples,input,market,months,name,platform,r,request,restored,scenario,term]);

  return <div ref={root} className="op-root">
    {!full ? <>
      <div className="op-heading"><div className="op-label">STARTER · 예상 수익 확인</div>
        <h1 tabIndex={-1}>전량 판매하면 얼마가 남을까요?</h1>
        <p>{name} · 판매가 {won(input.price)} × 재고 {num(input.quantity)}개</p>
      </div>
      <div className="op-glass op-overview">
        <div><p>광고비 차감 전 예상 {r.profitRoom<0?'손실':'이익'}</p>
          <strong className="op-amount" data-loss={r.profitRoom<0}>{won(r.profitRoom)}</strong>
          <p>개당 {won(r.profitRoom/input.quantity)} · 이익률 {num(r.profitRoom/r.sales*100)}%</p>
        </div>
        <div className="op-ledger">
          <p>총매출 <b>{won(r.sales)}</b></p>
          <p>상품 매입비 <b>{won(input.cost*input.quantity)}</b></p>
          <p>추가 비용 <b>{won(r.reserved-input.cost*input.quantity)}</b></p>
          <p>총 판매 비용 <b>{won(r.reserved)}</b></p>
        </div>
        <div className="op-wide">
          <div className="op-cost-bar" aria-hidden>
            <i style={{width:100*input.cost*input.quantity/Math.max(r.sales,r.reserved)+'%'}}/>
            <i style={{width:100*(r.reserved-input.cost*input.quantity)/Math.max(r.sales,r.reserved)+'%'}}/>
          </div>
          <p className="op-key"><span>상품 원가</span><span>추가 비용</span>{r.profitRoom>0&&<span>이익</span>}</p>
          <p>입력된 비용으로 계산했습니다.{examples.length>0&&' 비용에 참고값이 포함되어 있습니다.'}</p>
          <CostDetails input={input}/>
        </div>
      </div>
      <div className="op-next">
        <div><h2>얼마가 남는지는 확인했습니다.<br/>그렇다면, 실제로 팔릴까요?</h2>
          <p>시장 수요와 경쟁 상품, 판매 가격을 비교해<br/>내 상품이 시장에서 경쟁력을 가질 수 있는지 확인합니다.</p></div>
        <div className="op-buttons">
          <button className="op-button" data-diagnosis-back onClick={()=>onEdit(record)}><ArrowLeft/> 비용 수정</button>
          <button className="op-button op-primary" onClick={()=>show(true)}>종합 결과 보기 <ArrowRight/></button>
        </div>
      </div>
    </> : <OpportunityView record={record} onSearch={lookup} back={()=>show(false)}
      details={<>
        <details><summary>재고 일정 및 재발주 계획 <ChevronDown/></summary>
          {months>0?<div className="mp-workspace-report">
            <ReorderTimeline quantity={input.quantity} months={months} onMonthsChange={onMonthsChange} dates={dates} onDatesChange={setDates}/>
          </div>:<Period onChange={onMonthsChange}/>}
        </details>
        <details><summary>목표 기간별 판매 계획 <ChevronDown/></summary>
          <Period months={months} onChange={onMonthsChange}/>
          {months>0&&<div className="mp-workspace-report"><StarterSalesGraph months={months} quantity={input.quantity} profit={r.profitRoom}/></div>}
        </details>
        <ScenarioForm input={input} current={scenario} onApply={setScenario}/>
      </>}>
      {pending?<p role="status">시장 조회가 끝나면 저장과 PDF 다운로드를 사용할 수 있습니다.</p>:
        <DiagnosisDownload report={record} snapshot={record}/>}
    </OpportunityView>}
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
    setMessage('분석과 점수에 적용했습니다.');
  }
  const {result,remaining,available}=adEconomics(input,current)!;
  const limit=Math.max(0,Math.floor(available));
  return <details id="op-scenario"><summary>광고비 상세 시뮬레이션 <ChevronDown/></summary>
    <form className="op-form" onSubmit={apply} onChange={()=>setMessage('변경한 가정을 적용하면 진단 결과가 갱신됩니다.')}>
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
    <p>광고 매출 {won(result.revenue)} · ROAS {result.roas===null?'해당 없음':num(result.roas)+'%'} · 광고 판매 공헌이익 {won(result.paidProfit)} · 잔여 예산 {won(remaining)}</p>
    {result.excess>0&&<p>재고 초과분 {num(result.excess)}개는 광고 매출에서 제외했습니다.</p>}
    <p>광고 주문도 전량 판매 목표에 포함합니다. 주문 수는 가정에 따른 기대값입니다.</p>
  </details>;
}
