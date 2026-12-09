'use client';
import {useEffect,useRef,useState,type KeyboardEvent} from 'react';
import {AnimatePresence,motion,useReducedMotion} from 'framer-motion';
import {Check} from 'lucide-react';
import {SURVEY_PARTS,SURVEY_PERIODS,PART_ORDER,SCALE,activeSurveyItems,type SurveyAnswer,type SurveyAnswers,type SurveyPeriod} from '@/lib/player/survey';
import {Choice,PlayerNav} from './player-ui';

/**
 * Intro of BUSINESS STYLE (/tools/style/). The 20 questions and their calculation are the survey
 * that used to be PLAYER step 1, unchanged; only the framing is the separate service's.
 */
export function SurveyIntro({period,onPeriod,onStart,onBack,backLabel='진단 선택'}:{period:SurveyPeriod;onPeriod:(p:SurveyPeriod)=>void;onStart:()=>void;onBack:()=>void;backLabel?:string}){
 const items=activeSurveyItems();
 return <section className="pl-stage pl-survey-intro" aria-labelledby="pl-survey-intro-title">
  <p className="pl-eyebrow">BUSINESS STYLE · {items.length} QUESTIONS</p>
  <h1 id="pl-survey-intro-title" tabIndex={-1} className="pl-display"><span>당신은 어떤 방식으로</span><span>사업을 운영하나요?</span></h1>
  <p className="pl-lead">정답은 없습니다.<br/>지금까지의 선택과 판단을 돌아보며 나만의 사업 운영 스타일을 발견해 보세요.</p>
  <ul className="pl-part-index">{PART_ORDER.map((key,index)=>{const part=SURVEY_PARTS[key];return <li key={key}><span>0{index+1}</span><b>{part.label}</b><small>{part.a} ↔ {part.b} · {items.filter(i=>i.part===key).length}문항</small></li>;})}</ul>
  <Choice label="운영 기간" value={period} onChange={onPeriod} options={[['recent-3m','3개월 이상 운영했어요'],['since-start','운영한 지 3개월이 안 됐어요']]}/>
  <ul className="pl-survey-notes">
   <li>{period==='since-start'?'운영한 지 3개월이 안 됐다면 지금까지의 운영 경험을 기준으로 답해 주세요.':`응답 기준: ${SURVEY_PERIODS[period]} 동안 실제로 운영한 사업을 떠올려 주세요.`}</li>
   <li>1인 기업이라면 조직 운영 질문에서 외주사나 협업 파트너와 일하는 방식을 떠올려 주세요.</li>
   <li>각 질문은 A와 B 중 우리 회사에 더 가까운 정도를 5단계로 고릅니다. 해 본 적 없는 일은 ‘해당 경험이 없어요’를 선택하세요.</li>
  </ul>
  <PlayerNav next="나의 사업 스타일 찾기" onNext={onStart} onBack={onBack} backLabel={backLabel}/>
 </section>;
}

const LEAN=SCALE.filter(s=>s.score!==null);
/** Circle size follows the strength of the answer: strong ends large, the middle smallest. */
const SIZE:Record<string,'l'|'m'|'s'>={a2:'l',a1:'m',mid:'s',b1:'m',b2:'l'};

/**
 * One question at a time. A on the left, B on the right, five circles in between.
 * Pointer/Enter/Space: choose and move on. Arrow keys: change the choice without moving on.
 */
export function SurveyFlow({answers,onAnswer,index,onIndex,onDone,onExit}:{answers:SurveyAnswers;onAnswer:(id:string,a:SurveyAnswer)=>void;index:number;onIndex:(i:number)=>void;onDone:()=>void;onExit:()=>void}){
 const items=activeSurveyItems();
 const item=items[Math.min(index,items.length-1)];
 const reduced=useReducedMotion();
 const [direction,setDirection]=useState(1);
 const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const heading=useRef<HTMLHeadingElement>(null);
 const dots=useRef<(HTMLButtonElement|null)[]>([]);
 useEffect(()=>()=>clearTimeout(timer.current),[]);
 useEffect(()=>{heading.current?.focus({preventScroll:true});},[index]);
 const part=SURVEY_PARTS[item.part];
 const partItems=items.filter(i=>i.part===item.part);
 const partIndex=partItems.indexOf(item);
 const answered=items.filter(i=>answers[i.id]!==undefined).length;
 const current=answers[item.id];
 function go(next:number){
  clearTimeout(timer.current);
  if(next<0){onExit();return;}
  if(next>=items.length){onDone();return;}
  setDirection(next>index?1:-1);onIndex(next);
 }
 function choose(value:SurveyAnswer,advance=true){
  onAnswer(item.id,value);
  clearTimeout(timer.current);
  if(advance)timer.current=setTimeout(()=>go(index+1),reduced?0:320);
 }
 function onKey(e:KeyboardEvent<HTMLDivElement>){
  const step=e.key==='ArrowRight'||e.key==='ArrowDown'?1:e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:0;
  if(!step)return;
  e.preventDefault();
  const from=LEAN.findIndex(s=>s.value===current);
  const next=Math.max(0,Math.min(LEAN.length-1,from<0?(step>0?0:LEAN.length-1):from+step));
  choose(LEAN[next].value,false);
  dots.current[next]?.focus();
 }
 const focusIndex=Math.max(0,LEAN.findIndex(s=>s.value===current));
 return <section className="pl-stage pl-survey" aria-labelledby="pl-question">
  <header className="pl-survey-top">
   <p><b>PART 0{PART_ORDER.indexOf(item.part)+1} · {part.english}</b> {part.label} <span>{partIndex+1} / {partItems.length}</span></p>
   <p className="pl-survey-count" aria-live="polite">전체 {index+1} / {items.length}</p>
   <div className="pl-progress" role="progressbar" aria-label="설문 진행률" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={answered} aria-valuetext={`${items.length}문항 중 ${answered}문항 응답`}><i style={{width:answered/items.length*100+'%'}}/></div>
   <ol className="pl-part-track" aria-hidden="true">{PART_ORDER.map(p=><li key={p} data-current={p===item.part||undefined} data-done={items.filter(i=>i.part===p).every(i=>answers[i.id]!==undefined)||undefined}>{SURVEY_PARTS[p].label}</li>)}</ol>
  </header>
  <AnimatePresence mode="popLayout" initial={false} custom={direction}>
   <motion.div key={item.id} className="pl-question" custom={direction}
    initial={reduced?false:{opacity:0,x:direction*36}} animate={{opacity:1,x:0}} exit={reduced?undefined:{opacity:0,x:-direction*24,pointerEvents:'none',transition:{duration:.14}}}
    transition={{duration:reduced?0:.24,ease:[.22,1,.36,1]}}>
    <h1 id="pl-question" ref={heading} tabIndex={-1}><span className="pl-q-number">Q{partIndex+1}.</span> {item.question}</h1>
    <div className="pl-poles">
     <div className="pl-pole" data-side="a" data-active={current==='a2'||current==='a1'||undefined}><small>A · {part.a}</small><p>{item.a}</p></div>
     <div className="pl-pole" data-side="b" data-active={current==='b2'||current==='b1'||undefined}><small>B · {part.b}</small><p>{item.b}</p></div>
    </div>
    <div className="pl-scale">
     <span className="pl-scale-end" aria-hidden="true">A</span>
     <div className="pl-dots" role="radiogroup" aria-labelledby="pl-question" onKeyDown={onKey}>
      {LEAN.map((s,i)=><button type="button" role="radio" key={s.value} ref={el=>{dots.current[i]=el;}} className="pl-dot" data-size={SIZE[s.value]} aria-checked={current===s.value}
       tabIndex={i===focusIndex?0:-1} aria-label={`${s.label}${s.value.startsWith('a')?` — ${item.a}`:s.value.startsWith('b')?` — ${item.b}`:''}`} onClick={()=>choose(s.value)}>
       <i aria-hidden="true">{current===s.value&&<Check size={16}/>}</i><span>{s.label}</span>
      </button>)}
     </div>
     <span className="pl-scale-end" aria-hidden="true">B</span>
    </div>
    <p className="pl-scale-status" aria-live="polite">{current?SCALE.find(s=>s.value===current)!.label:'가까운 정도를 선택해 주세요.'}</p>
    <button type="button" className="pl-unsure" aria-pressed={current==='na'} onClick={()=>choose('na')}>{current==='na'&&<Check size={15} aria-hidden="true"/>}해당 경험이 없어요</button>
   </motion.div>
  </AnimatePresence>
  <PlayerNav next={index===items.length-1?'설문 완료':'다음 질문'} onNext={()=>go(index+1)} onBack={()=>go(index-1)} backLabel={index===0?'설문 안내':'이전 질문'} disabled={current===undefined}/>
 </section>;
}
