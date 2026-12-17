import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { BrandWordmark } from '../brand-wordmark';
import { PublicCategories } from '../public-categories';
import { CaseStudyDrawing } from './case-study-drawing';
import { MemberMenu } from './member-menu';
import { ServiceGallery } from './service-gallery';
import './agency.css';

function BrandRecord() {
  return (
    <div className="kn-day-base" id="growth">
      <a href="#what-we-do" className="kn-day-record" id="proof">
        <div className="kn-day-record-lead">
          <CaseStudyDrawing />
          <div><span>직접 키운 전자제품 브랜드</span><strong>4년간의 성장 기록</strong></div>
        </div>
        <div className="kn-day-metric"><span>최고 연 매출</span><strong>130<small>억 원</small></strong></div>
        <div className="kn-day-metric"><span>누적 판매량</span><strong>130<small>만 개</small><sup>+</sup></strong></div>
        <div className="kn-day-metric"><span>네이버 누적 리뷰</span><strong>20<small>만 건</small><sup>+</sup></strong></div>
        <span className="kn-day-down"><ArrowRight className="kn-day-icon" aria-hidden="true" /></span>
      </a>
    </div>
  );
}

function BrandHero() {
  return (
    <section className="kn-day-hero" id="home" aria-labelledby="hero-title">
      <div className="kn-day-skies" aria-hidden="true">
        <div className="kn-day-sky kn-day-evening" />
        <div className="kn-day-sky kn-day-dawn" />
        <div className="kn-day-sky kn-day-midnight" />
      </div>
      <div className="kn-day-opening">
        <div className="kn-day-message">
          <h1 id="hero-title">하루의 모든 순간,<br />브랜드는 고객을 만납니다.</h1>
          <p>첫 판매부터 다음 성장까지, <span>내 브랜드에 필요한 전략을 찾아보세요.</span></p>
          <a className="kn-day-cta" href="#diagnosis">진단하러 가기<ArrowRight className="kn-day-icon" aria-hidden="true" /></a>
        </div>
      </div>
      <BrandRecord />
    </section>
  );
}

function DiagnosisPicker() {
  return (
    <section id="diagnosis" className="kn-day-diagnosis" aria-labelledby="pick-title">
      <div className="kn-day-wrap">
        <p className="kn-day-kicker">Brand diagnosis</p>
        <h2 id="pick-title">지금, 어떤 단계에 계신가요?</h2>
        <div className="kn-day-paths">
          <Link className="kn-day-path kn-day-starter" href="/tools/starter/">
            <div className="kn-day-route-name">STARTER <ArrowUpRight className="kn-day-icon" aria-hidden="true" /></div>
            <h3>첫 판매를 준비하고 있어요.</h3>
            <p>시작에 필요한 비용과 한 개를 팔 때 남는 이익,<br className="kn-day-wide" /> 손익분기점까지 계산해 보세요.</p>
            <div className="kn-day-route-action">내 상품 진단하기 <ArrowRight className="kn-day-icon" aria-hidden="true" /></div>
          </Link>
          <Link className="kn-day-path kn-day-player" href="/tools/player/">
            <div className="kn-day-route-name">PLAYER <ArrowUpRight className="kn-day-icon" aria-hidden="true" /></div>
            <h3>이미 사업을 운영하고 있어요.</h3>
            <p>매출과 비용, 광고 성과를 살펴보고<br className="kn-day-wide" /> 다음 90일에 집중할 일을 정해 보세요.</p>
            <div className="kn-day-route-action">내 사업 진단하기 <ArrowRight className="kn-day-icon" aria-hidden="true" /></div>
          </Link>
        </div>
        <a href="#top" className="kn-day-top" aria-label="맨 위로"><ArrowRight className="kn-day-icon" aria-hidden="true" /></a>
        <Link className="kn-day-style-link" href="/tools/style/">나의 사업 스타일 찾기 <ArrowUpRight className="kn-day-icon" aria-hidden="true" /></Link>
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
      </header>
      <main className="kn-home-main" id="main-content" tabIndex={-1}>
        <BrandHero />
        <section id="what-we-do" className="kn-day-about" aria-labelledby="about-title">
          <div className="kn-day-wrap" id="about">
            <div className="kn-day-intro">
              <div>
                <p className="kn-day-kicker">About kitsnode</p>
                <h2 id="about-title">제품을 기획할 때부터<br />팔고 남는 이익까지 봅니다.</h2>
              </div>
              <p className="kn-day-detail">키츠노드가 직접 운영한 소형 전자제품 브랜드는 첫 판매 후 4년 만에 연 매출 130억 원을 기록했습니다. 그 과정에서 쌓은 경험으로 제품의 판매가와 원가, 고객을 만나는 채널별 수익을 함께 점검합니다.</p>
            </div>
            <ServiceGallery />
          </div>
        </section>
        <DiagnosisPicker />
      </main>
    </div>
  );
}
