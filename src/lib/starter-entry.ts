import {model} from '../../keyword-api/src/market-model.mjs';
import {assertOutsideEditor} from './consultation-api';
import {
  marketingBreakEvenPrice,
  salesFundedMarketingPlan,
  sellingCosts,
  type MarketingPlanInput,
} from './marketing-plan';
import {num, won} from './starter-document';

export const labels = {
  demand: '시장 수요',
  competition: '상품 경쟁 여유',
  brand: '브랜드 진입 여지',
  review: '최근 리뷰 흐름',
  price: '판매가 경쟁력',
};
export const keys = Object.keys(labels) as (keyof typeof labels)[];
type Key = keyof typeof labels;
type Grade = keyof typeof model.grades;
type Reviews = {delta: number; daily: number};
export type Rival = {
  brand: string;
  title: string;
  url: string | null;
  price: number;
  hits: number;
  total: number | null;
  first: string;
  week: Reviews | null;
  month: Reviews | null;
};
type Extreme = {brand: string | null; title: string; price: number};
type Prices = {low: Extreme; high: Extreme; average: number; median: number; count: number};
export type ReviewLeader = Omit<Rival, 'hits' | 'total'> & {total: number};
export type Sample = {
  version: string;
  source: string;
  keyword: string;
  category: string;
  family: string;
  spec: string;
  device: 'mobile' | 'pc';
  sort: string;
  method: string;
  observedAt: string;
  expiresAt: string;
  sample: string;
  searches: number | null;
  results: number | null;
  registered: boolean;
  products: number;
  identified: number;
  brands: number;
  density: number | null;
  concentration: number | null;
  reviewMethod: 'created' | 'net';
  rivals: Rival[];
  reviewLeaders?: ReviewLeader[];
  pages: boolean;
  ads: Prices | null;
  organic: Prices | null;
  metrics: Record<Exclude<Key, 'price'>, {n: number; value: number | null; pct: number | null}>;
};
type Status = 'ready' | 'missing' | 'expired' | 'choose' | 'unlinked' | 'error' | 'loading';
export type Lookup = {
  status: Status;
  sample?: Sample;
  previous?: boolean;
  choice?: string;
  choices?: {id: string; label: string}[];
};
export const notices: Record<Status, string> = {
  ready: '',
  missing: '이 대표어와 규격에 맞는 동급 상품 자료가 부족해요.',
  expired: '기존 자료가 만료됐어요.',
  choose: '제품군과 규격을 선택해야 가격을 비교할 수 있어요.',
  unlinked: '승인된 시장 자료가 없어 등급과 경쟁 가격을 산정할 수 없어요.',
  error: '시장 자료를 불러오지 못했어요. 다시 조회해 주세요.',
  loading: '승인된 시장 자료를 찾고 있어요.',
};

export function entryEndpoint() {
  assertOutsideEditor();
  // The market service remains on the keyword API, independently of consultation intake.
  return new URL('starter-market', process.env.NEXT_PUBLIC_KEYWORD_API_URL || 'https://kitsnode.vercel.app/api/keywords');
}
export async function lookupSample(
  term: string,
  device: string,
  choice: string,
  signal: AbortSignal,
): Promise<Lookup> {
  const url = entryEndpoint();
  url.searchParams.set('keyword', term);
  url.searchParams.set('device', device);
  if (choice) url.searchParams.set('choice', choice);
  const response = await fetch(url, {signal, credentials: 'omit', cache: 'no-store'});
  if (response.status === 404) return {status: 'unlinked'};
  if (!response.ok) throw Error();
  const result: Lookup = await response.json();
  if (!['ready', 'missing', 'expired', 'choose', 'unlinked'].includes(result.status)) throw Error();
  if (
    result.status === 'ready' &&
    (result.sample?.version !== model.version || !Array.isArray(result.sample.rivals) || !result.sample.metrics)
  )
    throw Error();
  return result;
}

export const grade = (score: number | null): Grade | null =>
  score === null ? null : (Object.keys(model.grades) as Grade[]).find((g) => score >= model.grades[g])!;
type Scores = Record<Key, number | null>;
export function aggregate(raw: Scores) {
  const scores = {} as Scores,
    grades = {} as Record<Key, Grade | null>;
  let sum = 0,
    weight = 0,
    count = 0;
  for (const k of keys) {
    const v = raw[k];
    const score = v === null ? null : Math.round(Math.max(0, Math.min(100, v)));
    scores[k] = score;
    grades[k] = grade(score);
    if (score !== null) {
      sum += score * model.weights[k];
      weight += model.weights[k];
      count++;
    }
  }
  const provisional =
    count === 4 && scores.demand !== null && scores.competition !== null && scores.brand !== null;
  const total = count === 5 || provisional ? Math.round(sum / weight) : null;
  return {
    scores,
    grades,
    total,
    grade: grade(total),
    state: provisional ? '잠정 등급 · 4/5' : count === 5 ? '종합 등급' : '종합 보류',
  };
}
export function priceScore(price: number, median: number) {
  return Math.round(Math.max(0, 100 - model.premiumPenalty * Math.max(0, price / median - 1)));
}

function decision(a: ReturnType<typeof aggregate>, unit: number, s?: Sample) {
  if (unit <= 0)
    return ['지금 가격으로는 이익이 남지 않아요', '원가를 낮추거나 판매가를 올려 개당 이익부터 확보하세요.'];
  if (a.grades.demand === 'D')
    return ['검색 수요가 낮아요', '소량 주문을 받기 전에 대표어가 고객의 검색어와 맞는지 확인하세요.'];
  if (a.grades.price === 'D')
    return ['비교 상품보다 가격 부담이 커요', '중앙값에 맞춰도 이익이 남는지 확인하세요.'];
  if (
    s?.concentration != null &&
    s.products >= model.products &&
    s.identified >= model.products * model.coverage &&
    s.concentration >= model.concentrationRisk
  )
    return [
      '상위 3개 브랜드에 노출이 집중돼요',
      '대표 상품과 비교해 고객이 내 상품을 고를 이유 한 가지를 확인하세요.',
    ];
  switch (a.grade) {
    case 'S':
    case 'A':
      return ['소량 판매를 검토해 보세요', '적은 수량으로 실제 주문과 반품 비용을 확인하세요.'];
    case 'B':
      return ['조건을 조정한 후 소량으로 검증하세요', '대표 상품과 구성 차이를 확인한 뒤 소량으로 시험하세요.'];
    case 'C':
      return ['상품 조건을 다시 검토하세요', '경쟁 상품과 구성을 비교해 원가를 줄일 항목을 찾으세요.'];
    case 'D':
      return ['시장 진입을 보류하세요', '발주 전에 수요와 가격 조건을 다시 확인하세요.'];
    default:
      return [
        '시장 진입 판단 보류',
        s ? '점수가 없는 항목의 표본부터 확인하세요.' : '우선 같은 규격의 상품이 어떤 가격에 팔리는지 확인하세요.',
      ];
  }
}

// These are price scenarios for the seller's own product, never market observations.
export function sellerPricing(input: MarketingPlanInput) {
  const {price, quantity} = input;
  const plan = salesFundedMarketingPlan(input);
  const seen = new Set<number>();
  const minimum = marketingBreakEvenPrice(input);
  const cases = [-10, -5, 0, 5].flatMap((percent) => {
    const value = Math.max(1, Math.round((price * (100 + percent)) / 100));
    if (percent !== 0 && (value === price || value > 999999999999)) return [];
    if (seen.has(value)) return [];
    seen.add(value);
    return [{percent, price: value, unit: sellingCosts({...input, price: value}).profitRoom / quantity}];
  });
  return {minimum, fee: plan.fee, rate: (100 * plan.profitRoom) / plan.sales, profit: plan.profitRoom, cases};
}

export function shoppingReviewUrl(keyword: string) {
  const url = new URL('https://search.shopping.naver.com/search/all');
  url.searchParams.set('query', keyword.trim());
  url.searchParams.set('sort', 'review');
  return url.href;
}

export function analyzeEntry(input: MarketingPlanInput, term: string, result: Lookup) {
  const s = result.status === 'ready' ? result.sample : undefined;
  const m = s?.metrics,
    brand = m?.brand.pct,
    ads = s?.ads;
  const a = aggregate({
    demand: m?.demand.pct ?? null,
    competition: m?.competition.pct ?? null,
    review: m?.review.pct ?? null,
    brand:
      brand == null || s?.concentration == null
        ? null
        : brand * model.brandDensityWeight + 100 * (1 - s.concentration) * (1 - model.brandDensityWeight),
    price: s?.pages && ads && ads.count >= model.minAds ? priceScore(input.price, ads.median) : null,
  });
  const pricing = sellerPricing(input);
  const unit = pricing.profit / input.quantity;
  const [verdict, action] = decision(a, unit, s);
  const comparison = ads
    ? {
        difference: input.price - ads.average,
        percent: (input.price / ads.average - 1) * 100,
        averagePrice: Math.round(ads.average),
        averageProfit: sellingCosts({...input, price: Math.round(ads.average)}).profitRoom / input.quantity,
      }
    : null;
  const reasons: Partial<Record<Key, string>> = {};
  if (s && m) {
    const shortage = (n: number) => '비교군 부족 (' + n + '/' + model.minPeers + '개)';
    if (a.scores.demand === null) reasons.demand = s.searches === null ? '30일 검색량 없음' : shortage(m.demand.n);
    if (a.scores.competition === null)
      reasons.competition = !s.results
        ? '전체 결과 수 부족'
        : s.searches === null
          ? '검색량 없음'
          : shortage(m.competition.n);
    if (a.scores.brand === null)
      reasons.brand =
        s.products < model.products
          ? '동급 상품 부족 (' + s.products + '/' + model.products + '개)'
          : s.identified < s.products * model.coverage
            ? '브랜드 식별률 ' + num(model.coverage * 100) + '% 미만'
            : s.searches === null
              ? '검색량 없음'
              : shortage(m.brand.n);
    if (a.scores.review === null)
      reasons.review =
        m.review.value === null
          ? '7일 이력 부족 (' + s.rivals.filter((r) => r.week).length + '/' + model.minReviews + '개)'
          : shortage(m.review.n);
    if (a.scores.price === null)
      reasons.price = !s.pages
        ? '광고 1~2페이지 확인 필요'
        : '동급 광고 상품 부족 (' + (ads?.count ?? 0) + '/' + model.minAds + '개)';
  }
  const facts = [
    s?.searches != null && '30일 검색 ' + num(s.searches) + '회',
    s?.concentration != null && '상위 3개 브랜드 ' + num(s.concentration * 100) + '%',
    ads && '광고가 중앙값 ' + won(ads.median),
  ].filter(Boolean);
  const reason = facts.length
    ? facts.join(' · ')
    : '판매가 ' + won(input.price) + ' · 개당 총비용 ' + won(input.price - unit);
  return {
    ...a,
    version: model.version,
    weights: model.weights,
    term: s?.keyword || term,
    status: result.status,
    sample: s,
    previous: !!result.previous,
    unit,
    pricing,
    price: input.price,
    comparison,
    verdict,
    action,
    reason,
    reasons,
  };
}
export type Entry = ReturnType<typeof analyzeEntry>;
export const reviewLabel = (s: Sample) => (s.reviewMethod === 'net' ? '일평균 리뷰 순증' : '하루 평균 새 리뷰');
export const change = (v: number) => (v < 0 ? '순감 ' + num(-v) : v > 0 ? '+' + num(v) : '0');
export const observation = (s: Sample) =>
  [
    s.source,
    s.category,
    s.family,
    s.spec,
    s.device === 'mobile' ? '모바일' : 'PC',
    s.sort,
    s.observedAt.slice(0, 16).replace('T', ' ') + ' KST',
  ].join(' · ');
export function indicators(s: Sample): [string, string][] {
  const ratio = (n: number | null) =>
    n == null ? '—' : n.toLocaleString('ko-KR', {maximumSignificantDigits: 5}) + '회';
  return [
    ['최근 30일 검색량', s.searches === null ? '—' : num(s.searches) + '회'],
    [s.registered ? '전체 등록 상품 수' : '검색 결과 상품 수', s.results === null ? '—' : num(s.results) + '개'],
    ['상품당 검색량', ratio(s.metrics.competition.value)],
    ['관측 고유 브랜드', s.products ? num(s.brands) + '개' : '—'],
    ['관측 브랜드당 검색량', ratio(s.density)],
  ];
}
