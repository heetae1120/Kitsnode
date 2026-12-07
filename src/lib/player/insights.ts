/**
 * Cross-checks between survey answers and business numbers.
 *
 * Every finding names the numbers or answers it rests on. Findings describe what to check
 * next; they never claim the answer caused the result, and never grade the business.
 * Checks without a matching problem in the data produce nothing.
 */
import { SURVEY_ITEMS, TAG_LABELS, answerTag, type SurveyAnswers, type SurveyTag } from './survey';
import { won, pct, count, ceilCount, type AdResult, type GrowthGap, type GrowthTarget, type Profitability, type BusinessInput } from './analysis';

export type MarketEvidence = { term: string; volume: string | null; date: string; status: 'found' | 'empty' | 'failed' | 'skipped'; related?: { keyword: string; volume: string; max: number }[] };

export type Finding = {
  /** Lower comes first; follows the review order in the brief. */
  rank: number;
  area: 'profit' | 'cash' | 'growth' | 'ads' | 'inventory' | 'operation' | 'market';
  title: string;
  /** Numbers or answers this rests on. */
  evidence: string[];
  /** What still needs to be confirmed. */
  check: string;
  /** Survey answers that were cross-checked with the numbers. */
  answers: string[];
  /** 'issue' when the data shows a problem; 'unverified' when data is missing. */
  kind: 'issue' | 'unverified';
};

function answered(answers: SurveyAnswers, id: string, tag: SurveyTag) {
  const item = SURVEY_ITEMS.find(i => i.id === id);
  return item && answerTag(item, answers[id]) === tag ? item : null;
}
function quote(answers: SurveyAnswers, id: string) {
  const item = SURVEY_ITEMS.find(i => i.id === id);
  const value = answers[id];
  if (!item || (value !== 'a' && value !== 'b')) return null;
  const option = value === 'a' ? item.a : item.b;
  return `설문 ‘${item.question}’ → ${option.label} (${TAG_LABELS[option.tag]})`;
}
function countTag(answers: SurveyAnswers, part: string, tag: SurveyTag) {
  return SURVEY_ITEMS.filter(i => i.part === part && answerTag(i, answers[i.id]) === tag).length;
}

export type InsightInput = {
  answers: SurveyAnswers;
  goal: GrowthTarget;
  business: BusinessInput;
  profit: Profitability;
  gap: GrowthGap;
  ad: AdResult;
  market: MarketEvidence | null;
};

export function findings(x: InsightInput): Finding[] {
  const out: Finding[] = [];
  const { answers, goal, profit: p, gap, ad, business: b } = x;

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
      evidence: [`가용 운영자금 ${won(b.cash)}`, `목표 판매량 기준 월 추가 상품 원가 약 ${won(gap.additionalProductCost)}`],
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
    const planAnswers = countTag(answers, 'planning', 'plan-first');
    const q = planAnswers >= 3 ? quote(answers, 'planning-4') : null;
    out.push({ rank: 3, area: 'growth', kind: 'issue', title: '목표 매출과 현재 사업 규모의 차이 점검',
      evidence: [
        goal.growthRate === null ? `현재 연매출 0원 → 목표 ${won(goal.target)}` : `목표 성장률 ${pct(goal.growthRate)} (${goal.months}개월)`,
        ...(gap.additionalUnits !== null && gap.additionalUnits > 0 ? [`현재 판매가 기준 월 ${count(ceilCount(gap.additionalUnits))}개 추가 판매 필요`] : []),
      ],
      check: q
        ? '계획된 목표와 실제 시장 반응이 연결되고 있는지 추가 확인할 필요가 있습니다. 목표 판매량에 필요한 재고, 운영자금, 물류 조건도 함께 검토해 보세요.'
        : '목표 판매량 확대에 필요한 재고, 운영자금 및 물류 조건을 함께 검토할 필요가 있습니다.',
      answers: q ? [q] : [] });
  }

  // 4. Advertising profitability.
  if (ad.status === 'running' && ad.contribution !== null && ad.contribution < 0) {
    const q = answered(answers, 'marketing-1', 'revenue-focus') ? quote(answers, 'marketing-1') : null;
    out.push({ rank: 4, area: 'ads', kind: 'issue', title: '광고비 차감 후 공헌이익 점검',
      evidence: [
        `ROAS ${ad.roas === null ? '미확인' : pct(ad.roas)} / 공헌이익 기준 손익분기 ROAS ${ad.breakEvenRoas === null ? '계산 불가' : pct(ad.breakEvenRoas)}`,
        `광고비 차감 후 광고 기여 공헌이익 ${won(ad.contribution)}${ad.rateBasis === 'business-average' ? ' (사업 평균 공헌이익률 가정)' : ''}`,
      ],
      check: q
        ? '광고 매출뿐 아니라 광고비 차감 후 실제로 남는 공헌이익도 성과 관리 기준으로 확인할 필요가 있습니다.'
        : '광고 대상 상품의 실제 마진과 광고 귀속 기준을 확인한 뒤, 광고 조건을 다시 검토할 필요가 있습니다.',
      answers: q ? [q] : [] });
  }

  // 5. Inventory and selling conditions.
  if (b.inventory !== null && p.units !== null && p.units > 0) {
    const months = b.inventory / p.units;
    if (months > 6) {
      const q = quote(answers, 'finance-2');
      out.push({ rank: 5, area: 'inventory', kind: 'issue', title: '재고 소진 속도 점검',
        evidence: [`현재 재고 ${count(b.inventory)}개 / 월 판매 ${count(p.units, 0)}개 → 약 ${count(months, 1)}개월분`],
        check: '현재 판매 속도와 재발주 기준이 일치하는지 점검할 필요가 있습니다.', answers: q ? [q] : [] });
    } else if (gap.requiredUnits !== null && b.inventory < gap.requiredUnits && goal.direction === 'up') {
      out.push({ rank: 5, area: 'inventory', kind: 'issue', title: '목표 판매량 대비 재고 확보 점검',
        evidence: [`현재 재고 ${count(b.inventory)}개 / 목표 월 판매량 약 ${count(ceilCount(gap.requiredUnits))}개`],
        check: '목표 판매 속도에서 재고가 소진되는 시점과 입고 소요 기간을 확인할 필요가 있습니다.', answers: [] });
    }
  }

  // 6. Operating style cross-checks that only apply when the numbers point the same way.
  const unitMargin = p.contributionRate;
  if (unitMargin !== null && unitMargin > 0 && unitMargin < 15 && answered(answers, 'planning-2', 'market-test')) {
    out.push({ rank: 6, area: 'operation', kind: 'issue', title: '가격 변경과 상품당 수익성 점검',
      evidence: [`광고비 차감 전 공헌이익률 ${pct(unitMargin)}`],
      check: '가격 변경에 따른 판매량과 상품당 수익성을 함께 검토할 필요가 있습니다.', answers: [quote(answers, 'planning-2')!] });
  }

  // 7. Market and product conditions not yet verified.
  if (!x.market || x.market.status !== 'found' || !x.market.volume) {
    out.push({ rank: 7, area: 'market', kind: 'unverified', title: '대표 검색어의 시장 수요 확인',
      evidence: [x.market?.status === 'failed' ? '네이버 검색 수요 조회 실패' : x.market?.status === 'empty' ? `‘${x.market.term}’ 검색량 미확인` : '검색 수요 분석 미진행'],
      check: '대표 상품의 검색 수요와 경쟁 상품 조건은 추가 확인이 필요합니다.', answers: [] });
  }
  return out.sort((a, b2) => a.rank - b2.rank);
}

/** At most three, issues first; missing data only fills remaining slots. */
export function priorities(list: Finding[]): Finding[] {
  const issues = list.filter(f => f.kind === 'issue');
  const unverified = list.filter(f => f.kind === 'unverified');
  return [...issues, ...unverified].slice(0, 3);
}
