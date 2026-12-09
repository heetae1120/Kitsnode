/**
 * PLAYER step 1 · 사업 이해 (BUSINESS DISCOVERY), version 1.
 *
 * Source: 「기업 운영 진단지 작성2.pdf」 pp.31–35 '킷츠노드 기업 컨설팅 사전 설문' (Q1–Q23),
 * plus two follow-up questions requested with it: Q3-1 (customers to win next) and
 * Q4-1 (channels to grow next). 25 base questions; 기타 details and the Q19 tagline are
 * conditional inputs and are not counted as questions.
 *
 * This survey describes the business; it is not a personality test. Nothing here is scored,
 * no answer is "good" or "bad", and a gap between the current and the wished direction is
 * recorded as a direction, never as a problem.
 */
export const DISCOVERY_VERSION = 'player-discovery-2026-12-v1';

export type DiscoveryPart = 'business' | 'strategy' | 'marketing' | 'branding' | 'challenge';

export const DISCOVERY_PARTS: readonly { key: DiscoveryPart; label: string; english: string; title: [string, string]; lead?: string; guide: string }[] = [
  { key: 'business', label: '현재 사업', english: 'CURRENT BUSINESS', title: ['현재 어떤 사업을', '운영하고 계신가요?'], lead: '지금 집중하고 있는 상품과 고객, 판매 경로를 확인합니다.', guide: '상품 · 고객 · 판매 경로' },
  { key: 'strategy', label: '기획·전략', english: 'PLANNING & STRATEGY', title: ['지금까지 어디에 집중했고,', '앞으로 어디에 투자하고 싶으신가요?'], guide: '사업 방향 · 투자 우선순위' },
  { key: 'marketing', label: '마케팅', english: 'MARKETING', title: ['고객은 어디에서', '당신의 브랜드를 발견하나요?'], guide: '고객 유입 · 성과 판단' },
  { key: 'branding', label: '브랜딩', english: 'BRANDING', title: ['고객은 어떤 이유로', '당신의 브랜드를 선택할까요?'], guide: '브랜드 철학 · 고객 · 차별점' },
  { key: 'challenge', label: '해결 과제', english: 'CHALLENGES', title: ['지금 가장 바꾸고 싶은 것은', '무엇인가요?'], lead: '현재 사업에서 가장 중요하게 생각하는 문제를 알려주세요. 앞으로의 진단과 상담에서 확인할 방향을 정리합니다.', guide: '현재 고민 · 원하는 변화' },
];

/** `short` is the wording used in the summary; `label` is what the visitor chooses. */
export type DiscoveryOption = { key: string; label: string; short?: string; hint?: string; exclusive?: boolean };
/** A text input that opens under a choice (기타 내용, Q19 tagline). Not a question of its own. */
type Detail = { when: string; label: string; placeholder: string; maxLength: number };

type Base = { id: string; part: DiscoveryPart; number: string; question: string; help?: string };
export type DiscoveryQuestion =
  | Base & { kind: 'text'; placeholder: string; maxLength: number; multiline?: boolean; optional?: string; required?: boolean }
  | Base & { kind: 'single'; options: readonly DiscoveryOption[]; detail?: Detail; trend?: boolean }
  | Base & { kind: 'multi'; options: readonly DiscoveryOption[]; max?: number; detail?: Detail }
  | Base & { kind: 'scale' }
  /** Options depend on another answer (Q14 on Q13). Hidden until that answer exists. */
  | Base & { kind: 'dependent'; on: string; optionSets: Record<string, readonly DiscoveryOption[]>; detail?: Detail };

/** One answer. `text` holds the typed answer, or the detail text of a choice. */
export type DiscoveryAnswer = { choice?: string; choices?: string[]; text?: string; skipped?: boolean };
export type DiscoveryAnswers = Record<string, DiscoveryAnswer>;

const o = (key: string, label: string, extra: Partial<DiscoveryOption> = {}): DiscoveryOption => ({ key, label, ...extra });
const other = (label = '기타') => o('other', label);
const otherDetail = (placeholder = '직접 입력해 주세요.'): Detail => ({ when: 'other', label: '기타 내용', placeholder, maxLength: 60 });

/** Five-point answer for agreement questions, plus "no experience" (never scored). */
export const SCALE5: readonly DiscoveryOption[] = [
  o('1', '전혀 그렇지 않아요'), o('2', '그렇지 않은 편이에요'), o('3', '보통이에요'), o('4', '그런 편이에요'), o('5', '매우 그래요'),
];
export const SCALE_NA = o('na', '해당 경험 없음');

const CHANNELS = [
  o('own-mall', '자사몰·앱'),
  o('platform', '온라인 판매 플랫폼', { hint: '스마트스토어, 쿠팡 등' }),
  o('group-buy', '공동구매'),
  o('offline', '오프라인 매장'),
  o('direct', '직접 영업·계약'),
  o('distributor', '유통사·대리점'),
];

export const DISCOVERY_QUESTIONS: readonly DiscoveryQuestion[] = [
  // PART 01 — 우리 사업의 현재
  { id: 'product', part: 'business', number: 'Q1', kind: 'text', required: true, maxLength: 60,
    question: '현재 가장 집중하고 있는 상품이나 서비스는 무엇인가요?',
    help: '여러 상품이 있다면 이번 진단에서 가장 집중하고 싶은 상품이나 서비스 하나를 적어 주세요.',
    placeholder: '예: 생활가전, 화장품, 기업용 소프트웨어' },
  { id: 'salesPeriod', part: 'business', number: 'Q2', kind: 'single',
    question: '해당 상품이나 서비스를 유료로 판매한 지 얼마나 되었나요?',
    options: [o('preparing', '판매 준비 중'), o('lt3m', '3개월 미만'), o('3to6m', '3개월 이상~6개월 미만'), o('6to12m', '6개월 이상~1년 미만'), o('gte1y', '1년 이상')] },
  { id: 'customerNow', part: 'business', number: 'Q3', kind: 'single',
    question: '현재 매출의 가장 큰 비중을 차지하는 고객은 누구인가요?',
    help: 'B2C는 개인 소비자에게 판매하는 것, B2B는 기업·기관과 거래하는 것을 말해요.',
    options: [o('b2c', '개인 고객 중심 (B2C)', { short: 'B2C 중심' }), o('b2b', '기업·기관 중심 (B2B)', { short: 'B2B 중심' }), o('mixed', '개인과 기업 고객의 비중이 비슷함', { short: 'B2C·B2B 비슷' }), o('unclear', '아직 구분하기 어려움'), o('no-sales', '매출이 발생하지 않음')] },
  { id: 'customerWant', part: 'business', number: 'Q3-1', kind: 'single',
    question: '앞으로 어떤 고객을 더 확보하고 싶으신가요?',
    options: [o('b2c', '개인 고객을 더 늘리고 싶어요.', { short: 'B2C 확대' }), o('b2b', '기업·기관 거래를 확대하고 싶어요.', { short: 'B2B 확대' }), o('both', '개인과 기업 고객 모두 확대하고 싶어요.', { short: 'B2C·B2B 모두 확대' }), o('keep', '현재 고객층에 집중하고 싶어요.', { short: '현재 고객층 집중' }), o('undecided', '아직 방향을 고민하고 있어요.', { short: '방향 고민 중' })] },
  { id: 'channelNow', part: 'business', number: 'Q4', kind: 'single',
    question: '최근 3개월간 매출이 가장 많이 발생한 판매 경로는 어디인가요?',
    options: [...CHANNELS, other(), o('no-sales', '매출 없음'), o('unknown', '미확인')], detail: otherDetail('예: 방송 판매') },
  { id: 'channelWant', part: 'business', number: 'Q4-1', kind: 'multi', max: 2,
    question: '앞으로 어떤 판매 경로에서 매출을 더 늘리고 싶으신가요?',
    options: [...CHANNELS, o('keep', '현재 판매 경로 유지', { exclusive: true }), o('undecided', '아직 방향을 고민하고 있어요.', { short: '방향 고민 중', exclusive: true }), other()], detail: otherDetail('예: 해외 판매') },
  { id: 'salesTrend', part: 'business', number: 'Q5', kind: 'single', trend: true,
    question: '직전 3개월과 비교했을 때 최근 3개월의 매출은 어떻게 달라졌나요?',
    options: [o('up', '증가했어요.', { short: '증가' }), o('flat', '비슷해요.', { short: '유지' }), o('down', '감소했어요.', { short: '감소' }), o('too-short', '판매 기간이 짧아 비교하기 어려워요.', { short: '비교하기 어려움' }), o('unknown', '아직 확인하지 못했어요.', { short: '미확인' })] },

  // PART 02 — 기획·전략
  { id: 'timeFocus', part: 'strategy', number: 'Q6', kind: 'single',
    question: '최근 3개월 동안 가장 많은 시간을 쓴 일은 무엇인가요?',
    options: [o('improve', '기존 상품·서비스 개선'), o('new-customers', '기존 상품의 새로운 고객 및 판매처 확보'), o('new-product', '신규 상품·서비스 개발'), o('operations', '현재 주문·계약 및 사업 운영'), other(), o('none', '아직 해당 경험 없음')], detail: otherDetail() },
  { id: 'decisionBasis', part: 'strategy', number: 'Q7', kind: 'single',
    question: '새로운 사업이나 프로젝트를 결정할 때 가장 중요하게 보는 것은 무엇인가요?',
    options: [o('demand', '고객의 요청과 시장 수요'), o('profit', '매출 및 이익'), o('market', '시장과 경쟁사의 변화'), o('owner', '대표의 경험과 판단'), o('partners', '거래처 및 협업 파트너의 제안'), other(), o('none', '해당 경험 없음')], detail: otherDetail() },
  { id: 'smallTest', part: 'strategy', number: 'Q8', kind: 'scale',
    question: '새로운 아이디어가 생기면 본격적으로 투자하기 전에 작은 규모로 시장 반응을 확인하는 편인가요?' },
  { id: 'reviewBeforeSpend', part: 'strategy', number: 'Q9', kind: 'scale',
    question: '진행 중인 사업에 비용을 추가로 투입하기 전에 기존 목표와 실제 성과를 비교하는 편인가요?' },
  { id: 'budgetUse', part: 'strategy', number: 'Q10', kind: 'single',
    question: '앞으로 3개월 동안 추가로 사용할 수 있는 예산이 있다면 어디에 먼저 쓰고 싶으신가요?',
    options: [o('improve', '기존 상품·서비스 개선'), o('validate', '새로운 상품 및 사업 아이디어 검증'), o('acquire', '고객 확보 및 판매 채널 확대'), o('efficiency', '사업 운영 효율 및 비용 절감'), o('cash', '운영자금 확보'), other(), o('undecided', '아직 정하지 못했어요.', { short: '아직 정하지 못함' })], detail: otherDetail() },

  // PART 03 — 마케팅
  { id: 'firstTouch', part: 'marketing', number: 'Q11', kind: 'single',
    question: '실제로 구매한 고객은 주로 어디에서 우리 브랜드를 처음 알게 되었나요?',
    help: '매출이 난 판매 경로(Q4)와 다를 수 있어요. 고객이 브랜드를 처음 발견한 곳을 골라 주세요.',
    options: [o('search', '네이버·구글 등 검색'), o('sns', 'SNS 콘텐츠'), o('paid', '유료 광고'), o('referral', '지인 또는 기존 고객의 소개'), o('platform', '온라인 판매 플랫폼 내 노출'), o('offline', '오프라인 접점'), o('sales', '직접 영업'), other(), o('unknown', '아직 확인하지 못했어요.', { short: '미확인' })], detail: otherDetail() },
  { id: 'marketingGoal', part: 'marketing', number: 'Q12', kind: 'single',
    question: '마케팅을 통해 가장 얻고 싶은 결과는 무엇인가요?',
    options: [o('awareness', '더 많은 사람에게 브랜드를 알리고 싶어요.', { short: '브랜드 인지도 확대' }), o('leads', '문의와 상담을 늘리고 싶어요.', { short: '문의·상담 확대' }), o('first-purchase', '처음 구매하는 고객을 늘리고 싶어요.', { short: '첫 구매 고객 확대' }), o('repeat', '기존 고객의 재구매나 재계약을 늘리고 싶어요.', { short: '재구매·재계약 확대' }), other(), o('none', '아직 마케팅을 진행한 경험이 없어요.', { short: '마케팅 경험 없음' })], detail: otherDetail() },
  { id: 'repeat', part: 'marketing', number: 'Q13', kind: 'single',
    question: '일정 기간이 지나면 고객이 다시 구매하거나 계약을 갱신할 수 있는 상품이나 서비스가 있나요?',
    options: [o('yes', '있어요.', { short: '있음' }), o('no', '없어요.', { short: '없음' }), o('unknown', '아직 구매 주기를 파악하지 못했어요.', { short: '구매 주기 미파악' })] },
  { id: 'afterPurchase', part: 'marketing', number: 'Q14', kind: 'dependent', on: 'repeat',
    question: '구매가 끝난 뒤 기존 고객을 대상으로 주로 어떤 활동을 하고 있나요?',
    optionSets: {
      yes: [o('renewal-notice', '재구매·갱신 시점 안내'), o('recommend', '관련 상품 추천'), o('how-to', '사용법 및 활용 방법 안내'), o('feedback', '리뷰 및 고객 불편 확인'), o('none', '별도 활동 없음'), other()],
      no: [o('aftercare', '사용법 및 사후관리 안내'), o('feedback', '리뷰 및 고객 불편 확인'), o('referral', '다른 고객에게 소개 요청'), o('cross-sell', '관련 상품·서비스 제안'), o('none', '별도 활동 없음'), other()],
      unknown: [o('history', '기존 고객의 구매 기록 확인'), o('usage', '고객의 상품 이용 상황 확인'), o('feedback', '리뷰 및 고객 불편 확인'), o('none', '별도 활동 없음'), other()],
    }, detail: otherDetail() },
  { id: 'marketingMetric', part: 'marketing', number: 'Q15', kind: 'single',
    question: '마케팅 활동을 계속할지 결정할 때 가장 먼저 확인하는 것은 무엇인가요?',
    options: [o('views', '조회수 및 방문자 수'), o('leads', '문의 및 상담 건수'), o('orders', '주문 및 계약 건수'), o('sales', '매출액'), o('profit', '비용을 제외하고 남는 이익'), o('reviews', '고객의 반응 및 리뷰'), o('none', '별도로 확인하지 않음'), o('no-marketing', '마케팅 경험 없음')] },

  // PART 04 — 브랜딩
  { id: 'principle', part: 'branding', number: 'Q16', kind: 'text', maxLength: 100, optional: '아직 정리하고 있어요.',
    question: '상품이나 서비스를 운영하면서 우리 브랜드가 꼭 지키고 싶은 원칙은 무엇인가요?',
    placeholder: '예: 고객이 오래 사용할 수 있는 제품을 만든다.' },
  { id: 'targetCustomer', part: 'branding', number: 'Q17', kind: 'text', maxLength: 100, optional: '아직 구체화하고 있어요.',
    question: '우리 브랜드가 가장 집중하고 싶은 고객은 누구인가요?',
    help: '앞에서 고른 개인·기업 구분보다 구체적으로, 고객의 특성과 상황을 적어 주세요.',
    placeholder: '예: 실용적인 생활용품을 찾는 30~40대 직장인' },
  { id: 'choiceEvidence', part: 'branding', number: 'Q18', kind: 'multi',
    question: '고객이 다른 브랜드 대신 우리를 선택하는 이유를 어디에서 확인했나요?',
    options: [o('told', '고객이 직접 이야기해 줬어요.', { short: '고객의 직접 의견' }), o('reviews', '리뷰와 후기에서 확인했어요.', { short: '리뷰·후기' }), o('records', '구매 및 계약 기록에서 확인했어요.', { short: '구매·계약 기록' }), o('owner', '대표의 경험을 바탕으로 판단하고 있어요.', { short: '대표의 경험' }), o('unknown', '아직 확인하지 못했어요.', { short: '아직 확인하지 못함', exclusive: true }), other()], detail: otherDetail() },
  { id: 'tagline', part: 'branding', number: 'Q19', kind: 'single',
    question: '처음 보는 고객에게 우리 브랜드를 소개할 때 사용하는 대표 문구가 있나요?',
    options: [o('yes', '대표 문구가 있어요.', { short: '있음' }), o('varies', '상황에 따라 다르게 소개해요.', { short: '상황에 따라 다름' }), o('none', '아직 정해진 문구가 없어요.', { short: '없음' })],
    detail: { when: 'yes', label: '대표 문구', placeholder: '예: 매일 쓰는 물건을 오래 쓰게 만듭니다.', maxLength: 80 } },
  { id: 'consistency', part: 'branding', number: 'Q20', kind: 'scale',
    question: '판매 채널이 달라져도 브랜드의 색상이나 디자인 분위기를 일관되게 유지하고 있나요?' },

  // PART 05 — 해결하고 싶은 과제
  { id: 'problems', part: 'challenge', number: 'Q21', kind: 'multi', max: 2,
    question: '현재 사업에서 가장 먼저 해결하고 싶은 문제는 무엇인가요?',
    options: [o('new-customers', '신규 고객을 확보하고 싶어요.', { short: '신규 고객 확보' }), o('revenue', '전체 매출을 높이고 싶어요.', { short: '전체 매출 향상' }), o('margin', '매출은 있지만 남는 이익이 부족해요.', { short: '이익 부족' }), o('conversion', '방문은 많지만 구매로 이어지지 않아요.', { short: '구매 전환' }), o('repeat', '기존 고객의 재구매를 늘리고 싶어요.', { short: '재구매 확대' }), o('expand', '새로운 고객층이나 판매 채널을 확대하고 싶어요.', { short: '고객층·판매 채널 확대' }), o('new-business', '새로운 상품이나 사업을 기획하고 싶어요.', { short: '신규 상품·사업 기획' }), o('brand', '브랜드의 방향과 차별점을 정리하고 싶어요.', { short: '브랜드 방향·차별점' }), o('ads', '광고비를 더 효율적으로 운영하고 싶어요.', { short: '광고비 효율' }), o('workload', '사업 운영 부담을 줄이고 싶어요.', { short: '운영 부담 완화' }), other()], detail: otherDetail() },
  { id: 'tried', part: 'challenge', number: 'Q22', kind: 'text', multiline: true, maxLength: 200, optional: '아직 시도하지 않았어요.',
    question: '이 문제를 해결하기 위해 이미 시도했던 일이 있다면 알려주세요.',
    placeholder: '예: 자사몰을 개설하고 광고를 진행했지만 구매가 기대만큼 발생하지 않았어요.' },
  { id: 'decision', part: 'challenge', number: 'Q23', kind: 'text', multiline: true, maxLength: 200, optional: '아직 정하지 못했어요.',
    question: '이번 진단과 상담을 마쳤을 때 어떤 결정을 내릴 수 있으면 좋겠나요?',
    placeholder: '예: 기존 공동구매를 유지할지, 자사몰에 더 많은 예산을 투입할지 결정하고 싶어요.' },
];

export const DISCOVERY_QUESTION_COUNT = DISCOVERY_QUESTIONS.length;
export const partQuestions = (part: DiscoveryPart) => DISCOVERY_QUESTIONS.filter(q => q.part === part);
const byId = new Map(DISCOVERY_QUESTIONS.map(q => [q.id, q]));
export const discoveryQuestion = (id: string) => byId.get(id);

/** Options shown for a question with the current answers (Q14 follows Q13; [] while hidden). */
export function optionsFor(q: DiscoveryQuestion, answers: DiscoveryAnswers): readonly DiscoveryOption[] {
  if (q.kind === 'single' || q.kind === 'multi') return q.options;
  if (q.kind === 'scale') return [...SCALE5, SCALE_NA];
  if (q.kind === 'dependent') { const on = answers[q.on]?.choice; return on ? q.optionSets[on] ?? [] : []; }
  return [];
}
export const isVisible = (q: DiscoveryQuestion, answers: DiscoveryAnswers) => q.kind !== 'dependent' || optionsFor(q, answers).length > 0;
const detailOf = (q: DiscoveryQuestion) => (q.kind === 'single' || q.kind === 'multi' || q.kind === 'dependent' ? q.detail : undefined);
/** True when the detail input under a choice is open. */
export function detailOpen(q: DiscoveryQuestion, a: DiscoveryAnswer | undefined) {
  const d = detailOf(q);
  if (!d || !a) return false;
  return q.kind === 'multi' ? !!a.choices?.includes(d.when) : a.choice === d.when;
}
export const detailFor = detailOf;

/**
 * Multi-select rule: exclusive options ("현재 판매 경로 유지", "아직 확인하지 못했어요" …) never
 * combine with others, and at most `max` options are kept.
 */
export function toggleChoice(q: Extract<DiscoveryQuestion, { kind: 'multi' }>, current: readonly string[], key: string): string[] {
  const option = q.options.find(x => x.key === key);
  if (!option) return [...current];
  if (current.includes(key)) return current.filter(k => k !== key);
  if (option.exclusive) return [key];
  const kept = current.filter(k => !q.options.find(x => x.key === k)?.exclusive);
  if (q.max && kept.length >= q.max) return kept;
  return [...kept, key];
}

/** Answer after changing Q13: a Q14 choice that is not offered any more is cleared. */
export function withAnswer(answers: DiscoveryAnswers, id: string, answer: DiscoveryAnswer): DiscoveryAnswers {
  const next = { ...answers, [id]: answer };
  for (const q of DISCOVERY_QUESTIONS) {
    if (q.kind !== 'dependent' || q.on !== id) continue;
    const current = next[q.id]?.choice;
    if (current && !optionsFor(q, next).some(x => x.key === current)) delete next[q.id];
  }
  return next;
}

/** Questions of a part that still need an answer. Detail inputs are never required. */
export function missingAnswers(part: DiscoveryPart, answers: DiscoveryAnswers): string[] {
  return partQuestions(part).filter(q => isVisible(q, answers) && !answered(q, answers[q.id], answers)).map(q => q.id);
}
function answered(q: DiscoveryQuestion, a: DiscoveryAnswer | undefined, answers: DiscoveryAnswers) {
  if (!a) return false;
  if (q.kind === 'text') return !!a.text?.trim() || (!!q.optional && !!a.skipped);
  if (q.kind === 'multi') return (a.choices ?? []).some(k => q.options.some(x => x.key === k));
  return !!a.choice && optionsFor(q, answers).some(x => x.key === a.choice);
}
export const discoveryComplete = (answers: DiscoveryAnswers) => DISCOVERY_PARTS.every(p => missingAnswers(p.key, answers).length === 0);
export const hasDiscoveryInput = (answers: DiscoveryAnswers) => Object.keys(answers).length > 0;

const cut = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');
/**
 * Keep only answers that are valid for the current questions and visible now. Used when restoring
 * a draft and when saving: a hidden answer (Q14 after Q13 changed, 기타 text after another option
 * was chosen, typed text after "아직 …" was chosen) is never kept in the result.
 */
export function cleanDiscovery(raw: unknown): DiscoveryAnswers {
  const out: DiscoveryAnswers = {};
  if (!raw || typeof raw !== 'object') return out;
  const src = raw as Record<string, unknown>;
  for (const q of DISCOVERY_QUESTIONS) {
    const a = src[q.id] as DiscoveryAnswer | undefined;
    if (!a || typeof a !== 'object') continue;
    if (q.kind === 'text') {
      const skipped = !!q.optional && a.skipped === true;
      const text = skipped ? '' : cut(a.text, q.maxLength);
      if (skipped || text) out[q.id] = skipped ? { skipped: true } : { text };
      continue;
    }
    const allowed = optionsFor(q, out);
    const d = detailOf(q);
    if (q.kind === 'multi') {
      const choices = (Array.isArray(a.choices) ? a.choices : []).filter((k): k is string => typeof k === 'string').reduce<string[]>((list, k) => toggleChoice(q, list, k).length > list.length ? toggleChoice(q, list, k) : list, []);
      if (!choices.length) continue;
      out[q.id] = { choices, ...(d && choices.includes(d.when) && typeof a.text === 'string' && a.text ? { text: cut(a.text, d.maxLength) } : {}) };
      continue;
    }
    if (typeof a.choice !== 'string' || !allowed.some(x => x.key === a.choice)) continue;
    out[q.id] = { choice: a.choice, ...(d && a.choice === d.when && typeof a.text === 'string' && a.text ? { text: cut(a.text, d.maxLength) } : {}) };
  }
  return out;
}

/** Trimmed copy for a saved report (cleanDiscovery + whitespace trimmed). */
export function finalDiscovery(answers: DiscoveryAnswers): DiscoveryAnswers {
  const clean = cleanDiscovery(answers);
  for (const a of Object.values(clean)) if (a.text !== undefined) { a.text = a.text.trim(); if (!a.text) delete a.text; }
  return clean;
}

export type DiscoverySnapshot = { version: string; answers: DiscoveryAnswers };

// ---------- reading answers ----------

function optionText(q: DiscoveryQuestion, key: string, answers: DiscoveryAnswers, short = true) {
  const option = optionsFor(q, answers).find(x => x.key === key);
  if (!option) return '';
  return short ? option.short ?? option.label : option.label;
}
/** Human-readable answer, e.g. "공동구매" or "기타 (방송 판매)". Empty when unanswered. */
export function answerText(id: string, answers: DiscoveryAnswers, short = true): string {
  const q = byId.get(id), a = answers[id];
  if (!q || !a) return '';
  if (q.kind === 'text') return a.skipped ? q.optional ?? '' : a.text?.trim() ?? '';
  const d = detailOf(q);
  const withDetail = (key: string) => {
    const label = optionText(q, key, answers, short);
    const text = d && key === d.when ? a.text?.trim() : '';
    if (!text) return label;
    return q.id === 'tagline' ? `‘${text}’` : `${label} (${text})`;
  };
  if (q.kind === 'multi') return (a.choices ?? []).map(withDetail).filter(Boolean).join(', ');
  return a.choice ? withDetail(a.choice) : '';
}

export type SummaryRow = { label: string; value: string; next?: string };
export type SummaryGroup = { key: string; title: string; rows: SummaryRow[] };

/**
 * The short summary shown after step 1 and in the report. Only the key answers: the current and
 * the wished direction side by side, never a judgement or a recommendation.
 */
export function discoverySummary(answers: DiscoveryAnswers): SummaryGroup[] {
  const t = (id: string) => answerText(id, answers) || '미응답';
  return [
    { key: 'business', title: '현재 사업', rows: [
      { label: '상품 또는 서비스', value: t('product') },
      { label: '판매 기간', value: t('salesPeriod') },
      { label: '최근 매출 추이', value: t('salesTrend') },
    ] },
    { key: 'direction', title: '고객과 판매 방향', rows: [
      { label: '고객', value: t('customerNow'), next: t('customerWant') },
      { label: '판매 경로', value: t('channelNow'), next: t('channelWant') },
    ] },
    { key: 'priority', title: '운영 우선순위', rows: [
      { label: '현재 집중하는 업무', value: t('timeFocus') },
      { label: '추가 투자 희망 영역', value: t('budgetUse') },
      { label: '마케팅 목표', value: t('marketingGoal') },
    ] },
    { key: 'challenge', title: '해결하고 싶은 과제', rows: [
      { label: '주요 과제', value: t('problems') },
      { label: '이번에 내리고 싶은 결정', value: t('decision') },
    ] },
  ];
}

/** Every answered question in survey order, for the folded "전체 응답 보기". */
export function discoveryAnswerList(answers: DiscoveryAnswers): { number: string; question: string; answer: string }[] {
  return DISCOVERY_QUESTIONS.filter(q => isVisible(q, answers)).map(q => ({ number: q.number, question: q.question, answer: answerText(q.id, answers, false) || '미응답' }));
}
