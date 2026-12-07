'use client';
import {motion,useReducedMotion} from 'framer-motion';
import {SURVEY_PARTS,PART_ORDER,NEED_MORE_ANSWERS,MIN_VALID_ANSWERS,type PartStyle,type SurveyPart} from '@/lib/player/survey';
import {CountUp,Transition} from './player-ui';

type Row=PartStyle&{line:string};

/**
 * Two-sided bar per area. The larger side is drawn stronger whichever pole it is;
 * at 50:50 both sides use the same strength. No pole has a "good" colour.
 */
export function StyleBars({style,compact}:{style:Record<string,Row>;compact?:boolean}){
 const reduced=useReducedMotion();
 return <ul className="pl-style" data-compact={compact||undefined}>
  {PART_ORDER.map((part:SurveyPart,i)=>{const s=style[part];const p=SURVEY_PARTS[part];if(!s)return null;
   const strong=s.a===null?null:s.a>s.b!?'a':s.a<s.b!?'b':'even';
   return <motion.li key={part} initial={reduced||compact?false:{opacity:0,y:14}} animate={{opacity:1,y:0}} transition={{delay:reduced?0:i*.08,duration:.32,ease:[.22,1,.36,1]}}>
    <p className="pl-style-part"><span>0{i+1}</span>{p.label}</p>
    {s.a===null?<p className="pl-style-empty">{NEED_MORE_ANSWERS} <small>유효 응답 {s.valid}개 · {MIN_VALID_ANSWERS}개 이상 필요</small></p>:<>
     <div className="pl-style-row" role="img" aria-label={`${p.label}: ${p.a} ${s.a}%, ${p.b} ${s.b}%`}>
      <span className="pl-style-side" data-side="a" data-strong={strong==='a'||strong==='even'||undefined}><b>{compact?`${s.a}%`:<CountUp value={s.a} format={v=>Math.round(v)+'%'}/>}</b>{p.a}</span>
      <div className="pl-style-bar" aria-hidden="true" data-even={strong==='even'||undefined}>
       <motion.i data-side="a" data-strong={strong==='a'||undefined} initial={reduced||compact?false:{width:'50%'}} animate={{width:s.a+'%'}} transition={{duration:reduced?0:.7,delay:reduced?0:.1+i*.08,ease:[.22,1,.36,1]}}/>
       <motion.i data-side="b" data-strong={strong==='b'||undefined} initial={reduced||compact?false:{width:'50%'}} animate={{width:s.b+'%'}} transition={{duration:reduced?0:.7,delay:reduced?0:.1+i*.08,ease:[.22,1,.36,1]}}/>
       <em/>
      </div>
      <span className="pl-style-side" data-side="b" data-strong={strong==='b'||strong==='even'||undefined}><b>{compact?`${s.b}%`:<CountUp value={s.b!} format={v=>Math.round(v)+'%'}/>}</b>{p.b}</span>
     </div>
     <p className="pl-style-line">{s.line}</p>
    </>}
    {s.na>0&&<small className="pl-style-na">해당 경험 없음 {s.na}문항은 계산에서 제외했습니다.</small>}
   </motion.li>;})}
 </ul>;
}

export function StyleResult({style,onNext,onBack}:{style:Record<string,Row>;onNext:()=>void;onBack:()=>void}){
 return <section className="pl-stage pl-style-result" aria-labelledby="pl-style-title">
  <p className="pl-eyebrow">BUSINESS STYLE · RESULT</p>
  <h1 id="pl-style-title" tabIndex={-1} className="pl-display"><span>우리 회사의 운영 스타일.</span></h1>
  <p className="pl-lead">최근 사업 운영 방식에 대한 응답을 바탕으로 분석한 결과입니다.</p>
  <StyleBars style={style}/>
  <p className="pl-quiet">퍼센트는 응답이 어느 쪽에 가까운지를 나타내는 비율입니다. 실제 예산 비중이나 경영 능력, 성공 가능성을 뜻하지 않으며 어느 한쪽이 더 좋은 방식이라는 의미도 아닙니다.</p>
  <Transition lines={['사업을 운영하는 방식은 확인했습니다.','이제, 실제 성과도 살펴볼까요?']} note="운영 방식과 실제 매출, 수익 구조를 함께 살펴보면 다음 성장에 필요한 조건을 확인할 수 있습니다." next="내 사업 현황 진단하기" onNext={onNext} onBack={onBack} backLabel="마지막 질문"/>
 </section>;
}
