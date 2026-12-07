'use client';
import {growthTarget,goalErrors,won,pct,koreanAmount,type GoalInput,type GrowthTarget} from '@/lib/player/analysis';
import {AnimatePresence,motion,useReducedMotion} from 'framer-motion';
import {STAGES,STAGE_ORDER,isRevenueStage,type BusinessScale,type StageChoice} from '@/lib/player/strategies';
import {NumberField,TextField,Choice,Transition,Metric,CountUp,toNum} from './player-ui';

export type GoalForm={business:string;category:string;currentAnnual:string;basis:'last12'|'annualized';targetAnnual:string;months:string};
export const emptyGoal:GoalForm={business:'',category:'',currentAnnual:'',basis:'last12',targetAnnual:'',months:'12'};
export const goalInput=(f:GoalForm):GoalInput=>({business:f.business,category:f.category.trim(),currentAnnual:toNum(f.currentAnnual),basis:f.basis,targetAnnual:toNum(f.targetAnnual),months:toNum(f.months)});

const QUICK=['6','12','24','36'] as const;

/** Bars at checkpoints of the planned path (an assumption), current and target marked. */
export function GrowthChart({g,compact}:{g:GrowthTarget;compact?:boolean}){
 const max=Math.max(g.current,g.target,1);
 const last=g.path.length-1;
 return <figure className="pl-growth-chart" data-compact={compact||undefined} data-direction={g.direction}>
  <figcaption>{g.pathKind==='compound'?`매월 ${pct(g.monthlyCompound??0,2)}씩 일정하게 성장한다고 가정한 목표 경로`:'현재 매출이 없어 같은 금액씩 늘어난다고 가정한 목표 경로'} · 예상 매출이 아닙니다</figcaption>
  <div className="pl-growth-bars" role="list" aria-label="기간별 목표 연환산 매출">
   {g.path.map((p,i)=><div key={p.month} role="listitem" className="pl-growth-bar" data-edge={i===0?'now':i===last?'goal':undefined} aria-label={`${i===0?'현재':i===last?'목표':p.month+'개월'} ${won(p.annual)}`}>
    <span className="pl-growth-value">{i===0||i===last?koreanAmount(p.annual):''}</span>
    <i style={{height:Math.max(1.5,p.annual/max*100)+'%'}}/>
    <span className="pl-growth-month">{i===0?'현재':i===last?`${p.month}개월`:`${p.month}`}</span>
   </div>)}
  </div>
 </figure>;
}

/**
 * Reference revenue stage, chosen by the user. Never inferred from the sales figure, and kept
 * apart from the actual current sales (a stage experienced in the past is labelled as such).
 */
function ScalePicker({scale,onChange,current}:{scale:BusinessScale;onChange:(s:BusinessScale)=>void;current:number|null}){
 const reduced=useReducedMotion();
 const stage=scale.stage;
 return <fieldset className="pl-group pl-scale-pick"><legend>사업 규모 단계 <small>선택</small></legend>
  <p className="pl-help">현재 연매출 또는 최근에 경험한 연매출과 가장 가까운 단계를 골라 주세요. 단계에 맞는 참고 전략을 함께 보여 드려요. 경영 수준을 평가하는 등급이 아닙니다.{current!==null&&current>0?` 입력한 현재 연매출: ${won(current)}`:''}</p>
  <Choice label="가장 가까운 매출 단계" value={stage} onChange={v=>onChange({...scale,stage:v as StageChoice})} options={[...STAGE_ORDER.map(k=>[k,STAGES[k].label] as const),['other','기타 · 직접 입력']]}/>
  {stage!==''&&<Choice label="이 단계의 기준" value={scale.basis} onChange={v=>onChange({...scale,basis:v})} options={[['current','현재 매출 기준'],['past','과거에 경험한 매출 기준']]}/>}
  {stage==='other'&&<div className="pl-grid pl-grid-2"><TextField id="pl-scale-note" label="매출 단계 직접 입력" value={scale.note} onChange={note=>onChange({...scale,note})} placeholder="예: 연매출 30억 원대" maxLength={40} optional/></div>}
  <AnimatePresence mode="wait" initial={false}>
   {isRevenueStage(stage)&&<motion.p key={stage} className="pl-stage-focus" initial={reduced?false:{opacity:0,y:8}} animate={{opacity:1,y:0}} exit={reduced?undefined:{opacity:0,y:-6}} transition={{duration:.24}}>
    <b>{STAGES[stage].label}에서 함께 살펴볼 것</b>{STAGES[stage].focus}
   </motion.p>}
   {stage==='other'&&<motion.p key="other" className="pl-stage-focus" initial={reduced?false:{opacity:0}} animate={{opacity:1}} exit={reduced?undefined:{opacity:0}}>세 단계 중 가까운 단계가 없으면 단계별 참고 전략은 표시하지 않고, 실제 입력한 숫자를 기준으로 분석합니다.</motion.p>}
  </AnimatePresence>
 </fieldset>;
}

export function PlayerGoal({form,onChange,scale,onScale,onNext,onBack,showErrors}:{form:GoalForm;onChange:(f:GoalForm)=>void;scale:BusinessScale;onScale:(s:BusinessScale)=>void;onNext:()=>void;onBack:()=>void;showErrors:boolean}){
 const input=goalInput(form);
 const errors=showErrors?goalErrors(input):{};
 const g=growthTarget(input);
 const set=(key:keyof GoalForm)=>(value:string)=>onChange({...form,[key]:value});
 const quick=QUICK.includes(form.months as typeof QUICK[number]);
 return <section className="pl-stage pl-goal" aria-labelledby="pl-goal-title">
  <p className="pl-eyebrow">STEP 02 · GROWTH TARGET</p>
  <h1 id="pl-goal-title" tabIndex={-1} className="pl-display"><span>당신의 사업은</span><span>어디까지 성장하고 싶나요?</span></h1>
  <form className="pl-form" noValidate onSubmit={e=>{e.preventDefault();onNext();}}>
   <div className="pl-grid pl-grid-2">
    <TextField id="pl-business" label="사업명 또는 브랜드명" value={form.business} onChange={set('business')} placeholder="예: 키츠 리빙" error={errors.business}/>
    <TextField id="pl-category" label="주요 판매 상품 또는 사업 분야" value={form.category} onChange={set('category')} placeholder="예: 가습기" optional/>
   </div>
   <Choice label="현재 연매출 기준" value={form.basis} onChange={v=>onChange({...form,basis:v})} options={[['last12','최근 12개월 실제 매출'],['annualized','최근 월평균 매출 × 12']]}/>
   <p className="pl-help">{form.basis==='last12'?'지난 12개월 동안 실제로 발생한 매출 합계입니다.':'운영 기간이 12개월 미만이면 이 기준을 선택하세요. 누적 매출이 아니라 최근 월평균을 1년으로 환산한 값입니다.'}</p>
   <div className="pl-grid pl-grid-2">
    <NumberField id="pl-current" label="현재 연매출" value={form.currentAnnual} onChange={set('currentAnnual')} error={errors.currentAnnual}/>
    <NumberField id="pl-target" label="목표 연매출" value={form.targetAnnual} onChange={set('targetAnnual')} error={errors.targetAnnual} help="목표 시점에 도달하고 싶은 1년 매출 규모입니다. 기간 동안 쌓을 누적 매출과는 다른 개념이에요."/>
   </div>
   <ScalePicker scale={scale} onChange={onScale} current={input.currentAnnual}/>
   <div className="pl-months">
    <Choice label="목표 달성 기간" value={quick?form.months:'custom'} onChange={v=>onChange({...form,months:v==='custom'?'':v})} options={[...QUICK.map(m=>[m,`${m}개월`] as const),['custom','직접 입력']]}/>
    {!quick&&<NumberField id="pl-months" label="기간 직접 입력" value={form.months} onChange={set('months')} unit="개월" amount={false} inputMode="numeric" error={errors.months} placeholder="1~120"/>}
   </div>
  </form>
  {g&&<div className="pl-result" aria-live="polite">
   <dl className="pl-metrics">
    <Metric label="현재 연매출" value={<CountUp value={g.current} format={won}/>} note={koreanAmount(g.current)}/>
    <Metric label="목표 연매출" value={<CountUp value={g.target} format={won}/>} note={koreanAmount(g.target)}/>
    <Metric label={g.gap>=0?'필요한 매출 증가액':'목표가 현재보다 낮은 금액'} value={won(Math.abs(g.gap))} tone={g.gap<0?'neg':undefined}/>
    <Metric label="목표 성장률" big value={g.growthRate===null?'계산 불가':pct(g.growthRate)} note={g.growthRate===null?'현재 매출이 0원이라 성장률 대신 증가액으로 봅니다.':`${g.months}개월 기준`} tone={g.growthRate!==null&&g.growthRate<0?'neg':undefined}/>
   </dl>
   <GrowthChart g={g}/>
   {g.direction==='down'&&<p className="pl-notice">목표가 현재보다 낮습니다. 사업 규모를 줄이는 계획이라면 그대로 진행해도 됩니다.</p>}
  </div>}
  <Transition lines={['매출을 늘리는 것만으로 충분할까요?','지금의 사업에서 실제로 얼마가 남는지 확인합니다.']} next="현재 사업 구조 확인하기" onNext={onNext} onBack={onBack} backLabel="운영 스타일"/>
 </section>;
}
