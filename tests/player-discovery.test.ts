import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DISCOVERY_QUESTIONS, DISCOVERY_PARTS, DISCOVERY_VERSION, cleanDiscovery, finalDiscovery, discoveryComplete, missingAnswers, withAnswer, toggleChoice,
  optionsFor, isVisible, discoverySummary, answerText, type DiscoveryAnswers,
} from '../src/lib/player/discovery';
import { analyse, snapshot, consultationDetails, compareReports, hasStyle, hasDiscovery, isPlayerSnapshot, type PlayerSnapshot } from '../src/lib/player/document';
import { SURVEY_ITEMS, SURVEY_VERSION, type SurveyAnswer } from '../src/lib/player/survey';
import type { BusinessInput, GoalInput, AdInput } from '../src/lib/player/analysis';
import { styleRecord, readStyleRecords, addStyleRecord, storedBars, leanName, MAX_STYLE_RECORDS } from '../src/lib/business-style';
import { loadProgress, saveProgress } from '../src/lib/diagnosis-progress';

const goal = (o: Partial<GoalInput> = {}): GoalInput => ({ business: '테스트 브랜드', category: '생활용품', currentAnnual: 300_000_000, basis: 'last12', targetAnnual: 1_000_000_000, months: 12, ...o });
const business = (o: Partial<BusinessInput> = {}): BusinessInput => ({
  periodMonths: 6, scope: 'whole', monthlySales: 25_000_000, monthlyUnits: 500, avgPrice: 50_000, productCost: 10_000_000,
  variableMode: 'total', variableTotal: 3_000_000, variable: { platformFee: null, paymentFee: null, shipping: null, packaging: null, returns: null },
  adSpend: 3_000_000, fixedMode: 'total', fixedTotal: 6_000_000, fixed: { labor: null, rent: null, outsourcing: null, other: null },
  inventory: null, cash: null, ...o,
});
const ads = (o: Partial<AdInput> = {}): AdInput => ({ status: 'running', spend: 3_000_000, revenue: 9_000_000, orders: null, clicks: null, cpc: null, cvr: null, aov: null, productRate: null, ...o });

/** A complete step 1: current B2B / group-buy, wishing B2C / own mall (scenarios B and C). */
const full = (): DiscoveryAnswers => ({
  product: { text: '소형 생활가전 브랜드' }, salesPeriod: { choice: 'gte1y' },
  customerNow: { choice: 'b2b' }, customerWant: { choice: 'b2c' },
  channelNow: { choice: 'group-buy' }, channelWant: { choices: ['own-mall'] }, salesTrend: { choice: 'flat' },
  timeFocus: { choice: 'new-customers' }, decisionBasis: { choice: 'demand' }, smallTest: { choice: '4' }, reviewBeforeSpend: { choice: 'na' }, budgetUse: { choice: 'acquire' },
  firstTouch: { choice: 'sns' }, marketingGoal: { choice: 'first-purchase' }, repeat: { choice: 'yes' }, afterPurchase: { choice: 'renewal-notice' }, marketingMetric: { choice: 'orders' },
  principle: { skipped: true }, targetCustomer: { text: '30~40대 직장인' }, choiceEvidence: { choices: ['reviews'] }, tagline: { choice: 'none' }, consistency: { choice: '3' },
  problems: { choices: ['new-customers', 'expand'] }, tried: { skipped: true }, decision: { text: '공동구매를 유지하며 자사몰 예산을 정하고 싶어요.' },
});

test('discovery: 25 base questions in five parts, conditional inputs not counted', () => {
  assert.equal(DISCOVERY_QUESTIONS.length, 25);
  assert.deepEqual(DISCOVERY_PARTS.map(p => DISCOVERY_QUESTIONS.filter(q => q.part === p.key).length), [7, 5, 5, 5, 3]);
  assert.deepEqual(DISCOVERY_QUESTIONS.map(q => q.number).slice(0, 7), ['Q1', 'Q2', 'Q3', 'Q3-1', 'Q4', 'Q4-1', 'Q5']);
  assert.equal(new Set(DISCOVERY_QUESTIONS.map(q => q.id)).size, 25);
  // Not a personality test: no A/B pole questions.
  assert.ok(DISCOVERY_QUESTIONS.every(q => !('a' in q) && !('b' in q)));
});

test('discovery: every part must be answered; "미확인"/"해당 경험 없음"/"아직 …" count as answers', () => {
  assert.equal(discoveryComplete({}), false);
  assert.deepEqual(missingAnswers('business', {}), ['product', 'salesPeriod', 'customerNow', 'customerWant', 'channelNow', 'channelWant', 'salesTrend']);
  assert.equal(discoveryComplete(full()), true);
  // Q1 has no "not yet" option; Q23 does.
  assert.deepEqual(missingAnswers('business', { ...full(), product: { skipped: true } }), ['product']);
  assert.deepEqual(missingAnswers('challenge', { ...full(), decision: { skipped: true } }), []);
  assert.deepEqual(missingAnswers('challenge', { ...full(), decision: { text: '   ' } }), ['decision']);
});

test('scenario B/C: current and wished customers and channels are stored apart and summarised side by side', () => {
  const s = discoverySummary(full());
  const direction = s.find(g => g.key === 'direction')!.rows;
  assert.deepEqual(direction[0], { label: '고객', value: 'B2B 중심', next: 'B2C 확대' });
  assert.deepEqual(direction[1], { label: '판매 경로', value: '공동구매', next: '자사몰·앱' });
  const clean = finalDiscovery(full());
  assert.equal(clean.customerNow.choice, 'b2b');
  assert.equal(clean.customerWant.choice, 'b2c');
  assert.equal(clean.channelNow.choice, 'group-buy');
  assert.deepEqual(clean.channelWant.choices, ['own-mall']);
});

test('scenario D: Q14 follows Q13 and a choice that is not offered any more is cleared', () => {
  const q14 = DISCOVERY_QUESTIONS.find(q => q.id === 'afterPurchase')!;
  assert.equal(isVisible(q14, {}), false);
  let a = full();
  assert.ok(optionsFor(q14, a).some(o => o.key === 'renewal-notice'));
  a = withAnswer(a, 'repeat', { choice: 'no' });
  assert.equal(a.afterPurchase, undefined, 'renewal notice is not offered without repeat purchases');
  assert.deepEqual(missingAnswers('marketing', a), ['afterPurchase']);
  a = withAnswer(a, 'afterPurchase', { choice: 'feedback' });
  a = withAnswer(a, 'repeat', { choice: 'unknown' });
  assert.equal(a.afterPurchase.choice, 'feedback', 'an option offered in both sets stays');
  // A stale Q14 in a restored draft is dropped too.
  assert.equal(cleanDiscovery({ ...full(), repeat: { choice: 'no' } }).afterPurchase, undefined);
});

test('multi choice: max 2, exclusive options never combine', () => {
  const q = DISCOVERY_QUESTIONS.find(x => x.id === 'channelWant')! as Extract<(typeof DISCOVERY_QUESTIONS)[number], { kind: 'multi' }>;
  let c = toggleChoice(q, [], 'own-mall');
  c = toggleChoice(q, c, 'group-buy');
  assert.deepEqual(toggleChoice(q, c, 'offline'), ['own-mall', 'group-buy']);
  assert.deepEqual(toggleChoice(q, c, 'keep'), ['keep']);
  assert.deepEqual(toggleChoice(q, ['keep'], 'own-mall'), ['own-mall']);
  assert.deepEqual(toggleChoice(q, c, 'own-mall'), ['group-buy']);
  assert.deepEqual(cleanDiscovery({ channelWant: { choices: ['own-mall', 'group-buy', 'offline', 'nope'] } }).channelWant.choices, ['own-mall', 'group-buy']);
  const e = DISCOVERY_QUESTIONS.find(x => x.id === 'choiceEvidence')! as typeof q;
  assert.deepEqual(toggleChoice(e, ['reviews', 'records'], 'unknown'), ['unknown']);
});

test('hidden detail text is never kept: 기타 text after another option, tagline only when it exists, text after "아직 …"', () => {
  const a = cleanDiscovery({ channelNow: { choice: 'platform', text: '방송' }, tagline: { choice: 'varies', text: '문구' }, principle: { skipped: true, text: '원칙' } });
  assert.deepEqual(a.channelNow, { choice: 'platform' });
  assert.deepEqual(a.tagline, { choice: 'varies' });
  assert.deepEqual(a.principle, { skipped: true });
  const b = cleanDiscovery({ channelNow: { choice: 'other', text: '방송 판매' }, tagline: { choice: 'yes', text: '오래 쓰게' } });
  assert.equal(answerText('channelNow', b), '기타 (방송 판매)');
  assert.equal(answerText('tagline', b), '‘오래 쓰게’');
  assert.deepEqual(cleanDiscovery({ unknown: { choice: 'x' }, salesPeriod: { choice: 'never' }, product: { text: 'x'.repeat(500) } }), { product: { text: 'x'.repeat(60) } });
});

test('scenario E: PLAYER works without any style answers — no fake 50:50, no style section', () => {
  const d = { answers: {}, goal: goal(), business: business(), ad: ads(), market: null, discovery: { version: DISCOVERY_VERSION, answers: full() } };
  const r = analyse(d)!;
  assert.equal(r.style, undefined);
  assert.deepEqual(r.strategies, []);
  assert.deepEqual(r.questions, []);
  assert.ok(r.findings.every(f => (f.style?.length ?? 0) === 0));
  const s = snapshot({ ...d, scale: { stage: '10', basis: 'current', note: '' } })!;
  assert.ok(isPlayerSnapshot(s));
  assert.equal(hasStyle(s), false);
  assert.equal(hasDiscovery(s), true);
  assert.equal(s.discovery!.version, DISCOVERY_VERSION);
  assert.deepEqual(s.answers, {});
  assert.deepEqual(s.results.strategies, []);
  // The consultation summary sends no empty style line (its transmission is otherwise unchanged).
  assert.equal(consultationDetails(s).stage, undefined);
  const older = snapshot({ ...d, business: business({ monthlySales: 20_000_000 }) })!;
  const diff = compareReports(s, older)!;
  assert.equal(diff.styles, null);
  assert.equal(diff.changedAnswers, null);
  // Same numbers as before the change: the calculation does not depend on step 1.
  const same = analyse({ ...d, discovery: undefined })!;
  assert.deepEqual({ ...same, style: undefined }, { ...r, style: undefined });
});

test('scenario F: a record saved with the style survey keeps its style results and shows no discovery', () => {
  const answers = Object.fromEntries(SURVEY_ITEMS.map(i => [i.id, 'a1'])) as Record<string, SurveyAnswer>;
  const s = snapshot({ answers, goal: goal(), business: business(), ad: ads(), market: null })!;
  assert.equal(s.surveyVersion, SURVEY_VERSION);
  assert.equal(hasStyle(s), true);
  assert.equal(hasDiscovery(s), false);
  assert.equal(s.results.style!.planning.a, 75);
  assert.match(consultationDetails(s).stage!, /운영 스타일/);
  const legacy = JSON.parse(JSON.stringify(s)) as PlayerSnapshot;
  assert.ok(isPlayerSnapshot(legacy));
  assert.equal(hasStyle(legacy), true);
});

test('BUSINESS STYLE record: same calculation as the survey, stored compactly, at most three', () => {
  const answers = Object.fromEntries(SURVEY_ITEMS.map((i, n) => [i.id, n < 5 ? 'a2' : n < 10 ? 'b1' : n < 15 ? 'mid' : 'na'])) as Record<string, SurveyAnswer>;
  const r = styleRecord(answers, 'recent-3m', new Date('2026-12-08T00:00:00Z'), 'id-1')!;
  assert.deepEqual(r.results.planning, { a: 100, b: 0, valid: 5, na: 0, lean: 'a' });
  assert.deepEqual(r.results.marketing, { a: 25, b: 75, valid: 5, na: 0, lean: 'b' });
  assert.equal(r.results.organization.lean, 'balanced');
  assert.equal(r.results.branding.a, null);
  assert.equal(leanName('branding', r.results.branding), '응답 부족');
  assert.equal(leanName('marketing', r.results.marketing), '기존 고객 중심');
  assert.equal(storedBars(r).planning.line, '목표와 필요한 비용을 먼저 정하고, 계획에 맞춰 실행하는 편입니다.');
  assert.equal(styleRecord({ 'planning-1': 'a2' }, 'recent-3m'), null, 'only a finished test is saved');
  assert.deepEqual(readStyleRecords(JSON.parse(JSON.stringify([r]))), [r]);
  assert.deepEqual(readStyleRecords([{ ...r, results: { ...r.results, planning: { a: 'x' } } }, 'junk', null]), []);
  let list = addStyleRecord([], r);
  assert.throws(() => addStyleRecord(list, r), /이미 저장/);
  list = addStyleRecord(list, { ...r, id: 'id-2' });
  list = addStyleRecord(list, { ...r, id: 'id-3' });
  assert.equal(list.length, MAX_STYLE_RECORDS);
  assert.throws(() => addStyleRecord(list, { ...r, id: 'id-4' }), /최대 3개/);
});

test('progress: BUSINESS STYLE and PLAYER drafts never overwrite each other', () => {
  const m = new Map<string, string>();
  (globalThis as unknown as { window: unknown }).window = { localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } } };
  saveProgress('player', { stage: 'discovery' }, { step: '사업 이해', name: '상품' });
  saveProgress('style', { stage: 'survey' }, { step: '설문 3 / 20', name: '3 / 20문항 응답' });
  assert.deepEqual(loadProgress<{ stage: string }>('player')?.data, { stage: 'discovery' });
  assert.deepEqual(loadProgress<{ stage: string }>('style')?.data, { stage: 'survey' });
  assert.equal(m.size, 2);
});
