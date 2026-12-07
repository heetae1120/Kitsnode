'use client';
import {useEffect,useRef,useState} from 'react';
import {AnimatePresence,motion,useReducedMotion} from 'framer-motion';
import {Check} from 'lucide-react';
import {SURVEY_PARTS,activeSurveyItems,type SurveyAnswer,type SurveyAnswers} from '@/lib/player/survey';
import {PlayerNav} from './player-ui';

export function SurveyIntro({onStart,onBack}:{onStart:()=>void;onBack:()=>void}){
 return <section className="pl-stage pl-survey-intro" aria-labelledby="pl-survey-intro-title">
  <p className="pl-eyebrow">BUSINESS DNA · 20 QUESTIONS</p>
  <h1 id="pl-survey-intro-title" tabIndex={-1} className="pl-display"><span>지금까지,</span><span>어떤 방식으로 사업을 운영해 왔나요?</span></h1>
  <p className="pl-lead">최근 6개월 동안 실제로 운영한 사업을 기준으로 응답해 주세요.<br/>정답은 없습니다. 당신의 사업을 더 정확하게 이해하기 위한 질문입니다.</p>
  <ul className="pl-part-index">{Object.entries(SURVEY_PARTS).map(([key,part],index)=><li key={key}><span>0{index+1}</span><b>{part.label}</b><small>{activeSurveyItems().filter(i=>i.part===key).length}문항</small></li>)}</ul>
  <PlayerNav next="운영 방식 진단 시작하기" onNext={onStart} onBack={onBack} backLabel="인트로"/>
 </section>;
}

/**
 * One question at a time. Choosing an answer shows the selection and moves on shortly after;
 * the next question is usable immediately (the exit motion never blocks input).
 */
export function SurveyFlow({answers,onAnswer,index,onIndex,onDone,onExit}:{answers:SurveyAnswers;onAnswer:(id:string,a:SurveyAnswer)=>void;index:number;onIndex:(i:number)=>void;onDone:()=>void;onExit:()=>void}){
 const items=activeSurveyItems();
 const item=items[Math.min(index,items.length-1)];
 const reduced=useReducedMotion();
 const [direction,setDirection]=useState(1);
 const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const heading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>()=>clearTimeout(timer.current),[]);
 useEffect(()=>{heading.current?.focus({preventScroll:true});},[index]);
 const part=SURVEY_PARTS[item.part];
 const partItems=items.filter(i=>i.part===item.part);
 const answered=items.filter(i=>answers[i.id]!==undefined).length;
 function go(next:number){
  clearTimeout(timer.current);
  if(next<0){onExit();return;}
  if(next>=items.length){onDone();return;}
  setDirection(next>index?1:-1);onIndex(next);
 }
 function choose(value:SurveyAnswer){
  onAnswer(item.id,value);
  clearTimeout(timer.current);
  timer.current=setTimeout(()=>go(index+1),reduced?0:260);
 }
 const current=answers[item.id];
 return <section className="pl-stage pl-survey" aria-labelledby="pl-question">
  <header className="pl-survey-top">
   <p><b>{part.english}</b> {part.label} <span>{partItems.indexOf(item)+1} / {partItems.length}</span></p>
   <p className="pl-survey-count" aria-live="polite">전체 {index+1} / {items.length}{item.source==='extension'&&<small> · 확장 문항</small>}</p>
   <div className="pl-progress" role="progressbar" aria-label="설문 진행률" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={answered}><i style={{width:answered/items.length*100+'%'}}/></div>
  </header>
  <AnimatePresence mode="popLayout" initial={false} custom={direction}>
   <motion.div key={item.id} className="pl-question" custom={direction}
    initial={reduced?false:{opacity:0,x:direction*36}} animate={{opacity:1,x:0}} exit={reduced?undefined:{opacity:0,x:-direction*24,pointerEvents:'none',transition:{duration:.14}}}
    transition={{duration:reduced?0:.22,ease:[.22,1,.36,1]}}>
    <h1 id="pl-question" ref={heading} tabIndex={-1}><span className="pl-q-number">Q{partItems.indexOf(item)+1}.</span> {item.question}</h1>
    <div className="pl-options" role="group" aria-labelledby="pl-question">
     {(['a','b'] as const).map(key=>{const option=item[key];const selected=current===key;return <button type="button" key={key} className="pl-option" aria-pressed={selected} onClick={()=>choose(key)}>
      <span className="pl-option-key" aria-hidden="true">{selected?<Check size={18}/>:key.toUpperCase()}</span><span>{option.label}</span>
     </button>;})}
    </div>
    <button type="button" className="pl-unsure" aria-pressed={current==='unsure'} onClick={()=>choose('unsure')}>{current==='unsure'&&<Check size={15} aria-hidden="true"/>}해당 없음 · 판단하기 어려움</button>
   </motion.div>
  </AnimatePresence>
  <PlayerNav next={index===items.length-1?'설문 완료':'다음 질문'} onNext={()=>go(index+1)} onBack={()=>go(index-1)} backLabel={index===0?'설문 안내':'이전 질문'} disabled={current===undefined}/>
 </section>;
}

export function SurveyDone({onNext,onBack}:{onNext:()=>void;onBack:()=>void}){
 return <section className="pl-stage pl-survey-done" aria-labelledby="pl-done-title">
  <p className="pl-eyebrow">BUSINESS DNA · COMPLETE</p>
  <h1 id="pl-done-title" tabIndex={-1} className="pl-display"><span>사업을 운영하는 방식은 확인했습니다.</span><em>이제, 사업의 현재를 숫자로 살펴볼까요?</em></h1>
  <p className="pl-lead">현재 매출과 목표 매출을 바탕으로<br/>다음 성장에 필요한 조건을 확인합니다.</p>
  <p className="pl-quiet">설문 응답은 사업 실적이 아니라 운영 방식에 대한 답변입니다. 종합 진단서에서 실제 수치와 함께 살펴봅니다.</p>
  <PlayerNav next="성장 목표 설정하기" onNext={onNext} onBack={onBack} backLabel="마지막 질문"/>
 </section>;
}
