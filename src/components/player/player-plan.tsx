'use client';
import {useId} from 'react';
import {motion,useReducedMotion} from 'framer-motion';
import {SURVEY_PARTS} from '@/lib/player/survey';
import {STAGES,STRATEGY_STATUS,isRevenueStage,type BusinessScale,type StageStrategy} from '@/lib/player/strategies';
import {PLAN_PHASES,OWNER_KINDS,planFrom,ownerLabel,type ActionPlan,type PlanSuggestion} from '@/lib/player/plan';
import {Choice,PlayerNav,TextField} from './player-ui';

/** Stage × style strategies to review, shown on the growth step and in the report. */
export function StageStrategies({scale,strategies,compact}:{scale?:BusinessScale;strategies:StageStrategy[];compact?:boolean}){
 const reduced=useReducedMotion();
 const stage=scale?.stage;
 if(!isRevenueStage(stage))return compact?<p className="pl-doc-note">{stage==='other'?'기타 매출 단계를 선택해 단계별 참고 전략은 표시하지 않았습니다.':'매출 단계를 선택하지 않아 단계별 참고 전략은 표시하지 않았습니다.'}</p>:null;
 return <section className="pl-strategies" aria-labelledby="pl-strategy-title" data-compact={compact||undefined}>
  {compact?<h5 id="pl-strategy-title">{STAGES[stage].label} · 운영 스타일별 참고 전략</h5>:<h2 id="pl-strategy-title"><span>{STAGES[stage].label}의 사업이라면,</span><em>지금 운영 방식에서 검토해 볼 전략입니다.</em></h2>}
  {strategies.length===0?<p className="pl-quiet">운영 스타일을 계산할 수 있는 영역이 없어 참고 전략을 표시하지 않았습니다.</p>:
  <ol>{strategies.map((s,i)=><motion.li key={s.part} initial={reduced||compact?false:{opacity:0,y:12}} whileInView={{opacity:1,y:0}} viewport={{once:true,amount:.4}} transition={{delay:reduced?0:i*.07,duration:.3}}>
   <span>{SURVEY_PARTS[s.part].label}<small>{s.leanLabel}</small></span><p>{s.text}</p>
  </motion.li>)}</ol>}
  <p className="pl-doc-note">사업 규모와 운영 스타일에 따라 함께 검토할 만한 과제이며, 실제 사업의 문제를 확정한 결과가 아닙니다.{STRATEGY_STATUS==='draft'?' 단계별 전략 문구는 최신 설문에 맞춰 새로 구성한 초안입니다.':''}{scale?.basis==='past'?' 과거에 경험한 매출 단계를 기준으로 했습니다.':''}</p>
 </section>;
}

function Field({id,label,value,onChange,placeholder,rows=2,maxLength=200}:{id:string;label:string;value:string;onChange:(v:string)=>void;placeholder?:string;rows?:number;maxLength?:number}){
 return <div className="mp-field pl-field pl-textarea"><div className="mp-field-label"><label htmlFor={id}>{label}</label></div>
  <div className="mp-input-wrap"><textarea id={id} rows={rows} maxLength={maxLength} value={value} placeholder={placeholder} onChange={e=>onChange(e.target.value)}/></div></div>;
}

/** Day-range timeline. Phases the user left empty show the phase name only, never a date. */
export function PlanTimeline({plan}:{plan:ActionPlan}){
 const reduced=useReducedMotion();
 return <div className="pl-timeline">
  <ol>{PLAN_PHASES.map((ph,i)=><motion.li key={ph.key} initial={reduced?false:{opacity:0,x:-10}} animate={{opacity:1,x:0}} transition={{delay:reduced?0:i*.08}}>
   <b>{ph.range}</b><span>{ph.label}</span><p>{plan.phases[ph.key].trim()||'세부 내용 미작성'}</p>
  </motion.li>)}</ol>
  <div className="pl-timeline-goal"><span>90일 뒤 확인할 지표</span><b>{plan.metric.trim()||'지표 미정'}</b>
   <p><span>현재 <strong>{plan.current.trim()||'미확인'}</strong></span><i aria-hidden="true">→</i><span>목표 <strong>{plan.target.trim()||'미정'}</strong></span></p></div>
 </div>;
}

export function PlayerPlan({plan,suggestions,onChange,onNext,onSkip,onBack}:{plan:ActionPlan|null;suggestions:PlanSuggestion[];onChange:(p:ActionPlan|null)=>void;onNext:()=>void;onSkip:()=>void;onBack:()=>void}){
 const id=useId();
 const selected=plan?plan.source==='custom'?'custom':`${plan.source}:${plan.ref}`:'';
 const set=<K extends keyof ActionPlan>(key:K)=>(value:ActionPlan[K])=>plan&&onChange({...plan,[key]:value});
 const findingOptions=suggestions.filter(s=>s.source==='finding'),strategyOptions=suggestions.filter(s=>s.source==='strategy');
 const pick=(s:PlanSuggestion|null)=>onChange(planFrom(s));
 return <section className="pl-stage pl-plan" aria-labelledby="pl-plan-title">
  <p className="pl-eyebrow">90-DAY ACTION PLAN · 선택</p>
  <h1 id="pl-plan-title" tabIndex={-1} className="pl-display"><span>앞으로 90일.</span><em>한 가지만 바꾼다면?</em></h1>
  <p className="pl-lead">우리 사업의 매출, 이익, 운영 방식에 가장 큰 차이를 만들 수 있는 과제를 선택해 보세요.</p>
  <p className="pl-quiet">실행 계획은 선택 사항입니다. 작성하지 않아도 종합 진단서를 볼 수 있어요.</p>

  <div className="pl-plan-pick" role="radiogroup" aria-labelledby={id+'-pick'}>
   <p id={id+'-pick'} className="pl-choice-label">01 · 가장 먼저 바꿀 문제</p>
   {findingOptions.length>0&&<p className="pl-plan-group">진단에서 확인된 점검 사항</p>}
   {findingOptions.map(s=><button type="button" role="radio" key={s.ref} aria-checked={selected===`finding:${s.ref}`} onClick={()=>pick(s)}><b>{s.problem}</b><small>{s.evidence}</small></button>)}
   {strategyOptions.length>0&&<p className="pl-plan-group">매출 단계별 참고 전략</p>}
   {strategyOptions.map(s=><button type="button" role="radio" key={s.ref} aria-checked={selected===`strategy:${s.ref}`} onClick={()=>pick(s)}><b>{s.problem}</b></button>)}
   <button type="button" role="radio" aria-checked={selected==='custom'} onClick={()=>pick(null)}><b>직접 작성하기</b><small>다른 문제를 정하고 싶다면 직접 적어 주세요.</small></button>
  </div>

  {plan&&<form className="pl-form pl-plan-form" noValidate onSubmit={e=>{e.preventDefault();onNext();}}>
   <Field id="pl-plan-problem" label="01 · 가장 먼저 바꿀 문제" value={plan.problem} onChange={set('problem')} placeholder="예: 할인 요청에 대한 대표 승인을 기다리느라 견적 발송이 늦어진다"/>
   <div className="pl-plan-evidence">
    <Choice label="02 · 이 문제를 보여주는 최근 사례 또는 수치" value={plan.evidenceSource} onChange={v=>onChange({...plan,evidenceSource:v,evidence:v==='unknown'?'':plan.evidence})} options={[...(plan.source==='finding'?[['diagnosis','진단 결과 수치']] as const:[]),['user','직접 작성'],['unknown','미확인으로 두기']]}/>
    {plan.evidenceSource==='diagnosis'&&<p className="pl-stage-focus"><b>진단 결과에서 불러온 수치</b>{plan.evidence}</p>}
    {plan.evidenceSource==='user'&&<Field id="pl-plan-evidence" label="최근 사례 또는 수치" value={plan.evidence} onChange={set('evidence')} placeholder="예: 견적 발송까지 평균 2일 걸림" maxLength={300}/>}
   </div>
   <Field id="pl-plan-action" label="03 · 앞으로 2주 안에 실행할 첫 행동" value={plan.firstAction} onChange={v=>onChange({...plan,firstAction:v,phases:{...plan.phases,d14:plan.phases.d14===plan.firstAction?v:plan.phases.d14}})} placeholder="작고 구체적인 행동 하나"/>
   <div className="pl-plan-owner">
    <Choice label="04 · 실행 책임자" value={plan.ownerKind} onChange={v=>onChange({...plan,ownerKind:v})} options={OWNER_KINDS}/>
    {plan.ownerKind!==''&&<TextField id="pl-plan-owner" label={plan.ownerKind==='custom'?'책임자 직접 입력':'이름 또는 역할 (선택)'} value={plan.owner} onChange={set('owner')} maxLength={60} optional={plan.ownerKind!=='custom'}/>}
   </div>
   <fieldset className="pl-group"><legend>05 · 90일 뒤 확인할 지표와 목표</legend>
    <div className="pl-grid pl-grid-3">
     <TextField id="pl-plan-metric" label="지표" value={plan.metric} onChange={set('metric')} placeholder="예: 견적 발송 소요 시간" maxLength={60}/>
     <TextField id="pl-plan-current" label="현재" value={plan.current} onChange={set('current')} placeholder="모르면 비워 두세요" maxLength={40} optional/>
     <TextField id="pl-plan-target" label="목표" value={plan.target} onChange={set('target')} placeholder="직접 정해 주세요" maxLength={40} optional/>
    </div>
    {plan.current&&plan.evidenceSource==='diagnosis'&&plan.source==='finding'&&<p className="pl-help">현재값은 이번 진단에서 계산된 값입니다. 목표값은 직접 정해 주세요.</p>}
   </fieldset>
   <fieldset className="pl-group"><legend>실행 일정 <small>선택 · 과제에 맞게 고쳐 쓰세요</small></legend>
    <div className="pl-grid pl-grid-3">{PLAN_PHASES.map(ph=><Field key={ph.key} id={`pl-plan-${ph.key}`} label={`${ph.range} · ${ph.label}`} value={plan.phases[ph.key]} onChange={v=>onChange({...plan,phases:{...plan.phases,[ph.key]:v}})}/>)}</div>
   </fieldset>
   <PlanTimeline plan={plan}/>
   <p className="pl-quiet">책임자 {ownerLabel(plan)} · 작성하지 않은 실행일과 목표는 진단서에 확정된 일정처럼 표시하지 않습니다.</p>
  </form>}
  <div className="pl-plan-actions">
   <PlayerNav next={plan&&plan.problem.trim()?'실행 계획 담아 진단서 보기':'실행 계획 없이 진단서 보기'} onNext={plan&&plan.problem.trim()?onNext:onSkip} onBack={onBack} backLabel="광고 효율"/>
   {plan&&<button type="button" className="pl-link" onClick={()=>onChange(null)}>선택 취소하기</button>}
  </div>
 </section>;
}
