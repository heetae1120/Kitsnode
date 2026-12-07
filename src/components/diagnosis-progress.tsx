'use client';
import {useEffect,useRef,useState} from 'react';
import {ArrowRight,RotateCcw} from 'lucide-react';
import {savedTimeLabel} from '@/lib/diagnosis-progress';
import './diagnosis-progress.css';

/**
 * Shown when a diagnosis is opened and an unfinished one is saved in this browser.
 * "새로 시작" asks once more before it removes the saved progress.
 */
export function ResumeChoice({title,nameLabel,step,name,savedAt,onResume,onRestart,className=''}:{title:string;nameLabel:string;step:string;name:string;savedAt:string;onResume:()=>void;onRestart:()=>void;className?:string}){
 const heading=useRef<HTMLHeadingElement>(null);
 const [confirm,setConfirm]=useState(false);
 useEffect(()=>{heading.current?.focus({preventScroll:true});},[]);
 return <section className={`dp-resume ${className}`} aria-labelledby="dp-resume-title">
  <p className="dp-eyebrow">{title} · 진행 중인 진단</p>
  <h1 id="dp-resume-title" ref={heading} tabIndex={-1}>이어서 진단할까요,<br/>새로 시작할까요?</h1>
  <dl className="dp-summary">
   <div><dt>{nameLabel}</dt><dd>{name||'이름 미입력'}</dd></div>
   <div><dt>멈춘 단계</dt><dd>{step||'시작 단계'}</dd></div>
   <div><dt>마지막 저장</dt><dd>{savedTimeLabel(savedAt)}</dd></div>
  </dl>
  <div className="dp-actions">
   <button type="button" className="mp-primary dp-resume-go" onClick={onResume}>이어서 진단하기<ArrowRight size={17} aria-hidden="true"/></button>
   {confirm?<div className="dp-confirm" role="group" aria-labelledby="dp-confirm-text">
    <p id="dp-confirm-text">새로 시작하면 이 브라우저에 저장된 진행 내용이 삭제됩니다. 저장된 진단서(내 진단서)는 그대로 남아요.</p>
    <div><button type="button" className="mp-secondary" onClick={()=>setConfirm(false)}>취소</button><button type="button" className="mp-secondary dp-danger" onClick={onRestart}><RotateCcw size={16} aria-hidden="true"/>삭제하고 처음부터 시작</button></div>
   </div>:<button type="button" className="mp-secondary" onClick={()=>setConfirm(true)}><RotateCcw size={16} aria-hidden="true"/>처음부터 새로 시작하기</button>}
  </div>
  <p className="dp-note">진행 내용은 이 기기의 브라우저에만 저장되며 서버로 전송되지 않습니다. 30일이 지나면 자동으로 삭제됩니다.</p>
 </section>;
}

/** Autosave status with a manual "중간 저장" button. */
export function ProgressSaveBar({savedAt,failed,onSave,className=''}:{savedAt:string|null;failed?:boolean;onSave:()=>void;className?:string}){
 const [flash,setFlash]=useState(false);
 useEffect(()=>{if(!flash)return;const t=setTimeout(()=>setFlash(false),1800);return ()=>clearTimeout(t);},[flash]);
 return <div className={`dp-savebar ${className}`}>
  <p role="status" aria-live="polite">{failed?'이 브라우저에서는 중간 저장을 사용할 수 없습니다.':savedAt?<>{flash?'저장했습니다':'자동 저장됨'} · {savedTimeLabel(savedAt)}</>:'입력하면 자동으로 저장됩니다.'}</p>
  <button type="button" className="dp-save" onClick={()=>{onSave();setFlash(true);}} disabled={failed}>중간 저장</button>
 </div>;
}
