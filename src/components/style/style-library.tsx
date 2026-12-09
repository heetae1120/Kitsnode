'use client';
import {useState} from 'react';
import Link from 'next/link';
import {PART_ORDER,SURVEY_PARTS} from '@/lib/player/survey';
import {storedBars,leanName,periodLabel,type StyleRecord} from '@/lib/business-style';
import {day} from '@/lib/starter-document';
import {StyleBars} from '../player/player-style';
import '../player/player.css';
import './style.css';

/**
 * Saved BUSINESS STYLE results (at most three), shown on the result screen and in '내 진단서'.
 * They are kept apart from the STARTER/PLAYER reports and do not use their three slots.
 */
export function StyleLibrary({records,busy,onDelete,heading=true}:{records:StyleRecord[];busy?:boolean;onDelete?:(r:StyleRecord)=>void;heading?:boolean}){
 const [open,setOpen]=useState<string>();
 return <section className="st-library" aria-label="저장한 사업 스타일">
  {heading&&<><h3>나의 사업 스타일 · 최대 3개</h3><p>BUSINESS STYLE 결과는 진단서와 따로 저장됩니다.</p></>}
  {records.length===0?<p>저장한 결과가 없습니다. <Link href="/tools/style/">나의 사업 스타일 찾기 →</Link></p>:
  <ul>{records.map(r=><li key={r.id}>
   <strong>BUSINESS STYLE · {day(r.createdAt)}</strong>
   <p>{PART_ORDER.map(p=>`${SURVEY_PARTS[p].label} ${leanName(p,r.results[p])}`).join(' · ')}</p>
   <div className="sr-actions">
    <button type="button" aria-expanded={open===r.id} onClick={()=>setOpen(open===r.id?undefined:r.id)}>{open===r.id?'결과 접기':'결과 보기'}</button>
    {onDelete&&<button type="button" disabled={busy} onClick={()=>{if(confirm(`${day(r.createdAt)} 사업 스타일 결과를 삭제할까요?`))onDelete(r);}}>삭제하기</button>}
   </div>
   {open===r.id&&<div className="st-bars"><p className="st-bars-meta">응답 기준 {periodLabel(r.period)} · 설문 버전 {r.surveyVersion}</p><StyleBars style={storedBars(r)} compact/></div>}
  </li>)}</ul>}
 </section>;
}
