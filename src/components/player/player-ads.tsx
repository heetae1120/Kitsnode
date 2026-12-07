'use client';
import {useState} from 'react';
import {adAnalysis,adScenario,won,pct,count,type AdInput} from '@/lib/player/analysis';
import {NumberField,Choice,Transition,Metric,toNum} from './player-ui';

export type AdForm={status:AdInput['status'];spend:string;revenue:string;orders:string;clicks:string;cpc:string;cvr:string;aov:string;productRate:string};
export const emptyAd:AdForm={status:'running',spend:'',revenue:'',orders:'',clicks:'',cpc:'',cvr:'',aov:'',productRate:''};
export const adInput=(f:AdForm):AdInput=>({status:f.status,spend:toNum(f.spend),revenue:toNum(f.revenue),orders:toNum(f.orders),clicks:toNum(f.clicks),cpc:toNum(f.cpc),cvr:toNum(f.cvr),aov:toNum(f.aov),productRate:toNum(f.productRate)});

/** Horizontal comparison of current ROAS and break-even ROAS on one scale. */
export function RoasBar({roas,breakEven}:{roas:number|null;breakEven:number|null}){
 if(roas===null||breakEven===null)return null;
 const max=Math.max(roas,breakEven)*1.2;
 const profit=roas>=breakEven;
 return <figure className="pl-roas" data-zone={profit?'profit':'loss'}>
  <figcaption>{profit?'현재 ROAS가 손익분기 ROAS보다 높아 광고비를 뺀 공헌이익이 남는 구간입니다.':'현재 ROAS가 손익분기 ROAS보다 낮아 광고비를 뺀 공헌이익이 손실인 구간입니다.'}</figcaption>
  <div className="pl-roas-track" aria-hidden="true">
   <span className="pl-roas-loss" style={{width:breakEven/max*100+'%'}}/>
   <i style={{width:roas/max*100+'%'}}/>
   <em style={{left:breakEven/max*100+'%'}}/>
  </div>
  <div className="pl-roas-legend"><span>현재 ROAS <b>{pct(roas)}</b></span><span>손익분기 ROAS <b>{pct(breakEven)}</b></span></div>
 </figure>;
}

export function PlayerAds({form,onChange,businessRate,businessSpend,onNext,onBack}:{form:AdForm;onChange:(f:AdForm)=>void;businessRate:number|null;businessSpend:number|null;onNext:()=>void;onBack:()=>void}){
 const a=adAnalysis(adInput(form),businessRate);
 const set=(key:keyof AdForm)=>(value:string)=>onChange({...form,[key]:value});
 const [mode,setMode]=useState<'roas'|'spend'>('roas');
 const [roasValue,setRoasValue]=useState<number|null>(null);
 const [spendValue,setSpendValue]=useState<number|null>(null);
 const roasNow=roasValue??Math.round(a.roas??300);
 const spendNow=spendValue??Math.round(a.spend??0);
 const sim=mode==='roas'?adScenario(a,'roas',roasNow):adScenario(a,'spend',spendNow);
 return <section className="pl-stage pl-ads" aria-labelledby="pl-ads-title">
  <p className="pl-eyebrow">STEP 04 · PERFORMANCE</p>
  <h1 id="pl-ads-title" tabIndex={-1} className="pl-display"><span>광고는 매출을 만들고 있나요?</span><span>이익도 만들고 있나요?</span></h1>
  <p className="pl-lead">실제 광고 운영 실적으로 분석합니다. 키워드 검색량이나 예상 클릭 비용은 내 광고 성과가 아니므로 사용하지 않습니다.</p>
  <Choice label="광고 운영 상태" value={form.status} onChange={v=>onChange({...form,status:v})} options={[['running','광고를 운영하고 있어요'],['none','광고를 운영하지 않아요'],['skipped','지금은 건너뛸게요']]}/>
  {form.status==='running'&&<form className="pl-form" noValidate onSubmit={e=>e.preventDefault()}>
   <div className="pl-grid pl-grid-3">
    <NumberField id="pl-ad-spend" label="월평균 광고비" value={form.spend} onChange={set('spend')} hint={businessSpend!==null&&form.spend===String(businessSpend)?'사업 현황에서 입력한 광고비를 가져왔어요.':undefined}/>
    <NumberField id="pl-ad-revenue" label="광고로 발생한 매출" value={form.revenue} onChange={set('revenue')} optional/>
    <NumberField id="pl-ad-orders" label="광고를 통한 주문 수" value={form.orders} onChange={set('orders')} unit="건" amount={false} inputMode="numeric" optional/>
   </div>
   <details className="pl-details"><summary>상세 지표 입력 (선택)</summary>
    <div className="pl-grid pl-grid-3">
     <NumberField id="pl-ad-clicks" label="광고 클릭 수" value={form.clicks} onChange={set('clicks')} unit="회" amount={false} inputMode="numeric" optional/>
     <NumberField id="pl-ad-cpc" label="평균 CPC" value={form.cpc} onChange={set('cpc')} unit="원" amount={false} optional/>
     <NumberField id="pl-ad-cvr" label="구매 전환율" value={form.cvr} onChange={set('cvr')} unit="%" optional/>
     <NumberField id="pl-ad-aov" label="평균 광고 주문 금액" value={form.aov} onChange={set('aov')} unit="원" amount={false} optional/>
     <NumberField id="pl-ad-rate" label="광고 상품 공헌이익률" value={form.productRate} onChange={set('productRate')} unit="%" optional help="광고비를 빼기 전, 광고 상품의 매출 대비 공헌이익 비율입니다. 비우면 사업 평균을 사용합니다."/>
    </div>
   </details>
   <p className="pl-quiet">광고 매출, 광고비, 주문 수, 클릭 수는 같은 기간과 같은 귀속 기준으로 입력해 주세요. 광고 매출은 사업 전체 매출에 다시 더하지 않습니다.</p>
  </form>}
  {form.status==='running'&&(a.roas!==null||a.contribution!==null)&&<div className="pl-result" aria-live="polite">
   <dl className="pl-metrics">
    <Metric label="현재 ROAS" big value={a.roas===null?'—':pct(a.roas)}/>
    <Metric label="손익분기 ROAS" value={a.breakEvenRoas===null?(a.rateNonPositive?'계산 불가':'—'):pct(a.breakEvenRoas)} note={a.rateNonPositive?'공헌이익률이 0 이하라 어떤 ROAS에서도 광고비를 회수할 수 없습니다.':a.rateBasis==='business-average'?`사업 평균 공헌이익률 ${pct(a.rate??0)} 가정 · 추정`:a.rateBasis==='product'?`광고 상품 공헌이익률 ${pct(a.rate??0)}`:'공헌이익률 미확인'}/>
    <Metric label="광고비 반영 후 공헌이익" value={a.contribution===null?'—':won(a.contribution)} tone={a.contribution===null?undefined:a.contribution<0?'neg':'pos'}/>
   </dl>
   <RoasBar roas={a.roas} breakEven={a.breakEvenRoas}/>
   <dl className="pl-defs pl-defs-4">
    <div><dt>CPA</dt><dd>{a.cpa===null?'—':won(a.cpa)}</dd></div>
    <div><dt>CPC</dt><dd>{a.cpc===null?'—':won(a.cpc)}</dd></div>
    <div><dt>CVR</dt><dd>{a.cvr===null?'—':pct(a.cvr,2)}</dd></div>
    <div><dt>클릭 수</dt><dd>{a.clicks===null?'—':count(Math.round(a.clicks))+'회'}{a.clicksBasis==='from-cpc'?' (광고비 ÷ CPC)':''}</dd></div>
   </dl>
   {a.contribution!==null&&<p className="pl-statement">매출이 발생하더라도<br/>광고비를 차감한 후의 이익은 달라질 수 있습니다. 현재 조건에서는 <b data-tone={a.contribution<0?'neg':'pos'}>{a.contribution<0?`월 ${won(-a.contribution)} 손실`:`월 ${won(a.contribution)} 공헌이익`}</b>입니다.</p>}
   {sim&&<section className="pl-ad-sim" aria-labelledby="pl-ad-sim-title">
    <h2 id="pl-ad-sim-title">조건이 달라지면</h2>
    <Choice label="비교 방식" value={mode} onChange={setMode} options={[['roas','광고비 유지, ROAS 변화'],['spend','ROAS 유지, 광고비 변화']]}/>
    {mode==='roas'
     ?<label className="pl-slider"><span>ROAS {pct(roasNow,0)}</span><input type="range" min={50} max={Math.max(800,Math.round((a.roas??0)*2))} step={10} value={roasNow} onChange={e=>setRoasValue(Number(e.target.value))}/></label>
     :<label className="pl-slider"><span>월 광고비 {won(spendNow)}</span><input type="range" min={0} max={Math.max(1000000,Math.round((a.spend??0)*3))} step={100000} value={spendNow} onChange={e=>setSpendValue(Number(e.target.value))}/></label>}
    <dl className="pl-metrics pl-metrics-3">
     <Metric label="광고비" value={won(sim.spend)}/>
     <Metric label="예상 광고 매출" value={won(sim.revenue)}/>
     <Metric label="광고비 반영 후 공헌이익" value={won(sim.contribution)} tone={sim.contribution<0?'neg':'pos'}/>
    </dl>
    <p className="pl-quiet">{mode==='spend'?'광고비를 늘려도 지금의 ROAS가 유지된다고 가정했습니다. 실제로는 광고비가 늘면 CPC, 전환율, ROAS가 달라질 수 있습니다.':'광고비는 그대로 두고 ROAS만 바꾼 결과입니다.'} 광고 증액이나 대행을 권하는 결과가 아닙니다.</p>
   </section>}
  </div>}
  {form.status==='running'&&a.roas===null&&a.contribution===null&&<p className="pl-notice">광고비와 광고 매출을 입력하면 ROAS와 광고비 차감 후 공헌이익을 계산합니다. 모르는 값은 비워 두고 다음 단계로 넘어갈 수 있습니다.</p>}
  {form.status==='none'&&<p className="pl-notice">광고 미운영으로 기록합니다. 진단서에는 광고 분석 대신 ‘광고 미운영’으로 표시됩니다.</p>}
  {form.status==='skipped'&&<p className="pl-notice">광고 분석을 진행하지 않고 넘어갑니다. 진단서에는 ‘분석 미진행’으로 표시됩니다.</p>}
  <Transition lines={['사업의 현재를','한 장의 진단서로 정리합니다.']} next="종합 진단서 보기" onNext={onNext} onBack={onBack} backLabel="시장 수요"/>
 </section>;
}
