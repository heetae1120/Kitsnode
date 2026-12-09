'use client';
import {motion,useReducedMotion} from 'framer-motion';
import {SURVEY_PARTS,PART_ORDER,NEED_MORE_ANSWERS,MIN_VALID_ANSWERS,type PartStyle,type SurveyPart} from '@/lib/player/survey';
import {CountUp} from './player-ui';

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
