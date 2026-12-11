import type { Ref } from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { DiagnosisHeader } from '@/components/diagnosis-header';
import styles from './service-choice.module.css';

const services = [
  {
    href: '/tools/start/',
    name: '스타터',
    description: '첫 판매에 필요한 예산과 예상 이익을 계산해요.',
    action: '첫 판매 준비',
    motif: 'start',
  },
  {
    href: '/tools/player/',
    name: '플레이어',
    description: '운영 방식부터 수익성, 광고 효율까지 사업의 다음 성장 조건을 진단해요.',
    action: '사업 성장 진단',
    motif: 'expand',
  },
] as const;

function ServiceMotif({ kind }: { kind: (typeof services)[number]['motif'] }) {
  const start = kind === 'start';
  const pearl = `pearl-${kind}`;
  return (
    <svg className={styles.motif} viewBox="0 0 180 180" fill="none" aria-hidden="true">
      <defs>
        <radialGradient id={pearl} cx="32%" cy="24%" r="80%">
          <stop stopColor="var(--ivory)" />
          <stop offset=".25" stopColor="var(--apricot)" />
          <stop offset=".75" stopColor="var(--orange)" />
          <stop offset="1" stopColor="var(--ember)" />
        </radialGradient>
      </defs>
      <g stroke="currentColor" strokeWidth="1.25">
        {start ? (
          <g transform="rotate(-42 90 90)">
            {Array.from({ length: 9 }, (_, i) => (
              <ellipse key={i} cx={30 + 13 * i} cy="90" rx={7 + i * 2.35} ry={13 + i * 6.2} />
            ))}
            <path d="M14 90H169" />
          </g>
        ) : (
          Array.from({ length: 10 }, (_, i) => (
            <ellipse key={i} cx="90" cy="90" rx="77" ry="31" transform={`rotate(${i * 18} 90 90)`} />
          ))
        )}
      </g>
      <circle cx={start ? 45 : 90} cy={start ? 130 : 90} r="15" fill={`url(#${pearl})`} />
    </svg>
  );
}

export function ServiceChoice({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  return (
    <div className={styles.page} data-preview-stage="choice" data-diagnosis-stage="choose">
      <svg className={styles.light} viewBox="0 0 1440 1000" preserveAspectRatio="none" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="sky-thread" x1="0" y1="0" x2="1" y2="0">
            <stop stopColor="white" stopOpacity="0" />
            <stop offset=".52" stopColor="white" stopOpacity=".24" />
            <stop offset=".82" stopColor="white" stopOpacity=".8" />
            <stop offset="1" stopColor="white" stopOpacity=".26" />
          </linearGradient>
        </defs>
        {Array.from({ length: 12 }, (_, i) => (
          <path key={i} stroke="url(#sky-thread)" strokeWidth={i === 0 ? 1.6 : .8}
            d={`M-20 ${720 + 17 * i} C540 ${160 + 10 * i} 843 ${585 - 18 * i} 1500 ${60 + 15 * i}`} />
        ))}
      </svg>
      <DiagnosisHeader />
      <main className={styles.main} aria-labelledby="ds-choice-title">
        <h1 ref={headingRef} tabIndex={-1} id="ds-choice-title">당신의 브랜드는<br />지금 어디에 있나요?</h1>
        <p className={styles.lead}>시작하는 상품부터 성장하는 브랜드까지.<br />지금 필요한 것을 진단합니다.</p>
        <div className={styles.services}>
          {services.map(service => (
            <Link key={service.href} href={service.href} className={`kn-glass ${styles.glass} ${styles.service}`}>
              <ServiceMotif kind={service.motif} />
              <span className={styles.name}>{service.name}</span>
              <span className={styles.description}>{service.description}</span>
              <span className={styles.action}>
                {service.action}
                <span className={styles.arrow}><ArrowUpRight size={24} aria-hidden="true" /></span>
              </span>
            </Link>
          ))}
        </div>
        <Link href="/tools/style/" className={`kn-glass ${styles.glass} ${styles.survey}`}>
          <span className={styles.question}>
            <small>BUSINESS STYLE</small>
            <b>나는 어떤 사업가일까요?</b>
          </span>
          <span className={styles.details}>기획·전략, 마케팅, 조직 운영, 브랜딩.<br />나의 선택을 통해 사업 운영 스타일을 발견해 보세요.</span>
          <span className={styles.surveyAction}>
            <span className={styles.dots} aria-hidden="true"><i /><i /><i /><i /><i /></span>
            <b>나의 사업 스타일 찾기 <ArrowUpRight size={19} aria-hidden="true" /></b>
            <small>4개 영역 · 20문항</small>
          </span>
        </Link>
      </main>
    </div>
  );
}
