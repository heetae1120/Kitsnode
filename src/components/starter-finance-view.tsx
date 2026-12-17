'use client';
import {useId, useRef, useState, type ReactNode} from 'react';
import {ArrowLeft, ArrowRight, ChevronDown, PenLine} from 'lucide-react';
import type {DiagnosisDocument} from '@/lib/diagnosis-document';
import {metricText, saleScenario, type Finance} from '@/lib/starter-finance';
import type {MarketingPlanInput} from '@/lib/marketing-plan';
import {num, won, day} from '@/lib/starter-document';
import {ConsultationForm} from './consultation-form';
import {CostDetails} from './starter-opportunity-view';
import {normalizeNumericInput, formatNumericInput} from '@/lib/numeric-input';
import './starter-finance.css';

type Props = {
  record: DiagnosisDocument;
  onPriceChange?: (price: number) => void;
  onEdit?: () => void;
  back?: () => void;
  details?: ReactNode;
  children?: ReactNode;
};
type Sheet = {f: Finance; p: MarketingPlanInput};
const pct = (n: number) => num(n) + '%';
const pieces = (n: number) => num(n) + '개';
const money = (n: number) => (n !== 0 && Math.abs(n) < 0.5 ? (n < 0 ? '1원 미만 손실' : '1원 미만') : won(n || 0));
const change = (n: number) => (n > 0 ? '+' + money(n) : money(n));

function Verdict({f, onAdvice}: Pick<Sheet, 'f'> & {onAdvice: () => void}) {
  return (
    <section className="op-glass sf-verdict" aria-label="종합 진단 결과">
      <div className="sf-result" aria-live="polite">
        <div className="sf-ring" style={{background: 'conic-gradient(var(--navy) ' + f.score + '%,#dfeaf6 0)'}}>
          <div>
            <small>종합등급</small>
            <strong>{f.grade}</strong>
            <span>
              <b>{f.score}</b> / 100점
            </span>
          </div>
        </div>
        <div className="sf-result-body">
          <h2>{f.message}</h2>
          {f.risks.slice(1).map((r) => (
            <p className="op-alert" key={r}>
              {r}
            </p>
          ))}
          <p>전량 판매 시 예상 이익</p>
          <strong className="sf-hero-amount" data-loss={f.profit < 0}>
            {money(f.profit)}
          </strong>
        </div>
      </div>
      <div className="sf-scores">
        {f.metrics.map((m, i) => (
          <div key={m.label}>
            <div className="sf-label">
              <b>{m.label}</b>
              <strong>{m.grade}</strong>
              <span>
                <b>{num(m.earned)}</b> / {m.weight}점
              </span>
            </div>
            <div className="sf-track" aria-hidden>
              <i style={{width: m.score + '%'}} />
            </div>
            <div className="sf-scale">
              <span>
                {['개당 이익률', '재고 대비 손익분기 비율', '잔여 자금 비율'][i]} {metricText(m).ratio}
              </span>
              <span>{metricText(m).points} / 100</span>
            </div>
          </div>
        ))}
      </div>
      <div className="sf-first">
        <b>먼저 할 일</b>
        <strong>{f.advice[0].title}</strong>
        <button type="button" onClick={onAdvice}>
          개선안 보기 <ArrowRight size={15} />
        </button>
      </div>
      {f.explanation && (
        <p className="sf-limit">
          계산점수 {f.score}점 ({f.original}) · {f.explanation} 최종 {f.grade}등급
        </p>
      )}
    </section>
  );
}

function Waterfall({f}: Pick<Sheet, 'f'>) {
  const rows = [
    ['총 예상 매출', 0, f.revenue],
    ['상품 매입비', f.revenue, f.revenue - f.purchase],
    ['판매 관련 비용', f.revenue - f.purchase, f.profit + f.fixed],
    ['초기 고정비', f.profit + f.fixed, f.profit],
    ['전량 판매 이익', 0, f.profit],
  ] as const;
  const low = Math.min(0, f.profit);
  const x = (v: number) => (100 * (v - low)) / (f.revenue - low);
  return (
    <figure className="sf-waterfall" aria-label="총매출에서 비용을 순서대로 뺀 손익 워터폴 차트">
      {rows.map(([label, start, end], i) => (
        <div key={label} className="sf-row" data-loss={i === 4 && end < 0}>
          <span>{label}</span>
          <div aria-hidden>
            <i className="sf-zero" style={{left: x(0) + '%'}} />
            <i
              className="sf-block"
              style={{left: x(Math.min(start, end)) + '%', width: Math.abs(x(end) - x(start)) + '%'}}
            />
            {i < 4 && <i className="sf-guide" style={{left: x(end) + '%'}} />}
          </div>
          <b>{money(end - start)}</b>
        </div>
      ))}
    </figure>
  );
}

function Earnings({f, p, priceChange}: Sheet & {priceChange?: Props['onPriceChange']}) {
  const [draft, setDraft] = useState<string | null>(null);
  const invalid = draft !== null && (!Number.isSafeInteger(+draft) || +draft < 1 || +draft > 999999999999);
  return (
    <section className="sf-section sf-earn">
      <div className="sf-section-top">
        <h2>그래서, 얼마를 벌 수 있을까요?</h2>
        {priceChange ? (
          <label className="sf-price">
            판매가 (원)
            <input
              type="text"
              inputMode="numeric"
              value={draft ?? formatNumericInput(String(p.price))}
              aria-invalid={invalid}
              onBlur={() => setDraft(null)}
              onChange={(e) => {
                const raw = normalizeNumericInput(e.currentTarget.value);
                if (raw === null) return;
                setDraft(raw);
                if (Number.isSafeInteger(+raw) && +raw > 0 && +raw <= 999999999999) priceChange(+raw);
              }}
            />
          </label>
        ) : (
          <span>판매가 {money(p.price)}</span>
        )}
      </div>
      {invalid && (
        <p role="alert">
          1~999,999,999,999원 사이의 정수를 입력하세요. 마지막 유효 판매가 {money(p.price)}로 계산 중입니다.
        </p>
      )}
      <Waterfall f={f} />
      <div className="sf-totals">
        <div>
          한 개를 판매하면 얼마가 남을까요?<b data-loss={f.contribution < 0}>{money(f.contribution)}</b>
          <small>판매가에서 개당 변동비 {money(f.variable)} 차감</small>
        </div>
        <div>
          개당 예상 이익<b data-loss={f.unit < 0}>{money(f.unit)}</b>
          <small>개당 제작비와 인증비 {money(f.fixed / p.quantity)} 추가 차감</small>
        </div>
        <div>
          최종 예상 이익률<b data-loss={f.netRate < 0}>{pct(f.netRate)}</b>
          <small>전량 판매 이익 ÷ 총매출</small>
        </div>
      </div>
      <p className="op-caption">
        판매 관련 비용은 수수료, 배송·물류비, 포장비, 예상 반품비의 합계입니다. 광고비와 입력하지 않은 세금 등은
        제외했어요.
      </p>
    </section>
  );
}

function BreakChart({p, f}: Sheet) {
  const portionId = useId();
  const [portion, setPortion] = useState(100);
  const selected = saleScenario(f, p, portion);
  const from = -f.fixed,
    to = f.profit;
  const min = Math.min(from, to, 0),
    max = Math.max(from, to, 0);
  const y = (v: number) => (max === min ? 80 : 19 + (122 * (max - v)) / (max - min));
  const zero = y(0),
    end = y(to),
    start = y(from);
  const pos = (selected.sold / p.quantity) * 100;
  const canReach = f.breakEven !== null && f.breakEven <= p.quantity;
  const at = canReach ? (100 * f.breakEven!) / p.quantity : 100;
  const crossing = canReach ? (100 * f.fixed) / f.contribution / p.quantity : 100;
  const note = canReach
    ? pieces(f.breakEven!)
    : f.breakEven === null
      ? '도달 불가'
      : pieces(f.breakEven) + ' 필요';
  return (
    <section className="sf-section sf-break">
      <h2>몇 개부터 이익이 생길까요?</h2>
      <div className="sf-break-title">
        <span>
          손익분기 <b>{note}</b>
        </span>
        <span>{f.firstProfit === null ? '보유 재고 내 이익 없음' : pieces(f.firstProfit) + '부터 이익 발생'}</span>
      </div>
      <figure
        className="sf-chart"
        aria-label={'첫 비용 ' + money(f.fixed) + ' · 손익분기 ' + note + ' · 전량 판매 손익 ' + money(f.profit)}
      >
        <div className="sf-chart-top">
          <span>시작 {money(from)}</span>
          <span>전량 판매 {money(to)}</span>
        </div>
        <div className="sf-plot">
          <svg viewBox="0 0 100 160" preserveAspectRatio="none" aria-hidden>
            <polygon
              points={`0,${zero} 0,${start} ${crossing},${canReach ? zero : end} 100,${zero}`}
              fill="#ffdfcc"
            />
            {canReach && <polygon points={`${crossing},${zero} 100,${end} 100,${zero}`} fill="#cce8fc" />}
            <line x1="0" x2="100" y1={zero} y2={zero} stroke="#7993b2" strokeDasharray="4 4" />
            <line x1="0" y1={start} x2={crossing} y2={canReach ? zero : end} stroke="#cd571b" strokeWidth="3" />
            {canReach && <line x1={crossing} y1={zero} x2="100" y2={end} stroke="#244a87" strokeWidth="3" />}
            <line x1={pos} x2={pos} y1={y(selected.result)} y2="160" stroke="#193863" strokeDasharray="4 4" />
          </svg>
          <div className="sf-dot" style={{left: pos + '%', top: y(selected.result) / 1.6 + '%'}} />
          <small style={{top: zero / 1.6 + '%'}}>0원</small>
          {canReach && (
            <>
              <div
                className="sf-cross"
                style={{left: at + '%', top: y(f.contribution * f.breakEven! - f.fixed) / 1.6 + '%'}}
              />
              <b
                className="sf-tag"
                style={{
                  left: 'clamp(53px,' + at + '%,calc(100% - 53px))',
                  top: y(f.contribution * f.breakEven! - f.fixed) / 1.6 + '%',
                  transform: at > 50 ? 'translate(-50%,12px)' : 'translate(-50%,-135%)',
                }}
              >
                손익분기 {note}
              </b>
            </>
          )}
        </div>
        <div className="sf-chart-top">
          <span>0개</span>
          <span className="sf-key">
            <i />
            손실 <i />
            이익
          </span>
          <span>{pieces(p.quantity)}</span>
        </div>
      </figure>
      <div className="sf-range">
        <label htmlFor={portionId}>
          판매 비율 가정 <b>{portion}%</b>
        </label>
        <input
          id={portionId}
          type="range"
          min="0"
          max="100"
          value={portion}
          onChange={(e) => setPortion(Number(e.target.value))}
        />
        <div>
          {[25, 50, 75, 100].map((n) => (
            <button key={n} type="button" aria-pressed={portion === n} onClick={() => setPortion(n)}>
              {n}%
            </button>
          ))}
        </div>
      </div>
      <div className="sf-scenario" aria-live="polite">
        <p>
          {pieces(selected.sold)} 판매 시 누적 손익 <b data-loss={selected.result < 0}>{money(selected.result)}</b>
        </p>
        <p>
          미판매 재고 {pieces(selected.left)} <span>매입원가 {money(selected.stock)}</span>
        </p>
      </div>
      <p className="op-caption">
        판매 수량은 소수점 아래를 버린 비교 가정입니다. 손익분기점은 판매 이익으로 초기 고정비를 충당하는
        시점이에요. 미판매 재고와 정산 시차가 있어 투자금이 모두 현금으로 돌아오는 시점과는 달라요.
      </p>
    </section>
  );
}

function Funds({p, f}: Sheet) {
  const rows = [
    ['상품 매입비', f.purchase],
    ['제작비', p.fixed],
    ['인증비', p.certification],
    ['잔여 운영자금', Math.max(f.remaining, 0)],
  ] as const;
  const base = Math.max(p.available, f.initial);
  return (
    <section className="sf-section sf-funds">
      <h2>판매를 시작하고 얼마가 남을까요?</h2>
      <p className="sf-cash-label">{f.shortfall ? '부족 자금' : '잔여 운영자금'}</p>
      <strong className="sf-cash" data-loss={f.shortfall > 0}>
        {money(Math.abs(f.remaining))}
      </strong>
      <div className="sf-chart-top">
        <span>총예산 {money(p.available)}</span>
        <span>초기 필수 지출 {money(f.initial)}</span>
      </div>
      <div
        className="sf-stack"
        role="img"
        aria-label={
          '예산 ' + won(p.available) + ' 중 초기 지출 ' + won(f.initial) + ' · 부족 자금 ' + won(f.shortfall)
        }
      >
        {rows.map(([k, value], i) => (
          <i key={k} data-tone={i} style={{width: (base ? (100 * value) / base : 0) + '%'}} />
        ))}
        {f.shortfall > 0 && <span style={{width: (100 * f.shortfall) / base + '%'}} />}
      </div>
      <dl>
        {rows.map(([k, v], i) => (
          <div key={k}>
            <dt>
              <i data-tone={i} />
              {k}
            </dt>
            <dd>{money(v)}</dd>
          </div>
        ))}
      </dl>
      {f.shortfall > 0 ? (
        <p className="sf-short">
          부족 자금 <b>{money(f.shortfall)}</b>
          {' · '}현재 예산에서 최대 <b>{pieces(f.capacity!)}</b> 구매 가능
          {p.available < f.fixed && (
            <span>매입 전에도 고정비가 예산보다 {money(f.fixed - p.available)} 많아요.</span>
          )}
        </p>
      ) : (
        <p className="sf-short">
          {p.available === 0
            ? '총예산이 0원이라 자금 안정성은 0점이에요.'
            : '예산의 ' + pct(f.metrics[2].rate!) + '를 운영자금으로 남겨 두게 돼요.'}
        </p>
      )}
      <p className="op-caption">
        잔여 운영자금은 반품 처리, 정산 지연, 재발주에 대비할 예비비예요. 배송비 등 판매할 때 들어가는 비용은 초기
        지출에서 제외했어요.
      </p>
    </section>
  );
}

export function FinanceView({record, onPriceChange, onEdit, back, children, details}: Props) {
  const {input: p, finance, chapters, financeAd} = record.starter!;
  const f = finance!;
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const advice = useRef<HTMLElement>(null);
  const [consult, setConsult] = useState(false);
  return (
    <div className="op-root sf-report">
      <header className="op-heading">
        <div className="op-label">STARTER　/　수익 구조 진단서</div>
        <h1 ref={heading} tabIndex={-1}>
          지금 조건으로 판매를 시작해도 될까요?
        </h1>
        <p>
          {record.name}　·　판매가 {money(p.price)}　·　초도 수량 {pieces(p.quantity)}{' '}
          {!onEdit && '　·　' + day(record.createdAt) + ' 저장 기준'}
        </p>
        {record.examples && <p>추가 비용에 참고값이 포함되어 있어요. 실제 견적에 맞춰 수정할 수 있어요.</p>}
      </header>
      <Verdict
        f={f}
        onAdvice={() => {
          advice.current?.focus({preventScroll: true});
          advice.current?.scrollIntoView({block: 'start'});
        }}
      />
      <details className="sf-info">
        <summary>
          키츠노드 자체 평가 기준 · {f.version} <ChevronDown />
        </summary>
        <p>입력한 조건의 수익과 자금을 평가합니다. 판매 성공 확률이나 시장 수요를 예측하지 않습니다.</p>
        <p>
          개당 이익률과 잔여 자금 비율은 0·10·20·30·40·100%에서 각각 0·40·60·75·90·100점입니다. 손익분기 판매
          비율은 0·20·40·60·80·100%에서 100·90·75·60·40·0점입니다. 각 구간 안에서 선형으로 계산합니다.
        </p>
        <p>
          항목별 원점수에 40%·30%·30%를 적용해 합산한 뒤 반올림합니다. S 90점 이상, A 75점 이상, B 60점 이상, C
          40점 이상, D 40점 미만입니다. 전량 판매 이익이 0원 이하면 D, 예산이 부족하면 최고 C로 제한합니다.
        </p>
      </details>
      <div className="op-glass sf-body">
        <Earnings f={f} p={p} priceChange={onPriceChange} />
        <div className="sf-columns">
          <BreakChart f={f} p={p} />
          <Funds f={f} p={p} />
        </div>
        <section className="sf-section sf-actions" ref={advice} tabIndex={-1}>
          <h2>지금 가장 먼저 바꿔야 할 것은?</h2>
          <p>각 변경안을 하나씩 적용하고 변경한 수량을 모두 판매한다고 가정했어요.</p>
          {f.advice.map((idea, i) => (
            <article key={idea.title}>
              <span>{String(i + 1).padStart(2, '0')}</span>
              <div>
                <h3>{idea.title}</h3>
                <p>{idea.detail}</p>
                {idea.price && onPriceChange && (
                  <button
                    className="op-link"
                    onClick={() => {
                      onPriceChange(idea.price!);
                      heading.current?.focus({preventScroll: true});
                      heading.current?.scrollIntoView({block: 'center'});
                    }}
                  >
                    이 판매가로 다시 계산 <ArrowRight />
                  </button>
                )}
              </div>
              {idea.after !== null && (
                <div className="sf-delta">
                  <span>
                    {money(f.profit)} → {money(idea.after)}
                  </span>
                  <strong data-loss={idea.delta! < 0}>{change(idea.delta!)}</strong>
                </div>
              )}
            </article>
          ))}
        </section>
      </div>
      <div className="op-folds">
        {details ?? (
          <>
            <details>
              <summary>
                재고 및 재발주 일정 확인하기 <ChevronDown />
              </summary>
              <p>{chapters[1].headline}</p>
              {chapters[1].items.map(([k, v]) => (
                <p key={k}>
                  {k} · {v}
                </p>
              ))}
            </details>
            {financeAd && (
              <details>
                <summary>
                  광고를 진행한다면? <ChevronDown />
                </summary>
                <p>
                  저장된 비교 가정 · 클릭당 {money(financeAd.cpc)} · 전환율 {num(financeAd.rate)}% · 주문당{' '}
                  {num(financeAd.units)}개 ·{' '}
                  {financeAd.mode === 'share'
                    ? '광고 판매 비중 ' + pct(financeAd.value)
                    : '광고비 ' + money(financeAd.value)}
                </p>
              </details>
            )}
          </>
        )}
        <CostDetails input={p} title="상세 비용 확인하기" />
      </div>
      <div className="op-footer">
        {children}
        {onEdit && (
          <button className="op-button" onClick={onEdit}>
            <PenLine />
            입력 조건 변경하기
          </button>
        )}
        {back && (
          <button className="op-link" data-diagnosis-back onClick={back}>
            <ArrowLeft /> 예상 수익으로 돌아가기
          </button>
        )}
      </div>
      <section className="sf-consult">
        <div>
          <h2>
            숫자로 확인한 가능성,
            <br />
            이제 실제 사업으로 구체화해 볼까요?
          </h2>
          <p>
            상품 구성부터 판매 전략, 브랜드 방향까지
            <br />
            키츠노드와 함께 구체적으로 점검해 보세요.
          </p>
        </div>
        <button className="op-button op-consult" aria-expanded={consult} onClick={() => setConsult(!consult)}>
          {consult ? '상담 양식 닫기' : '키츠노드와 상담하기'}
          <ArrowRight />
        </button>
      </section>
      {consult && (
        <ConsultationForm
          titleId={titleId}
          diagnosis={[record.name, f.message, f.advice[0].title].join(' · ')}
          report={{
            name: record.name,
            type: 'STARTER',
            metrics: [
              ['종합등급', f.grade + ' · ' + f.score + '점'],
              ['전량 판매 이익', money(f.profit)],
            ],
            checks: f.advice.map((a) => a.title),
            view: () => heading.current?.focus(),
          }}
        />
      )}
    </div>
  );
}
