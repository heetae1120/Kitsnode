'use client';
import {useId, useRef, useState, type ReactNode} from 'react';
import {ArrowLeft, ArrowRight, ChevronDown, RefreshCw} from 'lucide-react';
import type {DiagnosisDocument} from '@/lib/diagnosis-document';
import {
  change,
  indicators,
  keys,
  labels,
  notices,
  observation,
  reviewLabel,
  type Entry,
  type Lookup,
  type Sample,
} from '@/lib/starter-entry';
import {num, won} from '@/lib/starter-document';
import {productLink} from '@/lib/starter-market';
import {ConsultationForm} from './consultation-form';
import {CostDetails} from './starter-opportunity-view';
import './starter-entry.css';

type Props = {
  record: DiagnosisDocument;
  children?: ReactNode;
  details?: ReactNode;
  back?: () => void;
  query?: string;
  lookup?: Lookup;
  onSearch?: (term: string, choice?: string) => void;
  onPriceChange?: (price: number) => void;
};

function Summary({entry: e, examples}: {entry: Entry; examples: boolean}) {
  const s = e.sample;
  return (
    <section className="op-glass me-summary">
      <div className="me-top" aria-live="polite">
        <div className="me-call">
          {e.grade && (
            <div className="me-grade" data-grade={e.grade}>
              <small>{e.state}</small>
              <strong>{e.grade}</strong>
              <span>
                <b>{e.total}</b> / 100점
              </span>
            </div>
          )}
          <div>
            <h2>{e.verdict}</h2>
            <p>{e.reason}</p>
            {notices[e.status] && <p>{notices[e.status]}</p>}
            <p className="me-profit">
              광고비 제외 개당 예상 이익 <b data-loss={e.unit < 0}>{won(e.unit)}</b>
            </p>
            <p className="me-task">
              <b>먼저 할 일</b> {e.action}
            </p>
          </div>
        </div>
        {s && (
          <div className="me-metrics">
            {keys.map((k) => (
              <div className="me-score" key={k} data-grade={e.grades[k]}>
                <span>{labels[k]}</span>
                {e.scores[k] === null ? (
                  <small>{e.reasons[k]}</small>
                ) : (
                  <>
                    <div aria-hidden>
                      <i style={{width: e.scores[k] + '%'}} />
                    </div>
                    <b>{e.grades[k]}</b>
                    <span>{e.scores[k]}점</span>
                  </>
                )}
              </div>
            ))}
            {!e.grade && <p className="op-caption">종합 보류 · 평가할 수 있는 항목만 표시했어요.</p>}
          </div>
        )}
      </div>
      {s && (
        <>
          <dl className="me-stats">
            {indicators(s).map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p className="op-caption">
            {e.previous && <b>이전 승인 자료 사용 · </b>}
            {observation(s)}
          </p>
        </>
      )}
      <p className="op-caption">
        전량 판매와 입력 비용 기준입니다. {examples && '비용에 참고값이 포함됐어요. '}
        {s && '검색 횟수는 관심의 규모를 나타냅니다. 구매자 수와는 다릅니다.'}
      </p>
    </section>
  );
}

function Rivals({s}: {s: Sample}) {
  const [period, setPeriod] = useState<'week' | 'month'>('week');
  const [expanded, setExpanded] = useState(false);
  const rows = s.rivals;
  const any = rows.some((row) => row.week || row.month);
  const samples = rows.filter((row) => row[period]).length;
  const columns = [
    '브랜드 · 대표 상품',
    '판매가',
    '누적 리뷰',
    s.reviewMethod === 'net' ? '기간 순증' : '기간 신규',
    reviewLabel(s),
  ];
  return (
    <section className="op-panel me-rivals">
      <h2>어떤 브랜드에 리뷰가 쌓일까요?</h2>
      <div className="me-controls">
        <p>
          일반 검색 {s.products}개 중 브랜드 식별 {s.identified}개
        </p>
        {any && (
          <div className="me-tabs" role="group" aria-label="리뷰 기간">
            {(['week', 'month'] as const).map((k) => (
              <button key={k} aria-pressed={period === k} onClick={() => setPeriod(k)}>
                {k === 'week' ? '7일' : '30일'}
              </button>
            ))}
          </div>
        )}
      </div>
      {s.concentration !== null && (
        <p className="op-caption">
          식별 상품 중 상위 3개 브랜드 비중 {num(s.concentration * 100)}%
          {s.concentration >= 0.7 && ' · 소수 브랜드에 집중'}
        </p>
      )}
      {rows.length > 0 ? (
        <>
          <p className="op-caption">
            {s.observedAt.slice(0, 10)} 관측 ·{' '}
            {any
              ? (period === 'week' ? '7일' : '30일') + ' 유효 표본 ' + samples + '개'
              : '비교 가능한 이력이 없어 누적 리뷰를 표시합니다.'}
          </p>
          <table className="me-table" data-daily={samples > 0}>
            <thead>
              <tr>
                {columns.slice(0, samples ? 5 : 3).map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, expanded ? 10 : 5).map((row) => {
                const r = row[period],
                  url = productLink(row.url);
                return (
                  <tr key={row.brand}>
                    <th scope="row">
                      <b>{row.brand}</b>
                      {url ? (
                        <a href={url} target="_blank" rel="noopener noreferrer">
                          {row.title} ↗
                        </a>
                      ) : (
                        <span>{row.title}</span>
                      )}
                      {!r && <small>최초 관측 {row.first}</small>}
                    </th>
                    <td data-label={columns[1]}>{won(row.price)}</td>
                    <td data-label={columns[2]}>{row.total === null ? '—' : num(row.total) + '건'}</td>
                    {samples > 0 && (
                      <>
                        <td data-label={columns[3]}>{r ? change(r.delta) + '건' : '—'}</td>
                        <td data-label={columns[4]}>
                          <b>{r ? change(r.daily) + '건' : '—'}</b>
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length > 5 && (
            <button className="op-link" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
              {expanded ? '접기' : '브랜드 ' + (rows.length - 5) + '개 더 보기'}
            </button>
          )}
          <p className="op-caption">
            동급 고유 상품 수가 많은 브랜드부터 표시하고, 동률은 첫 노출 순으로 정렬했어요. 리뷰는 각 브랜드에서
            가장 먼저 노출된 상품 한 개의 기록입니다.
          </p>
        </>
      ) : (
        <p>동급 상품에서 브랜드를 식별할 자료가 부족해요.</p>
      )}
    </section>
  );
}

function PriceInput({price, apply}: {price: number; apply: (value: number) => void}) {
  const [invalid, setInvalid] = useState(false);
  return (
    <form
      className="op-form"
      onSubmit={(ev) => {
        ev.preventDefault();
        const raw = String(new FormData(ev.currentTarget).get('price')).trim().replaceAll(',', '');
        const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
        if (!Number.isSafeInteger(n) || n < 1 || n > 999999999999) {
          setInvalid(true);
          return;
        }
        setInvalid(false);
        apply(n);
      }}
    >
      <label>
        내 판매가 (원)
        <input
          defaultValue={num(price)}
          onFocus={(event) => event.currentTarget.select()}
          onChange={() => setInvalid(false)}
          inputMode="numeric"
          required
          name="price"
          aria-invalid={invalid}
        />
      </label>
      <button className="op-button">판매가 적용</button>
      {invalid && <p role="alert">판매가는 1원 이상의 정수로 12자리까지 입력해 주세요.</p>}
    </form>
  );
}

function Pricing({entry: e, onPriceChange}: {entry: Entry; onPriceChange?: Props['onPriceChange']}) {
  const s = e.sample,
    ads = s?.ads,
    c = e.comparison,
    organic = s?.organic;
  const prices = ads ? [ads.low.price, ads.average, e.price, ads.high.price] : [];
  const min = Math.min(...prices),
    max = Math.max(...prices);
  return (
    <section className="op-panel me-pricing">
      <h2>내 가격은 어디쯤일까요?</h2>
      {onPriceChange ? (
        <PriceInput key={e.price} price={e.price} apply={onPriceChange} />
      ) : (
        <p>
          내 판매가 <b>{won(e.price)}</b>
        </p>
      )}
      {onPriceChange && ads && (
        <p>
          적용한 판매가 {won(e.price)} · 개당 예상 이익 <b>{won(e.unit)}</b>
        </p>
      )}
      {ads && c && s ? (
        <>
          <div className="me-axis">
            {prices.map((value, i) => (
              <div key={i} data-own={i === 2}>
                <span>{['최저가', '평균가', '내 가격', '최고가'][i]}</span>
                <div aria-hidden>
                  <i style={{left: (min === max ? 50 : (100 * (value - min)) / (max - min)) + '%'}} />
                </div>
                <b>{won(value)}</b>
              </div>
            ))}
          </div>
          <p>
            {c.difference === 0
              ? '평균가와 같아요.'
              : '평균보다 ' +
                won(Math.abs(c.difference)) +
                ' (' +
                num(Math.abs(c.percent)) +
                '%) ' +
                (c.difference > 0 ? '높아요.' : '낮아요.')}
          </p>
          <p>
            평균가 {won(c.averagePrice)}로 팔면 개당{' '}
            <b data-loss={c.averageProfit < 0}>{won(Math.abs(c.averageProfit))}</b>
            {c.averageProfit < 0 ? ' 손실이에요.' : c.averageProfit === 0 ? '으로 손익분기예요.' : '이 남아요.'}
          </p>
          <div className="me-extreme">
            {[ads.low, ads.high].map((item, i) => (
              <p key={i}>
                <b>{i ? '최고가' : '최저가'}</b> {item.brand} {item.title}
              </p>
            ))}
          </div>
          <p className="op-caption">
            네이버 쇼핑검색광고 {ads.count}개 · 중앙값 {won(ads.median)} · {s.device === 'pc' ? 'PC' : '모바일'} ·{' '}
            {s.observedAt.slice(0, 10)} · {s.pages ? '1~2페이지 확인' : '페이지 확인 미완료'}
          </p>
        </>
      ) : organic ? (
        <p>
          일반 상품 {organic.count}개 참고가 · 최저 {won(organic.low.price)} · 평균 {won(organic.average)} · 최고{' '}
          {won(organic.high.price)}. 광고가 평가에서 제외했어요.
        </p>
      ) : onPriceChange ? (
        <p>판매가를 바꾸면 수수료와 고정비를 반영해 이익을 다시 계산해요.</p>
      ) : null}
    </section>
  );
}

export function EntryView({record, query, lookup, onSearch, onPriceChange, back, details, children}: Props) {
  const [consult, setConsult] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const {input, chapters, entry} = record.starter!;
  const e = entry!,
    s = e.sample;
  return (
    <div className="op-root op-report me-report">
      <header className="op-heading">
        <div className="op-label">STARTER　/　시장 진입 진단서</div>
        <h1 ref={heading} tabIndex={-1}>
          {e.term}, 지금 진입해도 될까요?
        </h1>
        {!onSearch && <p>{record.name} · 저장 시점의 진단 결과</p>}
        {onSearch && (
          <form
            className="me-search"
            onSubmit={(ev) => {
              ev.preventDefault();
              const q = String(new FormData(ev.currentTarget).get('term')).trim();
              if (q) onSearch(q, q === query ? lookup?.choice : undefined);
            }}
          >
            <label>
              대표어 <input key={query} name="term" defaultValue={query} required maxLength={100} />
            </label>
            <button type="submit">
              <RefreshCw size={14} /> 재조회
            </button>
          </form>
        )}
      </header>
      {onSearch && lookup?.choices && lookup.choices.length > 1 && (
        <div className="me-choices">
          {lookup.choices.map((c) => (
            <button
              key={c.id}
              className="op-button"
              aria-pressed={lookup.choice === c.id}
              onClick={() => onSearch(query!, c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
      <Summary entry={e} examples={record.examples} />
      <div className="me-grid">
        {s && <Rivals key={observation(s)} s={s} />}
        <Pricing entry={e} onPriceChange={onPriceChange} />
      </div>
      <div className="op-folds">
        <details>
          <summary>
            평가 기준과 표본 범위 · {e.version} <ChevronDown />
          </summary>
          <p>키츠노드 자체 비교 기준입니다. 성공 확률이나 실제 시장점유율을 뜻하지 않습니다.</p>
          <p>
            다섯 항목을 각각 20%로 평가합니다. S 90점 이상 · A 75점 이상 · B 60점 이상 · C 40점 이상 · D 40점 미만
          </p>
          <p>수요·상품 경쟁·브랜드를 포함한 네 항목을 평가할 수 있으면 네 점수의 평균을 잠정 등급으로 표시해요.</p>
          <p>
            같은 조건의 비교어 20개 이상이 필요합니다. 상품과 브랜드는 검색 규모가 0.5~2배인 비교어만 사용해요.
            브랜드는 브랜드당 검색량 순위와 상위 3개 외의 상품 비중을 절반씩 반영합니다.
          </p>
          <p>
            리뷰는 최근 7일 대표 상품 8개 이상의 일평균 중앙값으로 비교합니다. 가격은 광고 상품 3개 이상일 때
            중앙값 초과율 1%당 2점을 차감합니다.
          </p>
          {s && (
            <>
              <p>
                표본 {s.sample} · {s.method} · {reviewLabel(s)} · 자료 기한 {s.expiresAt.slice(0, 10)}
              </p>
              <p>
                {(['demand', 'competition', 'brand', 'review'] as const)
                  .map((k) => labels[k] + ' 비교어 ' + s.metrics[k].n + '개')
                  .join(' · ')}
              </p>
            </>
          )}
        </details>
        <CostDetails input={input} />
        {details ?? (
          <details>
            <summary>
              재고 일정 및 판매 계획 <ChevronDown />
            </summary>
            <p>{chapters[1].headline}</p>
            {chapters[1].items.map(([k, v]) => (
              <p key={k}>
                {k} · {v}
              </p>
            ))}
          </details>
        )}
      </div>
      <div className="op-footer">
        {children}
        <button className="op-button" aria-expanded={consult} onClick={() => setConsult(!consult)}>
          {consult ? '상담 양식 닫기' : '전문가와 판매 전략 상담하기'} <ArrowRight />
        </button>
        {back && (
          <button className="op-link" data-diagnosis-back onClick={back}>
            <ArrowLeft /> 예상 수익으로 돌아가기
          </button>
        )}
      </div>
      {consult && (
        <ConsultationForm
          titleId={titleId}
          diagnosis={[record.name, e.verdict, e.reason].join(' · ')}
          report={{
            name: record.name,
            type: 'STARTER',
            metrics: [
              ['판매가', won(input.price)],
              ['개당 예상 이익', won(e.unit)],
            ],
            checks: [e.action],
            view: () => heading.current?.focus(),
          }}
        />
      )}
    </div>
  );
}
