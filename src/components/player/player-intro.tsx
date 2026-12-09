'use client';
import Link from 'next/link';
import {ArrowUpRight} from 'lucide-react';
import {PLAYER_STEPS} from './player-ui';

const features=[
 ['FEATURE 01 — BUSINESS DNA','어떻게 사업을 운영하고 있나요?','기획과 전략, 상품, 마케팅, 자금 관리 방식을 살펴봅니다.'],
 ['FEATURE 02 — PROFITABILITY','실제로 얼마를 남기고 있나요?','현재 사업의 매출과 비용, 수익 구조를 분석합니다.'],
 ['FEATURE 03 — GROWTH','목표까지 무엇이 더 필요할까요?','목표 매출에 도달하기 위한 추가 판매량과 성장 조건을 확인합니다.'],
 ['FEATURE 04 — PERFORMANCE','현재 광고는 얼마나 효율적일까요?','광고로 발생한 매출과 실제 수익성을 비교합니다.'],
] as const;

/**
 * Same editorial layout as the STARTER intro (src/app/tools/start/page.tsx and intro.css):
 * film and copy side by side, then a four-item index. The film never blocks the CTA.
 */
export function PlayerIntro({film,onStart}:{film:boolean;onStart:()=>void}){
 const base=process.env.NEXT_PUBLIC_BASE_PATH||'';
 return <main className="starter-intro pl-intro">
  <section className="si-hero" aria-labelledby="pl-intro-title">
   <div className="si-copy">
    <p className="si-label">KITSNODE PLAYER</p>
    <h1 id="pl-intro-title" tabIndex={-1}><span><b>다음 성장을 위해,</b></span><span><b>무엇부터 바꿔야 할까요?</b></span></h1>
    <p className="si-description">지금의 사업을 돌아보고,<br/>다음 성장에 필요한 조건을 확인합니다.<br/>운영 방식부터 매출, 수익성, 광고 효율까지.<br/>당신의 사업을 숫자로 진단합니다.</p>
   </div>
   {film
    ?<video className="si-film" autoPlay muted loop playsInline preload="metadata" poster={base+'/player-media/player.webp'} aria-label="리넨 테이블 위 도자기 컵 하나 옆에서 두 손이 크라프트 상자를 준비하고, 화면이 넓어지며 쌓인 배송 포장과 선반에 진열된 여러 색의 컵 라인업이 드러나는 영상"><source src={base+'/player-media/player.mp4'} type="video/mp4" media="(prefers-reduced-motion: no-preference)"/></video>
    :<img className="si-film pl-still" src={base+'/about-gallery/product-packaging.webp'} alt="여러 상품과 패키지, 사용 설명서가 정돈된 제품 라인업" width={1920} height={860} decoding="async"/>}
   <div className="pl-intro-actions">
    <button type="button" className="si-start" onClick={onStart}>내 사업 진단하기 <span aria-hidden="true">→</span></button>
    <Link className="pl-intro-help" href="/tools/about/">전문가 도움받기 <ArrowUpRight size={18} aria-hidden="true"/></Link>
   </div>
   <p className="pl-intro-guide">최근 6개월 동안 실제로 운영한 사업 하나를 기준으로 응답해 주세요.<br/>사업 운영 방식과 현재 실적을 함께 살펴보고, 다음 성장에 필요한 조건을 확인합니다. 무료 진단은 상담 신청 없이 진행할 수 있어요.</p>
  </section>
  <section className="si-features" aria-labelledby="pl-features-title">
   <h2 id="pl-features-title">지금의 사업을 이해하는 것부터.</h2>
   <ol className="si-index">
    {features.map(([label,title,description])=><li key={label}>
     <span className="si-number">{label}</span>
     <h3>{title}</h3>
     <p>{description}</p>
    </li>)}
   </ol>
   <ol className="si-steps" aria-label="진단 진행 순서">
    {PLAYER_STEPS.map((label,index)=><li key={label}><span aria-hidden="true">0{index+1}</span>{label}</li>)}
   </ol>
  </section>
 </main>;
}
