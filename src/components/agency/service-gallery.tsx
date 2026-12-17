'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Clock3, Search, SlidersHorizontal } from 'lucide-react';
import { AD_CHECK_HREF } from '../public-categories';

const services = [
  {
    id: 'product', name: '프로덕트', caption: '제품 패키지 기획',
    image: 'product-packaging.webp', alt: '소형 전자제품의 패키지와 인쇄물 디자인',
    question: '어떤 기능에 고객이 기꺼이 돈을 낼까요?',
    answer: '고객이 제품을 쓰는 상황에서 꼭 필요한 기능을 고릅니다. 목표 판매가에서 원가와 포장비, 수수료를 빼고도 이익이 남는지 확인합니다.',
  },
  {
    id: 'popup', name: '팝업', caption: '팝업 공간 설계',
    image: 'brand-making.webp', alt: '붉은 집기와 사인으로 꾸민 팝업 공간',
    question: '고객이 직접 써 보면 어떤 점을 궁금해할까요?',
    answer: '제품을 손에 들고 비교해 볼 수 있게 체험 공간을 설계합니다. 현장에서 반복되는 질문은 제품 설명과 상세페이지에 반영합니다.',
  },
  {
    id: 'branding', name: '브랜딩', caption: '고객과 만나는 현장',
    image: 'brand-people.webp', alt: '오프라인 현장에서 제품을 살펴보는 고객들',
    question: '비슷한 제품 사이에서 왜 이 브랜드를 고를까요?',
    answer: '고객이 구매를 결정한 이유를 한 문장으로 정리합니다. 광고에서 처음 본 약속이 상세페이지와 포장, 매장에서도 이어지게 만듭니다.',
  },
  {
    id: 'technology', name: '광고 운영', caption: '광고 운영 기준',
    question: '매출이 늘었을 때 이익도 함께 늘었을까요?',
    answer: '주문 한 건에서 원가와 수수료를 빼고 쓸 수 있는 광고비를 계산합니다. 이 기준으로 네이버 검색어별 클릭 비용과 입찰가를 점검합니다.',
  },
] as const;

const adDetails = [
  [Clock3, '24시간 광고 수익률 확인', '광고비 대비 매출과 실제 이익을 함께 봅니다.'],
  [SlidersHorizontal, '목표에 맞춘 자동입찰', '판매 성과와 목표 수익에 따라 입찰가를 조정합니다.'],
  [Search, '네이버 검색광고 분석', '검색 수요와 경쟁도, 클릭당 비용을 비교합니다.'],
] as const;

const media = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/about-gallery/';
const number = (n: number) => String(n).padStart(2, '0');
const wrap = (index: number) => (index + services.length) % services.length;

export function ServiceGallery() {
  const [active, setActive] = useState(0);
  const triggers = useRef<(HTMLButtonElement | null)[]>([]);
  const start = useRef<{ x: number; y: number } | null>(null);
  const move = (step: number) => setActive(index => wrap(index + step));

  useEffect(() => {
    // Keep incoming links to the previous advertising section useful.
    const followHash = () => {
      const index = services.findIndex(item => '#' + item.id === window.location.hash);
      if (index !== -1) setActive(index);
    };
    followHash();
    window.addEventListener('hashchange', followHash);
    return () => window.removeEventListener('hashchange', followHash);
  }, []);

  return (
    <div className="kn-day-case">
      <div className="kn-day-services" role="group" aria-label="키츠노드가 하는 일">
        {services.map((service, i) => {
          const selected = active === i;
          const { id, name, question, answer } = service;
          return (
            <div className={selected ? 'kn-day-service kn-day-active' : 'kn-day-service'} id={id} key={id}>
              <h3>
                <button type="button" id={id + '-label'} ref={node => { triggers.current[i] = node; }}
                  aria-controls={id + '-panel'} aria-expanded={selected} aria-disabled={selected || undefined}
                  onClick={() => setActive(i)}
                  onKeyDown={event => {
                    const positions: Record<string, number> = {
                      ArrowDown: wrap(i + 1), ArrowUp: wrap(i - 1), Home: 0, End: services.length - 1,
                    };
                    if (!Object.hasOwn(positions, event.key)) return;
                    event.preventDefault();
                    triggers.current[positions[event.key]]?.focus();
                  }}>
                  <span className="kn-day-number">{number(i + 1)}</span>{name}<span className="kn-day-cross" aria-hidden="true" />
                </button>
              </h3>
              <div className="kn-day-answer" role="region" id={id + '-panel'} aria-labelledby={id + '-label'} hidden={!selected}>
                <strong>{question}</strong>
                <p>{answer}</p>
                {id === 'technology' && (
                  <Link href={AD_CHECK_HREF}>광고·키워드 분석하기 <ArrowUpRight className="kn-day-icon" aria-hidden="true" /></Link>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="kn-day-work">
        <div className="kn-day-gallery"
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0) return;
            start.current = { x: event.clientX, y: event.clientY };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerCancel={() => { start.current = null; }}
          onPointerUp={event => {
            if (!event.isPrimary || !start.current) return;
            const dx = start.current.x - event.clientX;
            const dy = start.current.y - event.clientY;
            start.current = null;
            if (Math.abs(dx) > Math.max(42, Math.abs(dy) * 1.4)) move(Math.sign(dx));
          }}>
          {services.map((service, i) => {
            const slide = i === active ? 'kn-day-slide kn-day-current' : 'kn-day-slide';
            return 'image' in service ? (
              <img key={service.id} className={slide} aria-hidden={i !== active} loading="lazy"
                src={media + service.image} alt={service.alt} draggable={false} />
            ) : (
              <div key={service.id} className={slide + ' kn-day-ad-slide'} aria-hidden={i !== active}>
                {adDetails.map(([Icon, label, detail]) => (
                  <div key={label} className="kn-day-ad-item">
                    <Icon className="kn-day-icon" aria-hidden="true" />
                    <div><b>{label}</b><p>{detail}</p></div>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
        <div className="kn-day-gallery-bar">
          <p aria-live="polite" aria-atomic="true">
            <span className="kn-day-current-no">{number(active + 1)}</span>
            <span className="kn-day-slash">/</span>{number(services.length)}
            <span className="kn-day-caption">{services[active].caption}</span>
          </p>
          <div className="kn-day-controls">
            <button type="button" className="kn-day-previous" aria-label="이전 업무 보기" onClick={() => move(-1)}><ArrowRight className="kn-day-icon" aria-hidden="true" /></button>
            <button type="button" aria-label="다음 업무 보기" onClick={() => move(1)}><ArrowRight className="kn-day-icon" aria-hidden="true" /></button>
          </div>
        </div>
      </div>
    </div>
  );
}
