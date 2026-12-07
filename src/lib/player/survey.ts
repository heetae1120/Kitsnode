/**
 * PLAYER business operating-style survey, version 2.
 *
 * Source: 「기업 운영 진단지 작성.pdf」 pages 6–7 (20 questions, 4 areas × 5) and page 8
 * (5-point answers, "해당 경험이 없어요", per-area percentages). Question and option wording
 * is copied from the PDF and must not be edited here without a new SURVEY_VERSION.
 *
 * Kept as data so items can be edited, versioned or switched off without touching screens.
 * The percentages describe how answers lean. They are not a skill score, a budget share,
 * a grade or a success probability.
 */
export const SURVEY_VERSION = 'player-survey-2026-12-v2';
/** Survey answers describe the recent 3 months, separately from the business data period. */
export const SURVEY_PERIODS = {
  'recent-3m': '최근 3개월',
  'since-start': '운영 시작 후 지금까지 (3개월 미만)',
} as const;
export type SurveyPeriod = keyof typeof SURVEY_PERIODS;

export type SurveyPart = 'planning' | 'marketing' | 'organization' | 'branding';
export type Pole = 'a' | 'b';

export const SURVEY_PARTS: Record<SurveyPart, { label: string; english: string; heading: string; a: string; b: string }> = {
  planning: { label: '기획·전략', english: 'PLANNING', heading: '계획을 먼저 세우는 편인가요, 작게 시도하며 방향을 잡는 편인가요?', a: '계획 중심', b: '실험 중심' },
  marketing: { label: '마케팅', english: 'MARKETING', heading: '처음 구매할 고객과 다시 구매할 고객 중 어디에 더 집중하나요?', a: '신규 고객 중심', b: '기존 고객 중심' },
  organization: { label: '조직 운영', english: 'ORGANIZATION', heading: '일하는 방법을 미리 정해두나요, 맡은 사람이 상황에 맞게 정하나요?', a: '기준 중심', b: '자율 중심' },
  branding: { label: '브랜딩', english: 'BRANDING', heading: '브랜드를 늘 비슷하게 표현하나요, 고객과 채널에 맞춰 다르게 표현하나요?', a: '일관된 표현 중심', b: '맞춤 표현 중심' },
};
export const PART_ORDER = Object.keys(SURVEY_PARTS) as SurveyPart[];

export type SurveyItem = {
  id: string;
  part: SurveyPart;
  version: 2;
  active: boolean;
  question: string;
  /** Option text for the A side (left pole of the part). */
  a: string;
  /** Option text for the B side (right pole of the part). */
  b: string;
};

/** Five lean answers plus "no experience". Nothing is pre-selected. */
export type SurveyAnswer = 'a2' | 'a1' | 'mid' | 'b1' | 'b2' | 'na';
export type SurveyAnswers = Record<string, SurveyAnswer>;
/** A-side points per answer (PDF p.8). `null` = excluded from the calculation. */
export const SCALE: readonly { value: SurveyAnswer; label: string; short: string; score: number | null }[] = [
  { value: 'a2', label: 'A에 매우 가까워요', short: 'A 매우', score: 4 },
  { value: 'a1', label: 'A에 조금 가까워요', short: 'A 조금', score: 3 },
  { value: 'mid', label: '양쪽이 비슷해요', short: '비슷', score: 2 },
  { value: 'b1', label: 'B에 조금 가까워요', short: 'B 조금', score: 1 },
  { value: 'b2', label: 'B에 매우 가까워요', short: 'B 매우', score: 0 },
  { value: 'na', label: '해당 경험이 없어요', short: '경험 없음', score: null },
];
const SCORE = new Map(SCALE.map(s => [s.value, s.score]));
export const answerScore = (a: SurveyAnswer | undefined): number | null => (a === undefined ? null : SCORE.get(a) ?? null);
export const scaleLabel = (a: SurveyAnswer) => SCALE.find(s => s.value === a)!.label;

/** Below this many scored answers in an area, no percentage is shown. */
export const MIN_VALID_ANSWERS = 3;
/**
 * Internal rule: when the A share is within ±5 points of 50 (45–55%), the area is read as
 * "balanced". With five answers results move in 5-point steps, so this covers 45, 50, 55.
 */
export const BALANCE_BAND = 5;

const item = (id: string, part: SurveyPart, question: string, a: string, b: string): SurveyItem =>
  ({ id, part, version: 2, active: true, question, a, b });

export const SURVEY_ITEMS: readonly SurveyItem[] = [
  item('planning-1', 'planning', '새 아이디어가 나오면 가장 먼저 무엇을 하나요?', '목표와 필요한 비용을 정리해요.', '간단한 샘플을 만들어 반응을 봐요.'),
  item('planning-2', 'planning', '새 상품이나 서비스의 가격은 어떻게 정하나요?', '원가와 비슷한 상품의 가격을 비교해 정해요.', '몇 가지 가격을 시험해 고객 반응을 보고 정해요.'),
  item('planning-3', 'planning', '새 프로젝트의 예산은 어떻게 나누나요?', '시작 전에 단계별로 쓸 금액을 정해요.', '첫 시도에 필요한 만큼 쓰고 결과를 보며 다음 금액을 정해요.'),
  item('planning-4', 'planning', '다음 달에 할 일은 어떻게 정하나요?', '미리 세운 목표에서 거꾸로 계산해 정해요.', '최근에 시도한 일 중 반응이 좋았던 것을 골라 정해요.'),
  item('planning-5', 'planning', '기획한 상품을 고객에게 처음 보여주는 시점은 언제인가요?', '처음 계획한 구성이 갖춰졌을 때예요.', '핵심 아이디어를 보여줄 수 있는 초안이 나왔을 때예요.'),

  item('marketing-1', 'marketing', '이번 달 마케팅에서 더 공들인 일은 무엇인가요?', '처음 구매할 고객을 찾는 일이에요.', '구매한 고객이 다시 찾아오게 하는 일이에요.'),
  item('marketing-2', 'marketing', '쿠폰이나 혜택을 만들 때 누구를 먼저 생각하나요?', '첫 구매를 고민하는 고객이에요.', '다시 구매하려는 고객이에요.'),
  item('marketing-3', 'marketing', '홍보 콘텐츠를 만들 때 어떤 사람을 떠올리나요?', '우리 상품을 처음 보는 사람이에요.', '이미 써봤고 다음 상품이 궁금한 사람이에요.'),
  item('marketing-4', 'marketing', '마케팅 예산을 쓸 때 어느 쪽에 더 많이 배정하나요?', '새로운 고객에게 알리는 데 써요.', '기존 고객에게 재구매를 제안하는 데 써요.'),
  item('marketing-5', 'marketing', '마케팅 결과를 볼 때 어느 숫자를 먼저 확인하나요?', '처음 구매한 고객 수예요.', '다시 구매한 고객 수예요.'),

  item('organization-1', 'organization', '반복되는 업무는 보통 어떻게 처리하나요?', '정해둔 순서나 체크리스트를 따라요.', '그날 상황에 맞게 순서와 방법을 정해요.'),
  item('organization-2', 'organization', '고객이 예외적인 요청을 하면 어떻게 대응하나요?', '미리 정한 대응 기준에 따라 결정해요.', '고객 사정을 듣고 담당자가 결정해요.'),
  item('organization-3', 'organization', '다른 사람에게 일을 맡길 때 무엇을 알려주나요?', '원하는 결과와 진행 방법을 함께 알려줘요.', '원하는 결과를 알려주고 방법은 맡겨요.'),
  item('organization-4', 'organization', '여러 일이 한꺼번에 들어오면 무엇부터 하나요?', '미리 정해둔 우선순위에 따라 시작해요.', '담당자가 현재 상황을 보고 순서를 정해요.'),
  item('organization-5', 'organization', '업무에 쓸 도구나 양식은 어떻게 고르나요?', '회사에서 정한 공통 도구와 양식을 써요.', '맡은 사람이 일에 맞는 도구와 양식을 골라요.'),

  item('branding-1', 'branding', '인스타그램과 상세페이지에서 말투를 어떻게 쓰나요?', '어디서든 우리 브랜드 특유의 말투를 써요.', '채널을 이용하는 사람에게 맞춰 말투를 바꿔요.'),
  item('branding-2', 'branding', '서로 다른 고객에게 같은 상품을 소개할 때 어떻게 하나요?', '브랜드의 대표 메시지를 공통으로 써요.', '고객이 관심을 가질 만한 내용을 각각 앞세워요.'),
  item('branding-3', 'branding', '행사나 기획전 이미지는 어떻게 만드나요?', '브랜드의 기존 색상과 사진 분위기를 유지해요.', '행사 주제에 맞춰 색상과 사진 분위기를 바꿔요.'),
  item('branding-4', 'branding', '상품 사진을 여러 판매처에 올릴 때 어떻게 하나요?', '같은 대표 사진을 사용해요.', '판매처별 고객 취향에 맞춰 대표 사진을 골라요.'),
  item('branding-5', 'branding', '신상품의 이름은 어떻게 짓나요?', '기존 제품과 한 시리즈처럼 느껴지게 지어요.', '신상품을 살 고객에게 가장 와닿는 표현으로 지어요.'),
];

export const activeSurveyItems = (items: readonly SurveyItem[] = SURVEY_ITEMS) => items.filter(i => i.active);

export type PartStyle = {
  part: SurveyPart;
  total: number;
  /** Items with any answer, "no experience" included. */
  answered: number;
  /** Items answered "no experience" (excluded from the calculation). */
  na: number;
  /** Scored answers (a2…b2). */
  valid: number;
  /** Sum of A points over the scored answers. */
  sum: number;
  /** false when valid < MIN_VALID_ANSWERS: no percentage is shown. */
  ready: boolean;
  /** Rounded A share (%), null when not ready. a + b is always 100. */
  a: number | null;
  b: number | null;
  lean: Pole | 'balanced' | null;
  /** Per-item scores in survey order (null = no experience / unanswered). */
  scores: { id: string; answer: SurveyAnswer | null; score: number | null }[];
};

/**
 * Per-area percentage (PDF p.8):
 *   A share = sum of A points ÷ (scored answers × 4) × 100, B share = 100 − A share.
 * "No experience" is excluded from both the sum and the denominator; it is not the same as 0 points.
 */
export function partStyle(part: SurveyPart, answers: SurveyAnswers, items: readonly SurveyItem[] = activeSurveyItems()): PartStyle {
  const partItems = items.filter(i => i.part === part);
  let sum = 0, valid = 0, na = 0, answered = 0;
  const scores = partItems.map(i => {
    const answer = answers[i.id] ?? null;
    const score = answerScore(answer ?? undefined);
    if (answer) answered++;
    if (answer === 'na') na++;
    if (score !== null) { valid++; sum += score; }
    return { id: i.id, answer, score };
  });
  const ready = valid >= MIN_VALID_ANSWERS;
  const a = ready ? Math.round(sum / (valid * 4) * 100) : null;
  const b = a === null ? null : 100 - a;
  const lean = a === null ? null : Math.abs(a - 50) <= BALANCE_BAND ? 'balanced' : a > 50 ? 'a' : 'b';
  return { part, total: partItems.length, answered, na, valid, sum, ready, a, b, lean, scores };
}

export type OperatingStyle = Record<SurveyPart, PartStyle>;
export function operatingStyle(answers: SurveyAnswers, items: readonly SurveyItem[] = activeSurveyItems()): OperatingStyle {
  return Object.fromEntries(PART_ORDER.map(p => [p, partStyle(p, answers, items)])) as OperatingStyle;
}

/** One-line reading of each lean. Describes a way of working, never a strength or a weakness. */
export const STYLE_LINES: Record<SurveyPart, Record<Pole | 'balanced', string>> = {
  planning: {
    a: '목표와 필요한 비용을 먼저 정하고, 계획에 맞춰 실행하는 편입니다.',
    b: '작게 시작하고 시장 반응을 보며 다음 단계를 정하는 편입니다.',
    balanced: '계획을 세우는 일과 작게 시험해 보는 일을 비슷하게 활용합니다.',
  },
  marketing: {
    a: '첫 구매 고객을 확보하는 활동에 더 집중하는 편입니다.',
    b: '구매한 고객이 다시 찾아오게 하는 활동에 더 집중하는 편입니다.',
    balanced: '처음 구매할 고객과 다시 구매할 고객을 비슷하게 살피고 있습니다.',
  },
  organization: {
    a: '업무에 필요한 공통 기준을 미리 정하고 운영하는 편입니다.',
    b: '맡은 사람이 상황에 맞게 방법과 순서를 정하는 편입니다.',
    balanced: '공통 기준과 담당자의 판단을 비슷하게 활용합니다.',
  },
  branding: {
    a: '어디서든 고객이 브랜드를 알아볼 수 있게 같은 표현을 유지하는 편입니다.',
    b: '고객과 판매 채널에 맞춰 브랜드의 표현을 조정하는 편입니다.',
    balanced: '공통 표현과 채널별 맞춤 표현을 비슷하게 활용합니다.',
  },
};
export const NEED_MORE_ANSWERS = '운영 스타일을 분석하기 위한 응답이 더 필요합니다.';
export const styleLine = (s: PartStyle) => (s.lean === null ? NEED_MORE_ANSWERS : STYLE_LINES[s.part][s.lean]);
/** e.g. "마케팅: 신규 고객 중심 65% · 기존 고객 중심 35%" */
export function styleSummary(s: PartStyle) {
  const p = SURVEY_PARTS[s.part];
  return s.a === null ? `${p.label}: 응답 부족` : `${p.label}: ${p.a} ${s.a}% · ${p.b} ${s.b}%`;
}
/** The lean side's name and share, e.g. "신규 고객 중심 80%". */
export function leanText(s: PartStyle) {
  const p = SURVEY_PARTS[s.part];
  if (s.a === null || s.b === null) return null;
  return s.a >= s.b ? `${p.a} ${s.a}%` : `${p.b} ${s.b}%`;
}

export function surveyComplete(answers: SurveyAnswers, items: readonly SurveyItem[] = activeSurveyItems()) {
  return items.every(i => answers[i.id] !== undefined);
}

const VALUES = new Set<string>(SCALE.map(s => s.value));
/** Keep only v2 answers to known active items. v1 answers ('a' | 'b' | 'unsure') are dropped, never converted. */
export function cleanAnswers(raw: unknown, items: readonly SurveyItem[] = activeSurveyItems()): SurveyAnswers {
  const out: SurveyAnswers = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const i of items) {
    const value = (raw as Record<string, unknown>)[i.id];
    if (typeof value === 'string' && VALUES.has(value)) out[i.id] = value as SurveyAnswer;
  }
  return out;
}
