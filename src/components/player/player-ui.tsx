'use client';
import React,{useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {animate,useReducedMotion} from 'framer-motion';
import {ArrowLeft,ArrowRight,Check} from 'lucide-react';
import {FormattedNumberInput} from '../formatted-number-input';
import {koreanAmount} from '@/lib/player/analysis';

export const PLAYER_STEPS=['운영 방식','성장 목표','사업 현황','성장 분석','종합 진단'] as const;

export function PlayerSteps({current}:{current:number}){
 return <ol className="mp-steps pl-steps" aria-label="진단 진행 단계">{PLAYER_STEPS.map((label,index)=><li key={label} aria-current={current===index+1?'step':undefined} data-complete={current>index+1||undefined}>
  <span className="mp-step-number" aria-hidden="true">{current>index+1?<Check size={18}/>:index+1}</span><b>{label}</b>
 </li>)}</ol>;
}

/**
 * The shared input swaps the formatted text for the raw digits on focus, which drops the select-all a browser
 * applies when tabbing into a filled field (typing would then append). Re-select after that swap, PLAYER only.
 */
function keepSelectAll(event:React.FocusEvent<HTMLInputElement>){
 const el=event.currentTarget;
 if(el.value&&el.selectionStart===0&&el.selectionEnd===el.value.length)requestAnimationFrame(()=>{if(document.activeElement===el)el.select();});
}

/** Number input with the shared formatter, a unit and an 억/만원 helper for amounts. */
export function NumberField({id,label,value,onChange,unit='원',hint,optional,error,placeholder,help,amount=unit==='원',inputMode}:{id:string;label:string;value:string;onChange:(v:string)=>void;unit?:string;hint?:ReactNode;optional?:boolean;error?:string;placeholder?:string;help?:string;amount?:boolean;inputMode?:'numeric'|'decimal'}){
 const n=value===''?null:Number(value);
 const helper=amount&&n!==null&&Number.isFinite(n)&&Math.abs(n)>=10000?koreanAmount(n):'';
 const describedBy=[help&&`${id}-help`,helper&&`${id}-amount`,error&&`${id}-error`].filter(Boolean).join(' ')||undefined;
 return <div className="mp-field pl-field" data-invalid={error?true:undefined}>
  <div className="mp-field-label"><label htmlFor={id}>{label}{optional&&<small className="pl-optional"> 선택</small>}</label></div>
  <div className="mp-input-wrap"><FormattedNumberInput id={id} value={value} onValueChange={onChange} placeholder={placeholder??(unit==='원'?'금액 입력':unit==='%'?'비율 입력':'수량 입력')} inputMode={inputMode} aria-invalid={error?true:undefined} aria-describedby={describedBy} onFocus={keepSelectAll}/><span>{unit}</span></div>
  <p className="pl-field-note" aria-live="polite">{error?<span id={`${id}-error`} className="pl-error-text">{error}</span>:helper?<span id={`${id}-amount`}>{helper}</span>:optional&&value===''?<span>비워 두면 ‘미확인’으로 표시해요.</span>:hint??null}</p>
  {help&&<p id={`${id}-help`} className="pl-help">{help}</p>}
 </div>;
}

export function TextField({id,label,value,onChange,placeholder,error,maxLength=100,optional}:{id:string;label:string;value:string;onChange:(v:string)=>void;placeholder?:string;error?:string;maxLength?:number;optional?:boolean}){
 return <div className="mp-field pl-field" data-invalid={error?true:undefined}>
  <div className="mp-field-label"><label htmlFor={id}>{label}{optional&&<small className="pl-optional"> 선택</small>}</label></div>
  <div className="mp-input-wrap"><input id={id} value={value} maxLength={maxLength} placeholder={placeholder} onChange={e=>onChange(e.target.value)} aria-invalid={error?true:undefined} aria-describedby={error?`${id}-error`:undefined}/></div>
  <p className="pl-field-note">{error&&<span id={`${id}-error`} className="pl-error-text">{error}</span>}</p>
 </div>;
}

/** Segmented choice built from buttons with aria-pressed (same pattern as the starter market chooser). */
export function Choice<T extends string>({label,value,options,onChange,id}:{label:string;value:T;options:readonly (readonly [T,string])[];onChange:(v:T)=>void;id?:string}){
 const auto=useId();
 return <div className="pl-choice" role="group" aria-labelledby={(id??auto)+'-label'}>
  <span id={(id??auto)+'-label'} className="pl-choice-label">{label}</span>
  <div>{options.map(([key,text])=><button type="button" key={key} aria-pressed={value===key} onClick={()=>onChange(key)}>{text}</button>)}</div>
 </div>;
}

/**
 * The closing question at the end of each result, then the common previous/next navigation.
 * Big type and a thin rule on the ivory paper, no dark card and no repeated small notes.
 */
export function Transition({lines,note,next,onNext,onBack,backLabel='이전',disabled}:{lines:[string,string];note?:string;next:string;onNext:()=>void;onBack?:()=>void;backLabel?:string;disabled?:boolean}){
 return <section className="pl-transition" aria-label="다음 단계">
  <h2><span>{lines[0]}</span><em>{lines[1]}</em></h2>
  {note&&<p>{note}</p>}
  <PlayerNav next={next} onNext={onNext} onBack={onBack} backLabel={backLabel} disabled={disabled}/>
 </section>;
}

export function PlayerNav({next,onNext,onBack,backLabel='이전',disabled,type='button'}:{next:string;onNext?:()=>void;onBack?:()=>void;backLabel?:string;disabled?:boolean;type?:'button'|'submit'}){
 return <div className="pl-nav">
  {onBack?<button type="button" className="mp-secondary pl-back" onClick={onBack} data-diagnosis-back><ArrowLeft size={17} aria-hidden="true"/>{backLabel}</button>:<span/>}
  <button type={type} className="mp-primary pl-next" onClick={onNext} disabled={disabled}>{next}<ArrowRight size={17} aria-hidden="true"/></button>
 </div>;
}

/** Counts up once when shown; reduced motion or a hidden tab shows the final value at once. */
export function CountUp({value,format}:{value:number;format:(v:number)=>string}){
 const reduced=useReducedMotion();
 const [shown,setShown]=useState(value);
 const first=useRef(true);
 useEffect(()=>{
  if(reduced||!first.current||document.hidden){setShown(value);return;}
  first.current=false;
  const control=animate(0,value,{duration:.6,ease:[.22,1,.36,1],onUpdate:setShown});
  return ()=>control.stop();
 },[value,reduced]);
 return <>{format(shown)}</>;
}

export function Metric({label,value,note,tone,big}:{label:string;value:ReactNode;note?:ReactNode;tone?:'pos'|'neg'|'muted';big?:boolean}){
 return <div className="pl-metric" data-tone={tone} data-big={big||undefined}><dt>{label}</dt><dd>{value}</dd>{note&&<small>{note}</small>}</div>;
}

export const toNum=(v:string):number|null=>v.trim()===''?null:Number.isFinite(Number(v))?Number(v):null;
export {ArrowRight};
