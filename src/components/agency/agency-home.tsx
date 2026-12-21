import Link from 'next/link';
import { Layers, User } from 'lucide-react';
import { BrandWordmark } from '../brand-wordmark';
import { PublicCategories } from '../public-categories';
import { ProductDiagram } from './product-diagram';
import { OrderProfit } from './order-profit';
import { ProfitVisuals } from './profit-visuals';
import { breakEven, order, won } from './order-example';
import { MemberMenu } from './member-menu';
import { ServiceGallery } from './service-gallery';
import { MotionLayer } from './motion-layer';
import './agency.css';
import './business-scenes.css';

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

const responsibilities = [
  [
    '주력 상품',
    '보조배터리 판매를 늘리고 싶어요.',
    '네이버 검색어 분석',
    '구매로 이어진 검색어에 예산을 모읍니다.',
  ],
  [
    '목표 이익',
    '한 건에 ' + won(order.target) + '은 남기고 싶어요.',
    '주문당 광고비 관리',
    won(breakEven) + '에서 목표 이익을 빼면 광고비 한도는 ' + won(breakEven - order.target) + '입니다.',
  ],
  [
    '광고 예산',
    '하루 10만 원 안에서 운영하고 싶어요.',
    '24시간 광고 점검과 자동 입찰',
    '지출 속도와 구매 전환율에 맞춰 입찰가를 조정합니다.',
  ],
] as const;

function Responsibilities() {
  return (
    <section className="scene business" id="what-we-do" aria-labelledby="roleTitle">
      <div className="frame roles">
        <div className="title">
          <h2 id="roleTitle">
            대표님이 목표를 정하면,
            <br />
            <em>키츠노드가 운영합니다.</em>
          </h2>
          <p>한 건에 얼마를 남길지부터, 어느 검색어에 광고비를 쓸지까지.</p>
        </div>
        <div className="rolesMap">
          <div className="bridge" aria-hidden="true">
            <svg viewBox="0 0 220 300" fill="none" preserveAspectRatio="none">
              <path d="M0 50 C68 50 52 150 110 150 S152 50 220 50" />
              <path d="M0 150 H220" />
              <path d="M0 250 C68 250 52 150 110 150 S152 250 220 250" />
            </svg>
            <div className="role-medal">
              <img alt="" src={media + 'plate3.webp'} />
            </div>
          </div>
          <h3 className="client">
            <User aria-hidden="true" />
            대표님이 정하는 것
          </h3>
          <h3 className="team">
            <Layers aria-hidden="true" />
            키츠노드가 맡는 일
          </h3>
          {responsibilities.map(([goal, request, action, description]) => (
            <div className="pair" key={goal}>
              <div className="ask">
                <b>{goal}</b>
                <p>{request}</p>
              </div>
              <div className="answer">
                <b>{action}</b>
                <p>{description}</p>
              </div>
            </div>
          ))}
        </div>
        <ServiceGallery />
      </div>
    </section>
  );
}

function DiagnosisInvitation() {
  return (
    <section className="scene business" id="diagnosis" aria-labelledby="finalTitle">
      <div className="frame proof">
        <div className="proofText">
          <p className="eyebrow">소형 전자제품 브랜드 운영 사례</p>
          <h2 id="finalTitle">
            첫 판매 후 4년 만에
            <br />
            최고 연 매출{' '}
            <em>
              <strong>130</strong>억 원
            </em>
          </h2>
          <p className="intro">
            보조배터리와 충전기 기획부터 광고 운영까지, <br />한 브랜드를 직접 키우며 만든 결과입니다.
          </p>
        </div>
        <ProductDiagram />
        <div className="bottom">
          <dl>
            <div>
              <dt>누적 판매량</dt>
              <dd>
                130만 개<sup>+</sup>
              </dd>
            </div>
            <div>
              <dt>네이버 누적 리뷰</dt>
              <dd>
                20만 건<sup>+</sup>
              </dd>
            </div>
          </dl>
          <Link className="cta" href="/tools/">
            진단하러 가기
          </Link>
        </div>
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
        <OrderProfit />
        <Responsibilities />
        <DiagnosisInvitation />
      </main>
      <dialog aria-labelledby="modalName">
        <button id="close" aria-label="닫기" type="button"></button>
        <img alt="" />
        <div>
          <h2 id="modalName"></h2>
          <p id="modalText"></p>
        </div>
      </dialog>
      <MotionLayer />
      <ProfitVisuals />
    </div>
  );
}
