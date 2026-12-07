/**
 * LEGACY (v1) PLAYER survey. Superseded by ./survey.ts (v2, PDF pages 6–8).
 * Kept unchanged only so reports saved with this version keep their original
 * questions and summaries. New diagnoses never use it, and v1 answers are never
 * converted into v2 answers.
 *
 * PLAYER operating-style survey, kept as data so items can be edited, versioned or switched off
 * without touching the screens.
 *
 * - `source: 'original'` items are the planning/strategy questions from the player diagnosis
 *   report (PART 01). Their wording must not change.
 * - `source: 'extension'` items (PART 02–04) are a proposed extension that has not been
 *   confirmed as final wording. Set `active: false` to hide any of them.
 *
 * Each option carries its own analysis tag. Answers are never summed into one "A type" or
 * "B type", never scored and never turned into a personality label.
 */
export const SURVEY_VERSION = 'player-survey-2026-12-v1';

export type SurveyPart = 'planning' | 'product' | 'marketing' | 'finance';
export type SurveyTag =
  | 'plan-first' | 'market-test'
  | 'product-first' | 'customer-first'
  | 'revenue-focus' | 'profit-focus'
  | 'budget-upfront' | 'budget-adaptive'
  | 'scale-existing' | 'explore-new'
  | 'goal-review' | 'signal-review'
  | 'ad-levers' | 'funnel-wide';
export type SurveyOption = { label: string; tag: SurveyTag };
export type SurveyItem = {
  id: string;
  part: SurveyPart;
  source: 'original' | 'extension';
  version: 1;
  active: boolean;
  question: string;
  a: SurveyOption;
  b: SurveyOption;
};
/** 'unsure' is a separate answer and is never converted into A or B. */
export type SurveyAnswer = 'a' | 'b' | 'unsure';
export type SurveyAnswers = Record<string, SurveyAnswer>;

export const SURVEY_PARTS: Record<SurveyPart, { label: string; english: string }> = {
  planning: { label: '기획·전략', english: 'PLANNING' },
  product: { label: '상품·브랜딩', english: 'PRODUCT' },
  marketing: { label: '마케팅·판매', english: 'MARKETING' },
  finance: { label: '자금·운영', english: 'FINANCE' },
};

export const TAG_LABELS: Record<SurveyTag, string> = {
  'plan-first': '사전 계획 중심',
  'market-test': '시장 검증 중심',
  'product-first': '상품 완성도 중심',
  'customer-first': '고객 반응 중심',
  'revenue-focus': '매출 중심',
  'profit-focus': '수익성 중심',
  'budget-upfront': '사전 예산 배분',
  'budget-adaptive': '상황별 자금 조정',
  'scale-existing': '기존 채널 확대',
  'explore-new': '새로운 접점 검증',
  'goal-review': '목표 기준 점검',
  'signal-review': '최근 반응 기준 점검',
  'ad-levers': '광고 요소 우선 점검',
  'funnel-wide': '구매 과정 전체 점검',
};

const item = (id: string, part: SurveyPart, source: SurveyItem['source'], question: string, a: [string, SurveyTag], b: [string, SurveyTag]): SurveyItem =>
  ({ id, part, source, version: 1, active: true, question, a: { label: a[0], tag: a[1] }, b: { label: b[0], tag: b[1] } });

export const SURVEY_ITEMS: readonly SurveyItem[] = [
  item('planning-1', 'planning', 'original', '새 아이디어가 나오면 가장 먼저 무엇을 하나요?', ['목표와 필요한 비용을 정리해요.', 'plan-first'], ['간단한 샘플을 만들어 반응을 봐요.', 'market-test']),
  item('planning-2', 'planning', 'original', '새 상품이나 서비스의 가격은 어떻게 정하나요?', ['원가와 비슷한 상품의 가격을 비교해 정해요.', 'plan-first'], ['몇 가지 가격을 시험해 고객 반응을 보고 정해요.', 'market-test']),
  item('planning-3', 'planning', 'original', '새 프로젝트의 예산은 어떻게 나누나요?', ['시작 전에 단계별로 쓸 금액을 정해요.', 'budget-upfront'], ['첫 시도에 필요한 만큼 쓰고 결과를 보며 다음 금액을 정해요.', 'budget-adaptive']),
  item('planning-4', 'planning', 'original', '다음 달에 할 일은 어떻게 정하나요?', ['미리 세운 목표에서 거꾸로 계산해 정해요.', 'plan-first'], ['최근에 시도한 일 중 반응이 좋았던 것을 골라 정해요.', 'market-test']),
  item('planning-5', 'planning', 'original', '기획한 상품을 고객에게 처음 보여주는 시점은 언제인가요?', ['처음 계획한 구성이 갖춰졌을 때예요.', 'plan-first'], ['핵심 아이디어를 보여줄 수 있는 초안이 나왔을 때예요.', 'market-test']),

  item('product-1', 'product', 'extension', '새로운 상품을 선정할 때 무엇을 먼저 확인하나요?', ['상품 자체의 차별점과 완성도를 확인해요.', 'product-first'], ['고객이 불편해하는 점과 시장 수요를 확인해요.', 'customer-first']),
  item('product-2', 'product', 'extension', '상품의 디자인이나 패키지를 변경할 때 어떤 방식을 주로 사용하나요?', ['처음 정한 브랜드 방향과 디자인 기준에 맞춰요.', 'product-first'], ['고객 반응과 판매 데이터를 확인한 후 개선해요.', 'customer-first']),
  item('product-3', 'product', 'extension', '경쟁 상품과 비교할 때 무엇을 더 중요하게 보나요?', ['제품의 기능, 품질, 구성 등을 비교해요.', 'product-first'], ['고객이 왜 해당 상품을 선택하는지 살펴봐요.', 'customer-first']),
  item('product-4', 'product', 'extension', '상품 판매가 부진할 때 무엇을 먼저 확인하나요?', ['상품의 구성, 기능, 가격 경쟁력을 확인해요.', 'product-first'], ['고객 유입과 구매 과정에서 발생하는 문제를 확인해요.', 'customer-first']),
  item('product-5', 'product', 'extension', '새로운 상품 라인업은 어떻게 확장하나요?', ['기존 브랜드 방향과 기획에 맞춰 확장해요.', 'product-first'], ['기존 고객의 구매 패턴과 새로운 수요를 참고해 확장해요.', 'customer-first']),

  item('marketing-1', 'marketing', 'extension', '마케팅 성과를 확인할 때 가장 먼저 무엇을 보나요?', ['매출과 판매량을 확인해요.', 'revenue-focus'], ['광고비와 비용을 반영한 이익을 확인해요.', 'profit-focus']),
  item('marketing-2', 'marketing', 'extension', '새로운 광고를 시작할 때 어떤 방식을 주로 사용하나요?', ['목표와 예산을 먼저 정한 뒤 운영해요.', 'plan-first'], ['작은 규모로 여러 조건을 시험한 뒤 확장해요.', 'market-test']),
  item('marketing-3', 'marketing', 'extension', '광고 성과가 낮아졌을 때 무엇부터 확인하나요?', ['광고 소재와 키워드, 입찰가 등을 확인해요.', 'ad-levers'], ['가격과 상세페이지, 상품의 구매 전환 과정도 함께 확인해요.', 'funnel-wide']),
  item('marketing-4', 'marketing', 'extension', '기존 판매 채널을 확대할 때 어떤 방식으로 진행하나요?', ['현재 잘 운영되는 채널을 중심으로 규모를 늘려요.', 'scale-existing'], ['새로운 고객 접점을 시험하고 가능성을 검증해요.', 'explore-new']),
  item('marketing-5', 'marketing', 'extension', '마케팅 전략은 어떤 기준으로 조정하나요?', ['정해진 기간의 목표 달성 여부를 기준으로 조정해요.', 'goal-review'], ['최근 고객 반응과 실적 변화를 확인하며 조정해요.', 'signal-review']),

  item('finance-1', 'finance', 'extension', '사업 예산은 어떤 방식으로 관리하나요?', ['기간별 예산을 먼저 정하고 그 범위 안에서 운영해요.', 'budget-upfront'], ['실제 판매 실적과 현금 흐름에 따라 조정해요.', 'budget-adaptive']),
  item('finance-2', 'finance', 'extension', '상품 재발주는 어떤 기준으로 결정하나요?', ['미리 설정한 발주 일정과 재고 기준에 따라 진행해요.', 'plan-first'], ['최근 판매 속도와 고객 수요를 확인한 뒤 결정해요.', 'market-test']),
  item('finance-3', 'finance', 'extension', '매출이 증가하면 추가 자금은 어떻게 활용하나요?', ['기존에 세운 성장 계획에 따라 재투자해요.', 'plan-first'], ['현재 가장 개선 효과가 큰 영역에 우선 투자해요.', 'market-test']),
  item('finance-4', 'finance', 'extension', '운영 비용이 증가할 때 어떻게 대응하나요?', ['기존 비용 항목과 예산을 재검토해요.', 'budget-upfront'], ['현재 운영 방식에서 비용이 발생하는 원인을 찾아 개선해요.', 'budget-adaptive']),
  item('finance-5', 'finance', 'extension', '사업 성장에 필요한 인력이나 외부 파트너는 언제 확보하나요?', ['앞으로의 성장 계획을 기준으로 미리 준비해요.', 'plan-first'], ['실제 업무량과 매출 증가를 확인한 뒤 확보해요.', 'market-test']),
];

export const activeSurveyItems = (items: readonly SurveyItem[] = SURVEY_ITEMS) => items.filter(i => i.active);

export function answerTag(item: SurveyItem, answer: SurveyAnswer | undefined): SurveyTag | null {
  return answer === 'a' ? item.a.tag : answer === 'b' ? item.b.tag : null;
}

export type PartSummary = {
  part: SurveyPart;
  answered: number;
  unsure: number;
  total: number;
  /** Tag counts in the order they first appear in the part. Counts are of real answers only. */
  tags: { tag: SurveyTag; count: number }[];
  /** Plain description of the answers, never a score or a grade. */
  sentence: string;
};

export function summarizePart(part: SurveyPart, answers: SurveyAnswers, items: readonly SurveyItem[] = activeSurveyItems()): PartSummary | null {
  const partItems = items.filter(i => i.part === part);
  if (!partItems.length) return null;
  const counts = new Map<SurveyTag, number>();
  let unsure = 0, answered = 0;
  for (const i of partItems) {
    const value = answers[i.id];
    if (value === 'unsure') unsure++;
    const tag = answerTag(i, value);
    if (tag) { answered++; counts.set(tag, (counts.get(tag) ?? 0) + 1); }
  }
  if (!answered && !unsure) return null;
  const tags = [...counts].map(([tag, count]) => ({ tag, count }));
  const sorted = [...tags].sort((x, y) => y.count - x.count);
  const lead = sorted[0];
  const tied = sorted.length > 1 && sorted[1].count === lead?.count;
  const sentence = !lead
    ? `${partItems.length}문항 모두 ‘판단하기 어려움’으로 응답했습니다.`
    : tied
      ? `${answered}문항의 응답이 한 방식으로 모이지 않았습니다: ${sorted.filter(t => t.count === lead.count).map(t => `‘${TAG_LABELS[t.tag]}’`).join(', ')} 각 ${lead.count}문항.`
      : `${answered}문항 중 ${lead.count}문항에서 ‘${TAG_LABELS[lead.tag]}’ 방식으로 응답했습니다.`;
  return { part, answered, unsure, total: partItems.length, tags, sentence: unsure && lead ? `${sentence} 판단하기 어려움 ${unsure}문항.` : sentence };
}

export function surveyComplete(answers: SurveyAnswers, items: readonly SurveyItem[] = activeSurveyItems()) {
  return items.every(i => answers[i.id] !== undefined);
}

/** Keep only answers to known active items, so stored data stays within the survey definition. */
export function cleanAnswers(raw: unknown, items: readonly SurveyItem[] = activeSurveyItems()): SurveyAnswers {
  const out: SurveyAnswers = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const i of items) {
    const value = (raw as Record<string, unknown>)[i.id];
    if (value === 'a' || value === 'b' || value === 'unsure') out[i.id] = value;
  }
  return out;
}
