import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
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
    <section id="home" className="scene" aria-labelledby="heroTitle">
      <div className="frame heroGrid">
        <div className="heroCopy">
          <h1 id="heroTitle">
            광고비를 쓰고도
            <br />
            이익이 남을까요?
          </h1>
          <p className="lead">
            제품 기획부터 광고 운영까지,
            <br />
            키츠노드는 하나를 팔고 남는 이익을 따집니다.
          </p>
        </div>
        <div className="sculpt" aria-hidden="true">
          <div className="floor"></div>
          <div className="satellite">
            <img alt="" src={media + 'satellite.webp?v=k1'} fetchPriority="high" width="320" height="320" />
          </div>
          <svg className="orbitTrack back" viewBox="0 0 448 560">
            <path />
          </svg>
          <div className="letter">
            <img src={media + 'sign.webp?v=k1'} fetchPriority="high" width="960" height="1200" alt="" />
            <canvas width="688" height="860"></canvas>
          </div>
          <svg className="orbitTrack front" viewBox="0 0 448 560">
            <path />
          </svg>
        </div>
      </div>
      <div className="actions">
        <a href="#questions" className="down">
          <i className="mouse" aria-hidden="true"></i>Scroll
        </a>
        <button className="tour" type="button" aria-label="다섯 장면 자동 재생">
          <i aria-hidden="true"></i>자동 재생
        </button>
      </div>
    </section>
  );
}

function Questions() {
  return (
    <section className="scene" id="questions" aria-labelledby="questionsTitle">
      <div className="frame issues">
        <h2 id="questionsTitle">
          사업을 하다 보면,
          <br className="smallOnly" /> 이런 순간이 찾아옵니다.
        </h2>
        <div className="grid3 glassList">
          <article className="issue glass">
            <div className="art">
              <img src={media + 'box.webp'} alt="" width="800" height="800" />
            </div>
            <div className="issueText">
              <h3>
                이 상품, <br />
                시작해도 될까요?
              </h3>
              <p>얼마에 팔아야 하고, 몇 개를 팔아야 본전을 찾을지 막막합니다.</p>
            </div>
          </article>
          <article className="issue glass">
            <div className="art">
              <img src={media + 'lens.webp'} width="800" height="800" alt="" />
            </div>
            <div className="issueText">
              <h3>
                광고비를 <br />더 써야 할까요?
              </h3>
              <p>광고를 누르는 사람은 늘었는데 주문은 제자리입니다.</p>
            </div>
          </article>
          <article className="issue glass">
            <div className="art">
              <img src={media + 'bars.webp'} width="800" height="800" alt="" />
            </div>
            <div className="issueText">
              <h3>
                매출은 늘었는데 <br />왜 돈이 안 남을까요?
              </h3>
              <p>주문이 늘수록 배송비와 수수료, 광고비도 함께 늘어납니다.</p>
            </div>
          </article>
        </div>
        <p className="closing">
          상품과 광고, 비용을 함께 봐야 <strong>답이 보입니다.</strong>
        </p>
      </div>
    </section>
  );
}

function Advertising() {
  return (
    <section className="scene" id="technology" aria-labelledby="techTitle">
      <div className="frame shift">
        <h2 id="techTitle">
          당신이 잠든 사이에도
          <br />
          광고비는 쓰이고 있습니다.
        </h2>
        <p className="lead">
          밤사이 쓴 광고비가 이익으로 이어졌는지,
          <br className="smallOnly" /> 한 상품의 하루를 따라가 보세요.
        </p>
        <div className="nightPanel glass" data-time="0">
          <div className="skyGlow" aria-hidden="true"></div>
          <div className="controlRow">
            <div className="caption">
              <b>할인 행사 첫날</b>
              <span>광고 운영 예시</span>
            </div>
            <div className="viewMode" role="group" aria-label="광고 운영 기준 비교">
              <button type="button" aria-pressed="false">
                광고 지표만 볼 때
              </button>
              <button type="button" aria-pressed="true">
                이익까지 볼 때
              </button>
            </div>
            <button id="pause" type="button" aria-label="시간대 자동 전환 일시 정지">
              <i></i>
            </button>
          </div>
          <div className="track" role="group" aria-label="광고 운영 시간대">
            <div className="rail" aria-hidden="true"></div>
            <button type="button" aria-pressed="true" aria-controls="decision">
              <i></i>
              <time dateTime="20:00">20:00</time>
              <span>할인 시작</span>
            </button>
            <button type="button" aria-pressed="false" aria-controls="decision">
              <i></i>
              <time dateTime="02:00">02:00</time>
              <span>클릭 비용 상승</span>
            </button>
            <button type="button" aria-pressed="false" aria-controls="decision">
              <i></i>
              <time dateTime="09:00">09:00</time>
              <span>예산 검토</span>
            </button>
          </div>
          <div className="answers" id="decision" aria-live="off" aria-atomic="true">
            <article data-slide="0" hidden>
              <h3>할인을 시작하면 매출이 얼마나 늘까요?</h3>
              <p>행사 전후의 광고 클릭 수와 주문 수를 비교해 매출이 늘었는지 살펴봅니다.</p>
            </article>
            <article data-slide="1" hidden>
              <h3>클릭 비용이 오르면 순위를 지켜야 할까요?</h3>
              <p>검색어별 노출 순위와 클릭 수를 살펴보고, 상단에 노출하려면 얼마가 필요한지 확인합니다.</p>
            </article>
            <article data-slide="2" hidden>
              <h3>어떤 상품의 광고 매출이 늘었을까요?</h3>
              <p>밤사이 발생한 주문과 광고비를 비교해 광고비 대비 매출이 높은 상품을 찾습니다.</p>
            </article>
            <article data-slide="3">
              <h3>할인 전만큼 광고비를 써도 될까요?</h3>
              <p>
                할인가에서 원가와 판매 비용, 목표 이익을 뺍니다. 남은 금액이{' '}
                <b>주문 한 건에 쓸 수 있는 광고비</b>입니다.
              </p>
            </article>
            <article data-slide="4" hidden>
              <h3>클릭 비용이 올라도 입찰가를 높일까요?</h3>
              <p>
                주문당 광고비 한도에 구매 전환율을 곱해 <b>클릭당 한도</b>를 구합니다. 이 범위에서 검색어별
                입찰가를 조정합니다.
              </p>
            </article>
            <article data-slide="5" hidden>
              <h3>주문이 늘었어요. 오늘 예산도 늘릴까요?</h3>
              <p>
                할인액과 광고비를 반영해 상품별 이익을 비교합니다. <b>목표 이익을 지킨 상품</b>부터 예산을
                늘릴지 결정합니다.
              </p>
            </article>
          </div>
        </div>
        <p className="operations">
          24시간 광고 수익률 점검<i></i>네이버 검색어 분석<i></i>자동 입찰
        </p>
      </div>
    </section>
  );
}

function Growth() {
  return (
    <section className="scene" id="what-we-do" aria-labelledby="storyTitle">
      <div className="frame proof">
        <div className="proofGrid" id="proof">
          <div className="proofText" id="about">
            <h2 id="storyTitle">
              우리는 직접
              <br />
              팔아본 사람들입니다.
            </h2>
            <p className="lead">
              소형 전자제품 브랜드를 처음부터 기획하고
              <br className="largeOnly" /> 직접 판매하며 쌓은 기록입니다.
            </p>
            <dl>
              <div>
                <dt>누적 판매량</dt>
                <dd>
                  <b>130</b>만 개<sup>+</sup>
                </dd>
              </div>
              <div>
                <dt>네이버 누적 리뷰</dt>
                <dd>
                  <b>20</b>만 건<sup>+</sup>
                </dd>
              </div>
            </dl>
          </div>
          <div className="growth" aria-label="첫 판매 후 4년 만에 최고 연 매출 130억 원">
            <div className="draft" aria-hidden="true">
              <CaseStudyDrawing />
            </div>
            <div className="record">
              <p>첫 판매 후 4년 만에 최고 연 매출</p>
              <div>
                <b id="amount">130</b>억 원
              </div>
            </div>
            <svg
              className="sweep"
              viewBox="0 0 600 400"
              preserveAspectRatio="none"
              aria-hidden="true"
              fill="none"
            >
              <defs>
                <linearGradient id="curveInk">
                  <stop stopColor="#568bbd" />
                  <stop offset=".64" stopColor="#436cad" />
                  <stop offset="1" stopColor="#de6123" />
                </linearGradient>
              </defs>
              <path
                className="shadowLine"
                pathLength="1"
                d="M27 350 C 212 346,424 308,563 52"
                stroke="#f8fdff"
                strokeWidth="8"
              />
              <path
                id="curve"
                pathLength="1"
                d="M27 350 C 212 346,424 308,563 52"
                stroke="url(#curveInk)"
                strokeWidth="3.5"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </div>
        <ServiceGallery />
      </div>
    </section>
  );
}

function DiagnosisInvitation() {
  return (
    <section className="scene" id="diagnosis" aria-labelledby="finalTitle">
      <div className="waves" aria-hidden="true">
        <i></i>
        <i></i>
        <i></i>
        <i></i>
        <i></i>
        <i></i>
      </div>
      <div className="frame invite">
        <h2 id="finalTitle">
          이제, 당신의 사업을
          <br />
          들여다볼 차례입니다.
        </h2>
        <p className="lead">
          첫 판매 전에는 필요한 예산과 손익분기점을,
          <br />
          판매 중이라면 수익과 광고 효율을 확인하세요.
        </p>
        <Link className="cta" href="/tools/">
          진단하러 가기
          <ArrowRight aria-hidden="true" size={22} strokeWidth={1.8} />
        </Link>
      </div>
      <footer className="frame">
        <a href="#home" className="logo">
          <BrandWordmark />
        </a>
        <div>
          <Link href="/terms/2026-11-23/">이용약관</Link>
          <Link href="/privacy/2026-11-23/">개인정보 처리방침</Link>
        </div>
      </footer>
    </section>
  );
}

export function AgencyHome() {
  return (
    <div className="kn-home" data-kn-home="" id="top">
      <a className="skip" href="#main-content">
        본문 바로가기
      </a>
      <header className="mast">
        <a href="#home" className="logo" aria-label="키츠노드 홈">
          <BrandWordmark />
        </a>
        <PublicCategories home />
        <div className="account">
          <MemberMenu />
        </div>
        <span id="progress" aria-hidden="true"></span>
      </header>
      <div id="light" aria-hidden="true">
        <div className="dusk"></div>
        <div className="dawn"></div>
        <div className="night"></div>
        <div className="ice"></div>
        <div className="indigo"></div>
        <div className="porcelain"></div>
        <div className="last"></div>
      </div>
      <main id="main-content" tabIndex={-1}>
        <Opening />
        <Questions />
        <Advertising />
        <Growth />
        <DiagnosisInvitation />
      </main>
      <button id="stopTour" type="button" aria-label="자동 재생 멈춤" hidden>
        <i></i>
        <span>자동 재생 멈춤</span>
      </button>
      <dialog aria-labelledby="modalName">
        <button id="close" aria-label="닫기" type="button"></button>
        <img alt="" />
        <div>
          <h2 id="modalName"></h2>
          <p id="modalText"></p>
        </div>
      </dialog>
      <MotionLayer />
    </div>
  );
}
