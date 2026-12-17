import Link from 'next/link';
import { ArrowDown, ArrowRight } from 'lucide-react';
import { BrandWordmark } from '../brand-wordmark';
import { PublicCategories } from '../public-categories';
import { CaseStudyDrawing } from './case-study-drawing';
import { MemberMenu } from './member-menu';
import { ServiceGallery } from './service-gallery';
import { MotionLayer } from './motion-layer';
import './agency.css';

const media = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/kn-motion/';

function Opening() {
  return (
    <section id="home" className="kn-scene kn-day-hero" aria-labelledby="hero-title">
      <div className="kn-day-skies" aria-hidden="true">
        <div className="kn-day-sky kn-day-evening" />
        <div className="kn-day-sky kn-day-dawn" />
        <div className="kn-day-sky kn-day-midnight" />
      </div>
      <div className="kn-frame kn-opening">
        <div className="kn-question-text">
          <h1 id="hero-title">고객은 왜 이 상품을 살까요?<br />하나 팔면 얼마가 남을까요?</h1>
          <p>키츠노드는 제품을 기획할 때부터<br />광고비를 쓰고도 이익이 남는지 따집니다.</p>
        </div>
        <div className="kn-glass-sign" aria-hidden="true">
          <img className="kn-k-poster" src={media + 'sign.webp?v=k1'} alt="" fetchPriority="high" width={960} height={1200} />
          <canvas width={688} height={860} />
          <img className="kn-satellite" src={media + 'satellite.webp'} alt="" width={320} height={320} />
        </div>
      </div>
      <a href="#growth" className="kn-scroll" aria-label="브랜드 성장 기록으로 내려가기">
        <ArrowDown size={21} strokeWidth={1.65} aria-hidden="true" /><span lang="en">Scroll</span>
      </a>
    </section>
  );
}

function Growth() {
  return (
    <section id="growth" className="kn-scene kn-growth" aria-labelledby="growth-title">
      <div id="proof" className="kn-frame kn-growth-grid">
        <div className="kn-revenue">
          <p className="kn-overline" lang="en">Brand Growth</p>
          <h2 id="growth-title">첫 판매 후 4년 만에<br />최고 연 매출 <span className="kn-revenue-total"><b data-count="130">130</b>억 원</span></h2>
          <p className="kn-body">키츠노드가 직접 기획하고 판매한<br />소형 전자제품 브랜드의 성장 기록입니다.</p>
        </div>
        <figure className="kn-draft">
          <div className="kn-drawing"><CaseStudyDrawing /></div>
          <figcaption>보조배터리 · 무선 충전기</figcaption>
        </figure>
        <dl className="kn-totals">
          <div><dt>브랜드 누적 판매량</dt><dd><b data-count="130">130</b>만 개<sup>+</sup></dd></div>
          <div><dt>네이버 누적 리뷰</dt><dd><b data-count="20">20</b>만 건<sup>+</sup></dd></div>
        </dl>
      </div>
    </section>
  );
}

function Performance() {
  return (
    <section className="kn-scene kn-performance" id="technology" aria-labelledby="ad-title">
      <div className="kn-frame kn-ad-grid">
        <div className="kn-ad-title">
          <p className="kn-overline" lang="en">Performance Marketing</p>
          <h2 id="ad-title">한 건을 팔기 위해<br />얼마까지 쓸 수 있을까요?</h2>
          <p className="kn-body">판매가에서 원가와 수수료, 목표 이익을 빼면<br className="kn-break" /> 주문 한 건에 쓸 수 있는 광고비가 보입니다.</p>
        </div>
        <div className="kn-orbit" aria-hidden="true">
          <svg viewBox="0 0 600 600" fill="none">
            {Array.from({ length: 42 }, (_, i) => (
              <ellipse key={i} cx="300" cy="300" rx="261" ry="114" transform={`rotate(${i * 4.28} 300 300)`} />
            ))}
          </svg>
          <canvas width={980} height={980} />
          <img src={media + 'pearl.webp'} width={272} height={272} loading="lazy" alt="" />
        </div>
        <ul className="kn-ad-steps">
          <li>24시간 광고 수익률 확인</li>
          <li>네이버 검색어별 클릭 비용 분석</li>
          <li>목표 이익에 맞춘 자동 입찰</li>
        </ul>
      </div>
    </section>
  );
}

function DiagnosisInvitation() {
  return (
    <section id="diagnosis" className="kn-scene kn-invitation" aria-labelledby="diagnosis-title">
      <div className="kn-ripple" aria-hidden="true">
        {Array.from({length: 8}, (_, i) => <i key={i} />)}
      </div>
      <div className="kn-frame kn-invitation-copy">
        <h2 id="diagnosis-title">내 상품, <span>어디부터 살펴볼까요?</span></h2>
        <p className="kn-body">첫 판매 전에는 필요한 예산과 손익분기점을,<br />판매 중이라면 수익과 광고 효율을 확인하세요.</p>
        <Link className="kn-diagnose" href="/tools/">
          진단하러 가기 <ArrowRight size={23} strokeWidth={1.7} aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}

export function AgencyHome() {
  return (
    <div className="kn-home" data-kn-home="" id="top">
      <a className="kn-skip" href="#main-content">본문으로 건너뛰기</a>
      <header className="kn-masthead">
        <a href="#top" className="kn-masthead-mark" aria-label="키츠노드 홈"><BrandWordmark /></a>
        <PublicCategories home />
        <div className="kn-masthead-member"><MemberMenu /></div>
        <span className="kn-read-progress" aria-hidden="true" />
      </header>
      <main className="kn-home-main" id="main-content" tabIndex={-1}>
        <Opening />
        <Growth />
        <ServiceGallery />
        <Performance />
        <DiagnosisInvitation />
      </main>
      <MotionLayer />
    </div>
  );
}
