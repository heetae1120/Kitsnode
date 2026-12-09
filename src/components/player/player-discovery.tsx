'use client';
import {useEffect,useId,useRef,useState,type KeyboardEvent} from 'react';
import Link from 'next/link';
import {Check,TrendingDown,TrendingUp,MoveRight} from 'lucide-react';
import {
 DISCOVERY_PARTS,DISCOVERY_QUESTION_COUNT,SCALE5,SCALE_NA,partQuestions,optionsFor,isVisible,detailFor,detailOpen,toggleChoice,withAnswer,missingAnswers,discoverySummary,discoveryAnswerList,
 type DiscoveryAnswer,type DiscoveryAnswers,type DiscoveryQuestion,
} from '@/lib/player/discovery';
import {PlayerNav,Transition} from './player-ui';

/** Intro of step 1. Same layout as the former survey intro: label, display type, five-part index. */
export function DiscoveryIntro({onStart,onBack,rediagnosis}:{onStart:()=>void;onBack:()=>void;rediagnosis?:boolean}){
 return <section className="pl-stage pl-survey-intro pl-discovery-intro" aria-labelledby="pl-discovery-intro-title">
  <p className="pl-eyebrow">BUSINESS DISCOVERY</p>
  <h1 id="pl-discovery-intro-title" tabIndex={-1} className="pl-display"><span>지금의 사업을 알아야,</span><span>다음 성장을 설계할 수 있습니다.</span></h1>
  <p className="pl-lead">현재 어떤 사업을 운영하고 있는지,<br/>무엇에 집중하고 있으며 앞으로 어떤 변화를 원하는지 알려주세요.<br/>사업의 현재 상황을 이해하는 것부터 시작합니다.</p>
  <ul className="pl-part-index" data-count="5">{DISCOVERY_PARTS.map((part,index)=><li key={part.key}><span>0{index+1}</span><b>{part.label}</b><small>{part.guide}</small></li>)}</ul>
  <ul className="pl-survey-notes">
   <li>현재 실제로 운영 중인 사업을 기준으로 답변해 주세요.</li>
   <li>아직 확인하지 못한 정보는 ‘미확인’, 경험하지 않은 활동은 ‘해당 경험 없음’을 선택할 수 있습니다.</li>
   {rediagnosis&&<li>이전 진단에서 답한 내용이 채워져 있어요. 달라진 부분만 고치면 됩니다.</li>}
  </ul>
  <PlayerNav next="사업 진단 시작하기" onNext={onStart} onBack={onBack} backLabel="인트로"/>
 </section>;
}

/**
 * One part of step 1 per screen (5 parts, 25 questions). Choice, multi-choice, five-point,
 * typed and conditional answers are mixed; nothing is scored.
 */
export function DiscoveryPartForm({index,answers,onChange,onNext,onBack}:{index:number;answers:DiscoveryAnswers;onChange:(a:DiscoveryAnswers)=>void;onNext:()=>void;onBack:()=>void}){
 const part=DISCOVERY_PARTS[index];
 const questions=partQuestions(part.key).filter(q=>isVisible(q,answers));
 const [showErrors,setShowErrors]=useState(false);
 const root=useRef<HTMLDivElement>(null);
 useEffect(()=>{setShowErrors(false);},[index]);
 const missing=new Set(showErrors?missingAnswers(part.key,answers):[]);
 const last=index===DISCOVERY_PARTS.length-1;
 function next(){
  const left=missingAnswers(part.key,answers);
  if(left.length){setShowErrors(true);requestAnimationFrame(()=>root.current?.querySelector<HTMLElement>(`[data-question="${left[0]}"] :is(input,textarea,button)`)?.focus());return;}
  onNext();
 }
 const set=(id:string,a:DiscoveryAnswer)=>onChange(withAnswer(answers,id,a));
 const percent=Math.round((index+1)/DISCOVERY_PARTS.length*100);
 return <section className="pl-stage pl-discovery" aria-labelledby="pl-discovery-title" ref={root}>
  <header className="pl-survey-top pl-discovery-top">
   <p><b>PART 0{index+1} / 0{DISCOVERY_PARTS.length}</b> {part.label}</p>
   <p className="pl-survey-count">진행률 {percent}%</p>
   <div className="pl-progress" role="progressbar" aria-label="사업 이해 진행률" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`5개 영역 중 ${index+1}번째 · ${percent}%`}><i style={{width:percent+'%'}}/></div>
  </header>
  <div className="pl-discovery-head">
   <p className="pl-eyebrow">{part.english}</p>
   <h1 id="pl-discovery-title" tabIndex={-1} className="pl-display pl-display-s"><span>{part.title[0]}</span><span>{part.title[1]}</span></h1>
   {part.lead&&<p className="pl-lead">{part.lead}</p>}
  </div>
  <form className="pl-dq-list" noValidate onSubmit={e=>{e.preventDefault();next();}}>
   {questions.map(q=><Question key={q.id} q={q} answers={answers} onSet={a=>set(q.id,a)} invalid={missing.has(q.id)}/>)}
   {showErrors&&missing.size>0&&<p className="pl-error-text pl-dq-summary" role="alert">응답하지 않은 질문 {missing.size}개가 있어요. 모르는 내용은 ‘미확인’이나 ‘해당 경험 없음’을 골라 주세요.</p>}
   <PlayerNav type="submit" next={last?'사업 이해 정리하기':'다음'} onBack={onBack} backLabel={index===0?'사업 이해 안내':'이전'}/>
  </form>
 </section>;
}

function Question({q,answers,onSet,invalid}:{q:DiscoveryQuestion;answers:DiscoveryAnswers;onSet:(a:DiscoveryAnswer)=>void;invalid:boolean}){
 const a=answers[q.id]??{};
 const id=useId();
 const helpId=q.help?id+'-help':undefined;
 const detail=detailFor(q);
 const open=detailOpen(q,a);
 return <fieldset className="pl-dq" data-question={q.id} data-invalid={invalid||undefined} aria-describedby={helpId}>
  <legend><span className="pl-q-number">{q.number}.</span> {q.question}</legend>
  {q.help&&<p id={helpId} className="pl-help">{q.help}</p>}
  {q.kind==='text'&&<TextAnswer q={q} a={a} onSet={onSet} id={id} invalid={invalid}/>}
  {(q.kind==='single'||q.kind==='dependent')&&<div className="pl-choice pl-dq-choice" data-trend={q.kind==='single'&&q.trend||undefined}><div>{optionsFor(q,answers).map(opt=>
   <button type="button" key={opt.key} aria-pressed={a.choice===opt.key} onClick={()=>onSet({choice:opt.key,...(a.choice===opt.key&&a.text?{text:a.text}:{})})}>
    {q.kind==='single'&&q.trend&&<TrendIcon k={opt.key}/>}{opt.label}{opt.hint&&<small> {opt.hint}</small>}
   </button>)}</div></div>}
  {q.kind==='multi'&&<MultiAnswer q={q} a={a} onSet={onSet}/>}
  {q.kind==='scale'&&<ScaleAnswer a={a} onSet={onSet} label={q.question}/>}
  {detail&&open&&<div className="mp-field pl-field pl-dq-detail"><div className="mp-field-label"><label htmlFor={id+'-detail'}>{detail.label}<small className="pl-optional"> 선택</small></label></div>
   <div className="mp-input-wrap"><input id={id+'-detail'} value={a.text??''} maxLength={detail.maxLength} placeholder={detail.placeholder} onChange={e=>onSet({...a,text:e.target.value})}/></div></div>}
  {q.id==='salesPeriod'&&a.choice==='preparing'&&<p className="pl-help pl-dq-note">아직 판매 전이라면 <Link href="/tools/start/">STARTER 상품 진단</Link>에서 판매가·원가·예산으로 첫 판매 가능성을 먼저 확인할 수도 있어요. PLAYER 진단은 그대로 이어서 진행할 수 있습니다.</p>}
  {invalid&&<p className="pl-error-text">{q.kind==='text'?'내용을 입력하거나 아래 항목을 선택해 주세요.':'하나를 선택해 주세요.'}</p>}
 </fieldset>;
}

function TrendIcon({k}:{k:string}){
 // Direction marks only: they are not sales figures or growth rates.
 if(k==='up')return <TrendingUp size={17} aria-hidden="true"/>;
 if(k==='down')return <TrendingDown size={17} aria-hidden="true"/>;
 if(k==='flat')return <MoveRight size={17} aria-hidden="true"/>;
 return null;
}

function TextAnswer({q,a,onSet,id,invalid}:{q:Extract<DiscoveryQuestion,{kind:'text'}>;a:DiscoveryAnswer;onSet:(a:DiscoveryAnswer)=>void;id:string;invalid:boolean}){
 const props={id:id+'-text',value:a.skipped?'':a.text??'',maxLength:q.maxLength,placeholder:q.placeholder,disabled:a.skipped,'aria-label':q.question,'aria-invalid':invalid||undefined,onChange:(e:{target:{value:string}})=>onSet({text:e.target.value})};
 return <div className="pl-dq-text">
  <div className={`mp-field pl-field${q.multiline?' pl-textarea':''}`}><div className="mp-input-wrap">{q.multiline?<textarea rows={3} {...props}/>:<input {...props}/>}</div>
   {(a.text?.length??0)>q.maxLength*.8&&!a.skipped&&<p className="pl-field-note">{a.text!.length} / {q.maxLength}자</p>}</div>
  {q.optional&&<button type="button" className="pl-unsure" aria-pressed={!!a.skipped} onClick={()=>onSet(a.skipped?{text:a.text}:{skipped:true,text:a.text})}>{a.skipped&&<Check size={15} aria-hidden="true"/>}{q.optional}</button>}
 </div>;
}

function MultiAnswer({q,a,onSet}:{q:Extract<DiscoveryQuestion,{kind:'multi'}>;a:DiscoveryAnswer;onSet:(a:DiscoveryAnswer)=>void}){
 const chosen=a.choices??[];
 const exclusiveChosen=chosen.some(k=>q.options.find(x=>x.key===k)?.exclusive);
 const full=!!q.max&&chosen.length>=q.max&&!exclusiveChosen;
 return <div className="pl-choice pl-dq-choice pl-dq-multi">
  <p className="pl-dq-count" aria-live="polite">{q.max?<><b>{chosen.length}</b> / {q.max}개 선택{full?' · 최대 개수를 선택했어요. 다른 항목을 고르려면 선택한 항목을 먼저 해제하세요.':''}</>:<>여러 개 선택할 수 있어요{chosen.length?<> · <b>{chosen.length}</b>개 선택</>:''}</>}</p>
  <div>{q.options.map(opt=>{const on=chosen.includes(opt.key);const blocked=full&&!on&&!opt.exclusive;
   return <button type="button" key={opt.key} aria-pressed={on} aria-disabled={blocked||undefined} data-exclusive={opt.exclusive||undefined} onClick={()=>{if(blocked)return;const next=toggleChoice(q,chosen,opt.key);onSet(next.length?{choices:next,...(a.text?{text:a.text}:{})}:{});}}>
    {on&&<Check size={15} aria-hidden="true"/>}{opt.label}{opt.hint&&<small> {opt.hint}</small>}
   </button>;})}</div>
 </div>;
}

/** Five circles from "전혀 그렇지 않아요" to "매우 그래요", and "해당 경험 없음" apart from the scale. */
function ScaleAnswer({a,onSet,label}:{a:DiscoveryAnswer;onSet:(a:DiscoveryAnswer)=>void;label:string}){
 const dots=useRef<(HTMLButtonElement|null)[]>([]);
 const index=SCALE5.findIndex(s=>s.key===a.choice);
 function key(e:KeyboardEvent){
  const step=e.key==='ArrowRight'||e.key==='ArrowDown'?1:e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:0;
  if(!step)return;e.preventDefault();
  const next=Math.max(0,Math.min(SCALE5.length-1,index<0?(step>0?0:SCALE5.length-1):index+step));
  onSet({choice:SCALE5[next].key});dots.current[next]?.focus();
 }
 return <div className="pl-likert">
  <div className="pl-likert-row" role="radiogroup" aria-label={label} onKeyDown={key}>
   {SCALE5.map((s,i)=><button type="button" role="radio" key={s.key} ref={el=>{dots.current[i]=el;}} aria-checked={a.choice===s.key} tabIndex={i===Math.max(0,index)?0:-1} onClick={()=>onSet({choice:s.key})}>
    <i aria-hidden="true">{a.choice===s.key&&<Check size={14}/>}</i><span>{s.label}</span>
   </button>)}
  </div>
  <button type="button" className="pl-unsure" aria-pressed={a.choice===SCALE_NA.key} onClick={()=>onSet({choice:SCALE_NA.key})}>{a.choice===SCALE_NA.key&&<Check size={15} aria-hidden="true"/>}{SCALE_NA.label}</button>
 </div>;
}

/** Key answers only: current → wished direction side by side, never a judgement. */
export function DiscoverySummaryList({answers,compact}:{answers:DiscoveryAnswers;compact?:boolean}){
 return <div className="pl-dsum" data-compact={compact||undefined}>
  {discoverySummary(answers).map((group,i)=><section key={group.key} aria-label={group.title}>
   <h3><span>0{i+1}</span>{group.title}</h3>
   <dl>{group.rows.map(row=><div key={row.label} data-pair={row.next!==undefined||undefined}>
    <dt>{row.label}</dt>
    {row.next===undefined?<dd>{row.value}</dd>:<dd><span><small>현재</small>{row.value}</span><i aria-hidden="true">→</i><span><small>희망</small>{row.next}</span></dd>}
   </div>)}</dl>
  </section>)}
 </div>;
}

/** Folded list of every answer (report and summary). */
export function DiscoveryAnswerTable({answers}:{answers:DiscoveryAnswers}){
 const list=discoveryAnswerList(answers);
 return <details className="pl-doc-answers"><summary>전체 {DISCOVERY_QUESTION_COUNT}문항 응답 보기</summary>
  <table className="pl-history"><tbody>{list.map(row=><tr key={row.number}><th><b>{row.number}</b> {row.question}</th><td>{row.answer}</td></tr>)}</tbody></table>
 </details>;
}

export function DiscoverySummary({answers,onNext,onBack,onEdit}:{answers:DiscoveryAnswers;onNext:()=>void;onBack:()=>void;onEdit:()=>void}){
 return <section className="pl-stage pl-discovery-summary" aria-labelledby="pl-dsum-title">
  <p className="pl-eyebrow">BUSINESS DISCOVERY · SUMMARY</p>
  <h1 id="pl-dsum-title" tabIndex={-1} className="pl-display"><span>사업의 현재를</span><span>확인했습니다.</span></h1>
  <p className="pl-lead">지금 운영하고 있는 사업과 앞으로 원하는 방향을 정리했습니다.</p>
  <DiscoverySummaryList answers={answers}/>
  <p className="pl-quiet">응답을 정리한 내용입니다. 아직 매출과 비용을 입력하기 전이라 수익성이나 성장 가능성은 판단하지 않았고, 현재와 희망 방향이 다르다는 것만으로 문제로 보지 않습니다. <button type="button" className="pl-link" onClick={onEdit}>응답 수정하기</button></p>
  <Transition lines={['원하는 성장 방향을 확인했습니다.','이제 그 목표를 숫자로 확인해 볼까요?']} next="성장 목표 설정하기" onNext={onNext} onBack={onBack} backLabel="해결 과제"/>
 </section>;
}
