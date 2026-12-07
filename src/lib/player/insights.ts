/**
 * Cross-checks between operating style (v2 survey), revenue stage and business numbers.
 *
 * Every finding separates four kinds of basis:
 *  - evidence:    numbers the user entered or that were looked up (실제 입력 및 조회 데이터)
 *  - style:       survey-based reading (설문 응답 기반 해석)
 *  - check:       what still needs to be confirmed (추가 확인이 필요한 사항)
 *  - assumptions: simulation under stated assumptions (가정에 기반한 시뮬레이션)
 *
 * A style alone never creates a problem: findings need data (or a user-reported observation)
 * that points to it. Style without data becomes a question to check, not a finding.
 */
import { won, pct, count, ceilCount, type AdResult, type GrowthGap, type GrowthTarget, type Profitability, type BusinessInput } from './analysis';
import { SURVEY_ITEMS, SURVEY_PARTS, leanText, operatingStyle, type OperatingStyle, type SurveyAnswers, type SurveyPart } from './survey';

export const INSIGHT_RULES_VERSION = 'player-rules-2026-12-v2';

export type MarketEvidence = { term: string; volume: string | null; date: string; status: 'found' | 'empty' | 'failed' | 'skipped'; related?: { keyword: string; volume: string; max: number }[] };

/** Optional facts the user reports in the business step. '' = not answered. */
export type Observations = {
  newCustomerSales: 'up' | 'flat' | 'down' | 'unknown' | '';
  acquisitionCost: 'up' | 'flat' | 'down' | 'unknown' | '';
  approvalDelay: 'often' | 'sometimes' | 'rarely' | 'unknown' | '';
  channelMessage: 'same' | 'differs' | 'unknown' | '';
};
export const emptyObservations: Observations = { newCustomerSales: '', acquisitionCost: '', approvalDelay: '', channelMessage: '' };
export const OBSERVATION_QUESTIONS: { key: keyof Observations; label: string; options: readonly (readonly [string, string])[] }[] = [
  { key: 'newCustomerSales', label: '최근 3개월, 처음 구매한 고객에게서 나온 매출은 어땠나요?', options: [['up', '늘었어요'], ['flat', '비슷해요'], ['down', '줄었어요'], ['unknown', '모르겠어요']] },
  { key: 'acquisitionCost', label: '최근 3개월, 신규 고객 한 명을 얻는 데 드는 비용은 어땠나요?', options: [['up', '늘었어요'], ['flat', '비슷해요'], ['down', '줄었어요'], ['unknown', '모르겠어요']] },
  { key: 'approvalDelay', label: '승인이나 확인을 기다리느라 업무가 늦어지는 일이 있나요?', options: [['often', '자주 있어요'], ['sometimes', '가끔 있어요'], ['rarely', '거의 없어요'], ['unknown', '모르겠어요']] },
  { key: 'channelMessage', label: '판매 채널마다 대표 상품을 소개하는 핵심 메시지가 같나요?', options: [['same', '같아요'], ['differs', '채널마다 달라요'], ['unknown', '모르겠어요']] },
];
export function cleanObservations(raw: unknown): Observations {
  const out = { ...emptyObservations };
  if (!raw || typeof raw !== 'object') return out;
  for (const q of OBSERVATION_QUESTIONS) {
    const v = (raw as Record<string, unknown>)[q.key];
    if (typeof v === 'string' && q.options.some(([k]) => k === v)) (out as Record<string, string>)[q.key] = v;
  }
  return out;
}
const observed = (key: keyof Observations, value: string) => {
  const q = OBSERVATION_QUESTIONS.find(x => x.key === key)!;
  return `사용자 응답: ${q.label.replace(/\?$/, '')} → ${q.options.find(([k]) => k === value)?.[1] ?? value}`;
};

export type FindingArea = 'profit' | 'cash' | 'growth' | 'ads' | 'inventory' | 'operation' | 'market' | 'marketing' | 'organization' | 'branding';
export type Finding = {
  /** Lower comes first. */
  rank: number;
  area: FindingArea;
  title: string;
  /** Entered or looked-up numbers, and user-reported observations. */
  evidence: string[];
  /** What still needs to be confirmed. */
  check: string;
  /** v1 records: quoted survey answers. v2 findings keep this empty and use `style`. */
  answers: string[];
  /** Survey-based reading (v2). */
  style?: string[];
  /** Results that depend on stated assumptions. */
  assumptions?: string[];
  /** 'issue' when the data shows a problem; 'unverified' when data is missing. */
  kind: 'issue' | 'unverified';
};

export type InsightInput = {
  answers: SurveyAnswers;
  goal: GrowthTarget;
  business: BusinessInput;
  profit: Profitability;
  gap: GrowthGap;
  ad: AdResult;
  market: MarketEvidence | null;
  observations?: Observations;
};

const styleOf = (style: OperatingStyle, part: SurveyPart, text: string) => {
  const lean = leanText(style[part]);
  return lean ? `설문 ${SURVEY_PARTS[part].label}: ${lean} — ${text}` : null;
};
const leans = (style: OperatingStyle, part: SurveyPart, pole: 'a' | 'b') => style[part].lean === pole;

export function findings(x: InsightInput): Finding[] {
  const out: Finding[] = [];
  const { goal, profit: p, gap, ad, business: b } = x;
  const style = operatingStyle(x.answers);
  const obs = x.observations ?? emptyObservations;

  // 1. Current profitability.
  if (p.contribution !== null && p.contribution <= 0) {
    out.push({ rank: 1, area: 'profit', kind: 'issue', title: '판매할수록 손실이 커지는 구조 점검',
      evidence: [`광고비 차감 전 공헌이익 ${won(p.contribution)} (매출의 ${pct(p.contributionRate ?? 0)})`],
      check: '판매가, 상품 원가, 판매 변동비 중 어느 항목이 매출보다 큰지 확인이 필요합니다.', answers: [] });
  } else if (p.profit < 0) {
    out.push({ rank: 1, area: 'profit', kind: 'issue', title: '현재 사업의 월 손실 점검',
      evidence: [`입력 비용 기준 월평균 이익 ${won(p.profit)} (이익률 ${pct(p.profitRate ?? 0)})`],
      check: '광고비와 고정 운영비가 공헌이익을 넘는지, 비용 항목별로 확인이 필요합니다.', answers: [] });
  }

  // 2. Cash and cost structure.
  if (b.cash !== null && gap.additionalProductCost !== null && gap.additionalProductCost > 0 && b.cash < gap.additionalProductCost) {
    out.push({ rank: 2, area: 'cash', kind: 'issue', title: '목표 판매량에 필요한 운영자금 점검',
      evidence: [`가용 운영자금 ${won(b.cash)}`],
      assumptions: [`목표 판매량 기준 월 추가 상품 원가 약 ${won(gap.additionalProductCost)} (현재 판매 단가·원가율 유지 가정)`],
      check: '추가 재고 매입과 판매 대금 회수 시점 사이에 필요한 자금을 확인할 필요가 있습니다.', answers: [] });
  }
  if (p.partial) {
    out.push({ rank: 2.5, area: 'cash', kind: 'unverified', title: '미확인 비용 확인',
      evidence: [`확인되지 않은 비용: ${p.unknownLabels.join(', ')}`],
      check: '이익은 입력한 비용만 반영한 값입니다. 빠진 비용을 확인하면 실제 이익이 달라질 수 있습니다.', answers: [] });
  }

  // 3. Target vs. current scale.
  const doubling = goal.growthRate === null ? goal.target > 0 : goal.growthRate >= 100;
  if (goal.direction === 'up' && doubling) {
    const plan = leans(style, 'planning', 'a') ? styleOf(style, 'planning', '목표에서 거꾸로 계산해 계획을 세우는 편입니다.')
      : leans(style, 'planning', 'b') ? styleOf(style, 'planning', '시장 반응을 보며 다음 단계를 정하는 편입니다.') : null;
    out.push({ rank: 3, area: 'growth', kind: 'issue', title: '목표 매출과 현재 사업 규모의 차이 점검',
      evidence: [goal.growthRate === null ? `현재 연매출 0원 → 목표 ${won(goal.target)}` : `목표 성장률 ${pct(goal.growthRate)} (${goal.months}개월)`],
      assumptions: gap.additionalUnits !== null && gap.additionalUnits > 0 ? [`현재 판매가 기준 월 ${count(ceilCount(gap.additionalUnits))}개 추가 판매 필요 (현재 판매 단가 유지 가정)`] : [],
      style: plan ? [plan] : [],
      check: leans(style, 'planning', 'a')
        ? '계획된 목표와 실제 시장 반응이 연결되고 있는지 추가 확인할 필요가 있습니다. 목표 판매량에 필요한 재고, 운영자금, 물류 조건도 함께 검토해 보세요.'
        : leans(style, 'planning', 'b')
          ? '시험한 결과를 목표 규모로 확대할 기준과 일정이 있는지 확인할 필요가 있습니다. 목표 판매량에 필요한 재고, 운영자금, 물류 조건도 함께 검토해 보세요.'
          : '목표 판매량 확대에 필요한 재고, 운영자금 및 물류 조건을 함께 검토할 필요가 있습니다.',
      answers: [] });
  }

  // 4. Advertising profitability (example 01 when the survey leans to new customers).
  const adLoss = ad.status === 'running' && ad.contribution !== null && ad.contribution < 0;
  if (adLoss) {
    const newFirst = leans(style, 'marketing', 'a');
    out.push({ rank: 4, area: 'ads', kind: 'issue', title: newFirst ? '신규 고객 확보 비용과 첫 구매 이익 점검' : '광고비 차감 후 공헌이익 점검',
      evidence: [
        `ROAS ${ad.roas === null ? '미확인' : pct(ad.roas)} / 공헌이익 기준 손익분기 ROAS ${ad.breakEvenRoas === null ? '계산 불가' : pct(ad.breakEvenRoas)}`,
        `광고비 차감 후 광고 기여 공헌이익 ${won(ad.contribution!)}${ad.rateBasis === 'business-average' ? ' (사업 평균 공헌이익률 가정)' : ''}`,
        ...(ad.cpa !== null ? [`광고 주문 1건당 비용(CPA) ${won(ad.cpa)}`] : []),
        ...(obs.acquisitionCost === 'up' ? [observed('acquisitionCost', 'up')] : []),
      ],
      style: newFirst ? [styleOf(style, 'marketing', '신규 고객 확보 활동에 집중하는 운영 방식입니다.')!] : [],
      check: newFirst
        ? '현재 고객 획득 비용과 첫 구매에서 남는 이익의 관계를 추가로 검토할 필요가 있습니다.'
        : '광고 대상 상품의 실제 마진과 광고 귀속 기준을 확인한 뒤, 광고 조건을 다시 검토할 필요가 있습니다.',
      answers: [] });
  } else if (obs.acquisitionCost === 'up' && leans(style, 'marketing', 'a')) {
    out.push({ rank: 6.1, area: 'marketing', kind: 'issue', title: '신규 고객 확보 비용 점검',
      evidence: [observed('acquisitionCost', 'up'), ...(ad.cpa !== null ? [`광고 주문 1건당 비용(CPA) ${won(ad.cpa)}`] : [])],
      style: [styleOf(style, 'marketing', '신규 고객 확보 활동에 집중하는 운영 방식입니다.')!],
      check: '고객 획득 비용이 늘어난 채널과 첫 구매에서 남는 이익을 함께 확인할 필요가 있습니다.', answers: [] });
  }

  // 5. Inventory and selling conditions.
  if (b.inventory !== null && p.units !== null && p.units > 0) {
    const months = b.inventory / p.units;
    if (months > 6) {
      out.push({ rank: 5, area: 'inventory', kind: 'issue', title: '재고 소진 속도 점검',
        evidence: [`현재 재고 ${count(b.inventory)}개 / 월 판매 ${count(p.units, 0)}개 → 약 ${count(months, 1)}개월분`],
        check: '현재 판매 속도와 재발주 기준이 일치하는지 점검할 필요가 있습니다.', answers: [] });
    } else if (gap.requiredUnits !== null && b.inventory < gap.requiredUnits && goal.direction === 'up') {
      out.push({ rank: 5, area: 'inventory', kind: 'issue', title: '목표 판매량 대비 재고 확보 점검',
        evidence: [`현재 재고 ${count(b.inventory)}개`],
        assumptions: [`목표 월 판매량 약 ${count(ceilCount(gap.requiredUnits))}개 (현재 판매 단가 유지 가정)`],
        check: '목표 판매 속도에서 재고가 소진되는 시점과 입고 소요 기간을 확인할 필요가 있습니다.', answers: [] });
    }
  }

  // 6. Price testing with a thin margin (survey item planning-2, B side).
  const priceTest = x.answers['planning-2'];
  const unitMargin = p.contributionRate;
  if (unitMargin !== null && unitMargin > 0 && unitMargin < 15 && (priceTest === 'b1' || priceTest === 'b2')) {
    const q = SURVEY_ITEMS.find(i => i.id === 'planning-2')!;
    out.push({ rank: 6, area: 'operation', kind: 'issue', title: '가격 변경과 상품당 수익성 점검',
      evidence: [`광고비 차감 전 공헌이익률 ${pct(unitMargin)}`],
      style: [`설문 ‘${q.question}’ → B에 ${priceTest === 'b2' ? '매우' : '조금'} 가까움 (${q.b})`],
      check: '가격 변경에 따른 판매량과 상품당 수익성을 함께 검토할 필요가 있습니다.', answers: [] });
  }

  // 7. Example 02: repeat-customer focus while new-customer sales are flat or falling.
  if (leans(style, 'marketing', 'b') && (obs.newCustomerSales === 'flat' || obs.newCustomerSales === 'down') && goal.direction === 'up') {
    out.push({ rank: 6.2, area: 'marketing', kind: 'issue', title: '신규 고객 유입 구조 점검',
      evidence: [observed('newCustomerSales', obs.newCustomerSales), goal.growthRate === null ? `목표 연매출 ${won(goal.target)}` : `목표 성장률 ${pct(goal.growthRate)} (${goal.months}개월)`],
      style: [styleOf(style, 'marketing', '기존 고객의 재구매를 중심으로 운영하는 방식입니다.')!],
      check: '목표 매출 달성을 위해 신규 고객 유입 구조도 함께 점검할 필요가 있습니다.', answers: [] });
  }

  // 8. Example 03: approvals delaying work.
  if (obs.approvalDelay === 'often') {
    const rules = leans(style, 'organization', 'a'), free = leans(style, 'organization', 'b');
    out.push({ rank: 6.3, area: 'organization', kind: 'issue', title: '반복 승인 과정의 업무 지연 점검',
      evidence: [observed('approvalDelay', 'often')],
      style: rules ? [styleOf(style, 'organization', '공통 업무 기준을 중심으로 운영하고 있습니다.')!]
        : free ? [styleOf(style, 'organization', '담당자가 상황에 맞게 정하는 편이라고 응답했습니다.')!] : [],
      check: rules
        ? '기존 기준이 실제 업무 처리 속도를 개선하는지, 반복적인 승인 과정에서 지연이 발생하는지 검토할 필요가 있습니다.'
        : '담당자가 스스로 결정할 수 있는 범위가 실제로 정해져 있는지, 어떤 결정에서 승인 대기가 반복되는지 확인할 필요가 있습니다.',
      answers: [] });
  }

  // 9. Example 04: core message differs across channels.
  if (obs.channelMessage === 'differs') {
    const custom = leans(style, 'branding', 'b'), same = leans(style, 'branding', 'a');
    out.push({ rank: 6.4, area: 'branding', kind: 'issue', title: '채널별 표현과 핵심 메시지 일관성 점검',
      evidence: [observed('channelMessage', 'differs')],
      style: custom ? [styleOf(style, 'branding', '고객과 채널별 특성에 맞춰 브랜드를 표현하고 있습니다.')!]
        : same ? [styleOf(style, 'branding', '같은 표현을 유지하는 편이라고 응답했습니다.')!] : [],
      check: same
        ? '의도한 공통 메시지가 실제 채널에는 다르게 적용되어 있는지 채널별 상세페이지와 광고 문구를 비교해 확인할 필요가 있습니다.'
        : '채널별 표현의 차별화와 브랜드 핵심 메시지의 일관성을 함께 검토할 필요가 있습니다.',
      answers: [] });
  }

  // 10. Market and product conditions not yet verified.
  if (!x.market || x.market.status !== 'found' || !x.market.volume) {
    out.push({ rank: 7, area: 'market', kind: 'unverified', title: '대표 검색어의 시장 수요 확인',
      evidence: [x.market?.status === 'failed' ? '네이버 검색 수요 조회 실패' : x.market?.status === 'empty' ? `‘${x.market.term}’ 검색량 미확인` : '검색 수요 분석 미진행'],
      check: '대표 상품의 검색 수요와 경쟁 상품 조건은 추가 확인이 필요합니다.', answers: [] });
  }
  return out.sort((a, b2) => a.rank - b2.rank);
}

/** At most three, issues first; missing data only fills remaining slots. Never padded. */
export function priorities(list: Finding[]): Finding[] {
  const issues = list.filter(f => f.kind === 'issue');
  const unverified = list.filter(f => f.kind === 'unverified');
  return [...issues, ...unverified].slice(0, 3);
}

/** Questions to check when only the survey points somewhere (no data either way). */
const STYLE_QUESTIONS: Record<SurveyPart, { a: string; b: string }> = {
  planning: { a: '계획한 목표와 실제 고객 반응을 비교하는 시점을 정해 두었나요?', b: '시험한 결과 중 무엇을 확대하고 무엇을 중단할지 기준이 있나요?' },
  marketing: { a: '첫 구매 고객 한 명을 얻는 데 드는 비용과 첫 구매에서 남는 이익을 알고 있나요?', b: '목표 매출에 필요한 만큼 신규 고객이 들어오고 있는지 확인하고 있나요?' },
  organization: { a: '정해둔 기준 때문에 승인 대기나 업무 지연이 생기지는 않나요?', b: '담당자가 결정할 수 있는 범위와 결과를 확인하는 시점이 정해져 있나요?' },
  branding: { a: '같은 표현이 채널마다 다른 고객에게도 잘 전달되는지 확인했나요?', b: '채널마다 표현이 달라도 모든 채널에 공통으로 남는 핵심 메시지가 있나요?' },
};
const FINDING_OF_PART: Partial<Record<SurveyPart, FindingArea[]>> = { marketing: ['marketing', 'ads'], organization: ['organization'], branding: ['branding'], planning: ['growth'] };

export type StyleQuestion = { part: SurveyPart; lean: string; question: string };
export function styleQuestions(style: OperatingStyle, list: Finding[]): StyleQuestion[] {
  return (Object.keys(STYLE_QUESTIONS) as SurveyPart[]).flatMap(part => {
    const s = style[part];
    if (s.lean !== 'a' && s.lean !== 'b') return [];
    // Skip when a finding already rests on this area's style.
    if (list.some(f => FINDING_OF_PART[part]?.includes(f.area) && (f.style?.length ?? 0) > 0)) return [];
    return [{ part, lean: leanText(s)!, question: STYLE_QUESTIONS[part][s.lean] }];
  });
}
