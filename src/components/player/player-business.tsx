'use client';
import {businessErrors,profitability,koreanAmount,won,VARIABLE_LABELS,FIXED_LABELS,type BusinessInput,type GrowthTarget} from '@/lib/player/analysis';
import {OBSERVATION_QUESTIONS,type Observations} from '@/lib/player/insights';
import {NumberField,Choice,PlayerNav,toNum} from './player-ui';

type VariableKey=keyof BusinessInput['variable'];
type FixedKey=keyof BusinessInput['fixed'];
export type BusinessForm={periodMonths:string;scope:'whole'|'product';monthlySales:string;monthlyUnits:string;avgPrice:string;productCost:string;variableMode:'total'|'detail';variableTotal:string;adSpend:string;fixedMode:'total'|'detail';fixedTotal:string;inventory:string;cash:string}&Record<VariableKey|FixedKey,string>;
export const emptyBusiness:BusinessForm={periodMonths:'6',scope:'whole',monthlySales:'',monthlyUnits:'',avgPrice:'',productCost:'',variableMode:'total',variableTotal:'',platformFee:'',paymentFee:'',shipping:'',packaging:'',returns:'',adSpend:'',fixedMode:'total',fixedTotal:'',labor:'',rent:'',outsourcing:'',other:'',inventory:'',cash:''};
export const businessInput=(f:BusinessForm):BusinessInput=>({
 periodMonths:Number(f.periodMonths)||6,scope:f.scope,monthlySales:toNum(f.monthlySales),monthlyUnits:toNum(f.monthlyUnits),avgPrice:toNum(f.avgPrice),productCost:toNum(f.productCost),
 variableMode:f.variableMode,variableTotal:toNum(f.variableTotal),variable:{platformFee:toNum(f.platformFee),paymentFee:toNum(f.paymentFee),shipping:toNum(f.shipping),packaging:toNum(f.packaging),returns:toNum(f.returns)},
 adSpend:toNum(f.adSpend),fixedMode:f.fixedMode,fixedTotal:toNum(f.fixedTotal),fixed:{labor:toNum(f.labor),rent:toNum(f.rent),outsourcing:toNum(f.outsourcing),other:toNum(f.other)},
 inventory:toNum(f.inventory),cash:toNum(f.cash),
});

export function PlayerBusiness({form,onChange,observations,onObservations,goal,onNext,onBack,showErrors}:{form:BusinessForm;onChange:(f:BusinessForm)=>void;observations:Observations;onObservations:(o:Observations)=>void;goal:GrowthTarget|null;onNext:()=>void;onBack:()=>void;showErrors:boolean}){
 const input=businessInput(form);
 const errors=showErrors?businessErrors(input):{};
 const p=profitability(input);
 const set=(key:keyof BusinessForm)=>(value:string)=>onChange({...form,[key]:value});
 const annualHint=goal&&goal.current>0?`성장 목표에 입력한 연매출 기준 월 ${koreanAmount(goal.monthlyCurrent)} (${goal.current>0?'연매출 ÷ 12':''})`:null;
 const period=form.periodMonths;
 return <section className="pl-stage pl-business" aria-labelledby="pl-business-title">
  <p className="pl-eyebrow">STEP 03 · BUSINESS NOW</p>
  <h1 id="pl-business-title" tabIndex={-1} className="pl-display"><span>지금 사업의 실제 숫자를</span><span>입력해 주세요.</span></h1>
  <p className="pl-lead">최근 {period}개월 실적의 월평균으로 입력합니다. 모르는 비용은 0으로 채우지 말고 비워 두세요.</p>
  <form className="pl-form" noValidate onSubmit={e=>{e.preventDefault();onNext();}}>
   <div className="pl-grid pl-grid-2 pl-basis">
    <Choice label="분석 범위" value={form.scope} onChange={v=>onChange({...form,scope:v})} options={[['whole','사업 전체'],['product','대표 상품 하나']]}/>
    <Choice label="기준 기간" value={form.periodMonths} onChange={set('periodMonths')} options={[['3','최근 3개월'],['6','최근 6개월'],['12','최근 12개월']]}/>
   </div>
   {form.scope==='product'&&<p className="pl-help">대표 상품 하나의 숫자만 입력하면 결과는 사업 전체가 아니라 그 상품의 실적으로 표시됩니다.</p>}

   <fieldset className="pl-group"><legend>매출과 판매량</legend>
    <div className="pl-grid pl-grid-3">
     <NumberField id="pl-sales" label="최근 월평균 매출" value={form.monthlySales} onChange={set('monthlySales')} error={errors.monthlySales} hint={annualHint&&<button type="button" className="pl-link" onClick={()=>onChange({...form,monthlySales:String(Math.round(goal!.monthlyCurrent))})}>{annualHint} 적용</button>}/>
     <NumberField id="pl-units" label="월평균 판매 수량" value={form.monthlyUnits} onChange={set('monthlyUnits')} unit="개" amount={false} inputMode="numeric" optional error={errors.monthlyUnits}/>
     <NumberField id="pl-price" label="평균 상품 판매가" value={form.avgPrice} onChange={set('avgPrice')} unit="원/개" amount={false} optional error={errors.avgPrice} hint={p&&p.priceBasis==='derived'?`매출 ÷ 판매량 = ${won(p.price!)}`:undefined}/>
    </div>
    {p&&p.unitsBasis==='estimated'&&<p className="pl-help">판매 수량을 비워 두어 매출 ÷ 평균 판매가로 약 {Math.round(p.units!).toLocaleString('ko-KR')}개로 추정합니다.</p>}
   </fieldset>

   <fieldset className="pl-group"><legend>월평균 비용</legend>
    <div className="pl-grid pl-grid-2">
     <NumberField id="pl-product-cost" label="상품 원가 (월 합계)" value={form.productCost} onChange={set('productCost')} error={errors.productCost} help="한 달 판매분의 매입·제조 원가 합계입니다."/>
     <NumberField id="pl-ad" label="광고비 (월평균)" value={form.adSpend} onChange={set('adSpend')} optional help="광고를 운영하지 않으면 0을 입력하세요."/>
    </div>
    <CostGroup title="판매 변동비" note="수수료, 배송, 포장, 반품처럼 판매할 때마다 드는 비용" mode={form.variableMode} onMode={v=>onChange({...form,variableMode:v})} total={form.variableTotal} onTotal={set('variableTotal')} labels={VARIABLE_LABELS} form={form} set={set} totalId="pl-variable-total"/>
    <CostGroup title="고정 운영비" note="인건비, 임대료, 외주비처럼 판매량과 관계없이 드는 비용" mode={form.fixedMode} onMode={v=>onChange({...form,fixedMode:v})} total={form.fixedTotal} onTotal={set('fixedTotal')} labels={FIXED_LABELS} form={form} set={set} totalId="pl-fixed-total"/>
   </fieldset>

   <fieldset className="pl-group"><legend>재고와 자금 <small>선택</small></legend>
    <div className="pl-grid pl-grid-2">
     <NumberField id="pl-inventory" label="현재 재고" value={form.inventory} onChange={set('inventory')} unit="개" amount={false} inputMode="numeric" optional/>
     <NumberField id="pl-cash" label="현재 가용 운영자금" value={form.cash} onChange={set('cash')} optional/>
    </div>
   </fieldset>
   <fieldset className="pl-group pl-observe"><legend>운영 현황 추가 확인 <small>선택</small></legend>
    <p className="pl-help">숫자로 입력하기 어려운 최근 운영 상황입니다. 응답한 항목만 운영 스타일과 함께 교차 분석하고, 응답하지 않으면 문제로 판단하지 않습니다.</p>
    {OBSERVATION_QUESTIONS.map(q=><Choice key={q.key} label={q.label} value={observations[q.key] as string} onChange={v=>onObservations({...observations,[q.key]:observations[q.key]===v?'':v})} options={q.options}/>)}
   </fieldset>
   {p&&<p className="pl-live" aria-live="polite">입력한 비용 합계 <b>{won(p.knownCosts)}</b> · {p.partial?'입력 비용 기준 ':''}월 이익 <b data-tone={p.profit<0?'neg':'pos'}>{won(p.profit)}</b>{p.partial&&<small> · 미확인 {p.unknownLabels.length}개 항목</small>}</p>}
   <PlayerNav type="submit" next="현재 사업 수익성 보기" onBack={onBack} backLabel="성장 목표"/>
  </form>
 </section>;
}

function CostGroup<K extends string>({title,note,mode,onMode,total,onTotal,labels,form,set,totalId}:{title:string;note:string;mode:'total'|'detail';onMode:(m:'total'|'detail')=>void;total:string;onTotal:(v:string)=>void;labels:Record<K,string>;form:BusinessForm;set:(k:keyof BusinessForm)=>(v:string)=>void;totalId:string}){
 const keys=Object.keys(labels) as K[];
 const detailSum=keys.reduce((s,k)=>s+(toNum(form[k as unknown as keyof BusinessForm] as string)??0),0);
 return <div className="pl-cost-group">
  <div className="pl-cost-head"><div><h3>{title}</h3><p>{note}</p></div>
   <Choice label={`${title} 입력 방식`} value={mode} onChange={onMode} options={[['total','합계로 입력'],['detail','항목별 입력']]}/>
  </div>
  {mode==='total'
   ?<div className="pl-grid pl-grid-2"><NumberField id={totalId} label={`${title} (월 합계)`} value={total} onChange={onTotal} optional/></div>
   :<><div className="pl-grid pl-grid-3">{keys.map(k=><NumberField key={k} id={`pl-${k}`} label={labels[k]} value={form[k as unknown as keyof BusinessForm] as string} onChange={set(k as unknown as keyof BusinessForm)} optional/>)}</div>
    <p className="pl-help">항목별 합계 {won(detailSum)} · 합계 입력값은 사용하지 않아 중복 합산되지 않습니다.</p></>}
 </div>;
}
