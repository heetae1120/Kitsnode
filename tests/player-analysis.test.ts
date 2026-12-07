import test from 'node:test';
import assert from 'node:assert/strict';
import { growthTarget, profitability, growthGap, adAnalysis, adScenario, scenario, waterfall, koreanAmount, ceilCount, goalErrors, businessErrors, type BusinessInput, type GoalInput, type AdInput } from '../src/lib/player/analysis';
import { analyse, snapshot, playerDocument, consultationSummary, consultationDetails, compareReports, isPlayerSnapshot, hasStyle, type PlayerSnapshot } from '../src/lib/player/document';
import { SURVEY_ITEMS, SURVEY_VERSION, activeSurveyItems, partStyle, operatingStyle, cleanAnswers, surveyComplete, type SurveyAnswer, type SurveyAnswers } from '../src/lib/player/survey';
import * as v1 from '../src/lib/player/survey-v1';
import { STRATEGIES, stageStrategies } from '../src/lib/player/strategies';
import { planSuggestions, planFrom, cleanPlan } from '../src/lib/player/plan';
import { readSavedDiagnoses } from '../src/lib/diagnosis-document';
import { encodeDiagnoses, decodeDiagnoses } from '../src/lib/diagnosis-storage';

const close = (actual: number | null, expected: number, digits = 2) => {
  assert.notEqual(actual, null);
  assert.ok(Math.abs((actual as number) - expected) < 10 ** -digits, `${actual} ≈ ${expected}`);
};
const goal = (o: Partial<GoalInput> = {}): GoalInput => ({ business: '테스트 브랜드', category: '생활용품', currentAnnual: 300_000_000, basis: 'last12', targetAnnual: 1_000_000_000, months: 12, ...o });
const business = (o: Partial<BusinessInput> = {}): BusinessInput => ({
  periodMonths: 6, scope: 'whole', monthlySales: 25_000_000, monthlyUnits: 500, avgPrice: 50_000, productCost: 10_000_000,
  variableMode: 'total', variableTotal: 3_000_000, variable: { platformFee: null, paymentFee: null, shipping: null, packaging: null, returns: null },
  adSpend: 3_000_000, fixedMode: 'total', fixedTotal: 6_000_000, fixed: { labor: null, rent: null, outsourcing: null, other: null },
  inventory: null, cash: null, ...o,
});
const ads = (o: Partial<AdInput> = {}): AdInput => ({ status: 'running', spend: 3_000_000, revenue: 9_000_000, orders: null, clicks: null, cpc: null, cvr: null, aov: null, productRate: null, ...o });

test('brief test data: growth target', () => {
  const g = growthTarget(goal())!;
  close(g.growthRate, 233.333, 2);
  close(g.monthlyTarget, 83_333_333.33, 1);
  close(g.monthlyTarget - g.monthlyCurrent, 58_333_333.33, 1);
  assert.equal(g.direction, 'up');
  assert.equal(g.path[0].annual, 300_000_000);
  close(g.path.at(-1)!.annual, 1_000_000_000, 0);
  assert.equal(g.pathKind, 'compound');
});

test('brief test data: profitability, growth gap and ads', () => {
  const p = profitability(business())!;
  assert.equal(p.knownCosts, 22_000_000);
  assert.equal(p.profit, 3_000_000);
  close(p.profitRate, 12);
  close(p.contributionRate, 48);
  assert.equal(p.partial, false);
  const gap = growthGap(growthTarget(goal())!, p, business());
  assert.equal(ceilCount(gap.requiredUnits!), 1667);
  assert.equal(ceilCount(gap.additionalUnits!), 1167);
  close(gap.monthlyGap, 58_333_333.33, 1);
  const ad = adAnalysis(ads(), p.contributionRate);
  close(ad.roas, 300);
  close(ad.breakEvenRoas, 208.333, 2);
  close(ad.contribution, 1_320_000, 2);
  assert.equal(ad.rateBasis, 'business-average');
  assert.equal(ad.zone, 'profit');
  // A product-specific margin replaces the business average.
  const own = adAnalysis(ads({ productRate: 30 }), p.contributionRate);
  assert.equal(own.rateBasis, 'product');
  close(own.contribution, -300_000);
  assert.equal(own.zone, 'loss');
});

test('waterfall ends at the entered-cost profit', () => {
  const steps = waterfall(profitability(business())!);
  assert.deepEqual(steps.map(s => s.label), ['월평균 매출', '상품 원가', '판매 변동비', '광고비', '고정 운영비', '이익']);
  assert.equal(steps.at(-1)!.to, 3_000_000);
});

test('current sales 0: no growth rate, absolute gap and a linear path', () => {
  const g = growthTarget(goal({ currentAnnual: 0 }))!;
  assert.equal(g.growthRate, null);
  assert.equal(g.monthlyCompound, null);
  assert.equal(g.gap, 1_000_000_000);
  assert.equal(g.pathKind, 'linear');
  assert.ok(g.path.every(p => Number.isFinite(p.annual)));
});

test('target below current: a falling path, never forced upward', () => {
  const g = growthTarget(goal({ targetAnnual: 200_000_000 }))!;
  assert.equal(g.direction, 'down');
  assert.ok(g.growthRate! < 0);
  assert.ok(g.path.at(-1)!.annual < g.path[0].annual);
});

test('missing required values are reported, not treated as 0', () => {
  assert.ok(goalErrors(goal({ business: ' ' })).business);
  assert.ok(goalErrors(goal({ targetAnnual: null })).targetAnnual);
  assert.ok(goalErrors(goal({ months: 0 })).months);
  assert.equal(growthTarget(goal({ months: null })), null);
  assert.ok(businessErrors(business({ monthlySales: null })).monthlySales);
  assert.equal(profitability(business({ productCost: null })), null);
});

test('unknown costs keep the result partial and are never counted as 0', () => {
  const p = profitability(business({ adSpend: null, fixedTotal: null }))!;
  assert.equal(p.partial, true);
  assert.deepEqual(p.unknownLabels, ['광고비', '고정 운영비']);
  assert.equal(p.knownCosts, 13_000_000);
  assert.equal(p.profit, 12_000_000);
  const detail = profitability(business({ variableMode: 'detail', variable: { platformFee: 1_500_000, paymentFee: null, shipping: 1_000_000, packaging: null, returns: null } }))!;
  assert.equal(detail.lines[1].value, 2_500_000);
  assert.equal(detail.lines[1].partial, true);
  assert.ok(detail.unknownLabels.includes('결제 수수료'));
  const none = profitability(business({ variableMode: 'total', variableTotal: null }))!;
  assert.equal(none.contribution, null);
  assert.equal(none.contributionRate, null);
});

test('detail mode ignores the total so costs are not counted twice', () => {
  const p = profitability(business({ fixedMode: 'detail', fixedTotal: 9_999_999, fixed: { labor: 4_000_000, rent: 1_000_000, outsourcing: 500_000, other: 500_000 } }))!;
  assert.equal(p.lines[3].value, 6_000_000);
  assert.equal(p.profit, 3_000_000);
});

test('product cost above price: negative contribution and loss priority', () => {
  const d = { answers: {}, goal: goal(), business: business({ productCost: 26_000_000 }), ad: ads(), market: null };
  const r = analyse(d)!;
  assert.ok(r.profit.contribution! < 0);
  assert.ok(r.profit.profit < 0);
  assert.equal(r.priorities[0].area, 'profit');
  assert.equal(r.ad.breakEvenRoas, null);
  assert.equal(r.ad.rateNonPositive, true);
  assert.ok(r.priorities.length <= 3);
});

test('ads: not running, zero spend, zero orders, unknown revenue', () => {
  assert.equal(adAnalysis(ads({ status: 'none' }), 48).roas, null);
  const zero = adAnalysis(ads({ spend: 0, revenue: 0 }), 48);
  assert.equal(zero.roas, null);
  assert.equal(zero.cpa, null);
  const noOrders = adAnalysis(ads({ orders: 0, clicks: 1000 }), 48);
  assert.equal(noOrders.cpa, null);
  assert.equal(noOrders.cvr, 0);
  close(noOrders.cpc, 3000);
  const unknown = adAnalysis(ads({ revenue: null }), 48);
  assert.equal(unknown.roas, null);
  assert.equal(unknown.contribution, null);
  assert.equal(unknown.zone, null);
  const fromCpc = adAnalysis(ads({ cpc: 600, orders: 150 }), 48);
  assert.equal(fromCpc.clicksBasis, 'from-cpc');
  close(fromCpc.clicks, 5000);
  close(fromCpc.cvr, 3);
  close(fromCpc.cpa, 20_000);
});

test('ad scenario assumes constant efficiency', () => {
  const ad = adAnalysis(ads(), 48);
  const more = adScenario(ad, 'spend', 6_000_000)!;
  assert.equal(more.revenue, 18_000_000);
  close(more.contribution, 2_640_000);
  const weaker = adScenario(ad, 'roas', 150)!;
  close(weaker.contribution, -840_000);
});

test('scenarios reflect variable costs and keep assumptions visible', () => {
  const p = profitability(business())!;
  const v = scenario(p, 'volume', 100);
  assert.equal(v.sales, 50_000_000);
  assert.equal(v.costs, 35_000_000);
  assert.equal(v.profit, 15_000_000);
  assert.ok(v.assumptions.some(a => a.includes('고정비')));
  const price = scenario(p, 'price', 10);
  close(price.sales, 27_500_000, 0);
  close(price.profit, 5_200_000, 0);
  const cost = scenario(p, 'cost', 10);
  assert.equal(cost.profit, 4_300_000);
  for (const s of [v, price, cost]) assert.ok([s.sales, s.costs, s.profit].every(Number.isFinite));
});

/** Build answers for one area from A-points (4…0) or 'na'. */
const BY_SCORE: Record<string, SurveyAnswer> = { 4: 'a2', 3: 'a1', 2: 'mid', 1: 'b1', 0: 'b2', na: 'na' };
const area = (part: string, scores: (number | 'na')[]): SurveyAnswers =>
  Object.fromEntries(scores.map((v, i) => [`${part}-${i + 1}`, BY_SCORE[String(v)]]));
const all = (value: SurveyAnswer): SurveyAnswers => Object.fromEntries(activeSurveyItems().map(i => [i.id, value]));

test('survey v2: 20 PDF questions in 4 areas of 5', () => {
  assert.equal(SURVEY_ITEMS.length, 20);
  for (const part of ['planning', 'marketing', 'organization', 'branding']) assert.equal(SURVEY_ITEMS.filter(i => i.part === part).length, 5);
  const q = (id: string) => SURVEY_ITEMS.find(i => i.id === id)!;
  assert.equal(q('planning-1').question, '새 아이디어가 나오면 가장 먼저 무엇을 하나요?');
  assert.equal(q('marketing-5').b, '다시 구매한 고객 수예요.');
  assert.equal(q('organization-3').a, '원하는 결과와 진행 방법을 함께 알려줘요.');
  assert.equal(q('branding-5').b, '신상품을 살 고객에게 가장 와닿는 표현으로 지어요.');
});

test('CASE 01: 4,3,3,2,1 → A 65% / B 35%', () => {
  const s = partStyle('marketing', area('marketing', [4, 3, 3, 2, 1]));
  assert.equal(s.sum, 13); assert.equal(s.valid, 5); assert.equal(s.a, 65); assert.equal(s.b, 35); assert.equal(s.lean, 'a');
});
test('CASE 02: 2,2,2,2,2 → 50% / 50%, balanced', () => {
  const s = partStyle('planning', area('planning', [2, 2, 2, 2, 2]));
  assert.equal(s.a, 50); assert.equal(s.b, 50); assert.equal(s.lean, 'balanced');
});
test('CASE 03: 4,3,2,na,na → 3 valid, A 75% / B 25%', () => {
  const s = partStyle('organization', area('organization', [4, 3, 2, 'na', 'na']));
  assert.equal(s.valid, 3); assert.equal(s.na, 2); assert.equal(s.a, 75); assert.equal(s.b, 25);
});
test('CASE 04: two or fewer valid answers → no percentage', () => {
  for (const scores of [[4, 3, 'na', 'na', 'na'], [4, 'na', 'na', 'na', 'na'], ['na', 'na', 'na', 'na', 'na']] as (number | 'na')[][]) {
    const s = partStyle('branding', area('branding', scores));
    assert.equal(s.ready, false); assert.equal(s.a, null); assert.equal(s.b, null); assert.equal(s.lean, null);
  }
  // Unanswered is not "no experience": 3 answered of 5 is enough.
  const partial = partStyle('branding', area('branding', [4, 4, 0]));
  assert.equal(partial.answered, 3); assert.equal(partial.na, 0); assert.equal(partial.a, 67); assert.equal(partial.b, 33);
});
test('CASE 05/06: all 0 → A 0% / B 100%; all 4 → A 100% / B 0%', () => {
  assert.deepEqual([partStyle('planning', all('b2')).a, partStyle('planning', all('b2')).b], [0, 100]);
  assert.deepEqual([partStyle('planning', all('a2')).a, partStyle('planning', all('a2')).b], [100, 0]);
  // "No experience" is excluded, never counted as 0 points.
  const na = partStyle('planning', { ...area('planning', [4, 4, 4]), 'planning-4': 'na', 'planning-5': 'na' });
  assert.equal(na.a, 100);
});
test('percentages always add up to 100, with 5-point steps for five answers', () => {
  const values = [0, 1, 2, 3, 4];
  for (const a of values) for (const b of values) for (const c of values) for (const d of [0, 4]) for (const e of [1, 3]) {
    const s = partStyle('marketing', area('marketing', [a, b, c, d, e]));
    assert.equal(s.a! + s.b!, 100);
    assert.equal(s.a! % 5, 0);
  }
  for (const scores of [[4, 3, 0, 'na'], [3, 3, 1, 0, 'na'], [4, 0, 0]] as (number | 'na')[][]) {
    const s = partStyle('marketing', area('marketing', scores));
    assert.equal(s.a! + s.b!, 100);
  }
});
test('changing an answer changes the result; v1 answers are never converted', () => {
  const before = partStyle('marketing', area('marketing', [4, 3, 3, 2, 1]));
  const after = partStyle('marketing', { ...area('marketing', [4, 3, 3, 2, 1]), 'marketing-5': 'b2' });
  assert.equal(before.a, 65); assert.equal(after.a, 60);
  assert.deepEqual(cleanAnswers({ 'planning-1': 'a', 'planning-2': 'unsure', 'planning-3': 'a2', bogus: 'a2', 'planning-4': 'x' }), { 'planning-3': 'a2' });
  assert.equal(surveyComplete({ 'planning-1': 'a2' }), false);
  assert.equal(surveyComplete(all('na')), true);
});

test('strategy map: 4 areas × 2 poles × 3 stages, plus balanced; none without a stage', () => {
  let base = 0;
  for (const part of Object.values(STRATEGIES)) for (const pole of ['a', 'b'] as const) for (const stage of ['1', '10', '100'] as const) { assert.ok(part[pole][stage].text.length > 10); base++; }
  assert.equal(base, 24);
  const style = operatingStyle({ ...area('planning', [0, 0, 1, 1, 0]), ...area('marketing', [2, 2, 2, 2, 2]), ...area('organization', [4, 'na', 'na', 'na', 'na']) });
  const list = stageStrategies('10', style);
  assert.deepEqual(list.map(s => s.part), ['planning', 'marketing']);
  assert.equal(list[0].lean, 'b');
  assert.equal(list[1].lean, 'balanced');
  assert.equal(stageStrategies('other', style).length, 0);
  assert.equal(stageStrategies('', style).length, 0);
});

test('cross analysis: evidence always from data; style alone never creates an issue', () => {
  const quiet = { goal: goal({ targetAnnual: 330_000_000 }), business: business(), ad: ads(), market: { term: '가습기', volume: '12,000', date: '2026-12-07', status: 'found' as const } };
  const onlyStyle = analyse({ ...quiet, answers: all('a2') })!;
  assert.equal(onlyStyle.findings.filter(f => f.kind === 'issue').length, 0);
  assert.ok(onlyStyle.questions!.length >= 4);

  // Example 01: new-customer focus + ad loss.
  const r = analyse({ answers: { ...area('marketing', [4, 4, 4, 3, 4]), ...area('planning', [4, 4, 3, 3, 4]) }, goal: goal(), business: business({ inventory: 5000, cash: 1_000_000 }), ad: ads({ productRate: 20, orders: 300 }), market: null })!;
  assert.ok(r.priorities.length <= 3);
  for (const f of r.findings) { assert.ok(f.evidence.length > 0); assert.ok(f.check.length > 0); }
  const ad = r.findings.find(f => f.area === 'ads')!;
  assert.equal(ad.title, '신규 고객 확보 비용과 첫 구매 이익 점검');
  assert.match(ad.style![0], /신규 고객 중심 95%/);
  assert.match(ad.evidence.join(), /CPA/);
  const growth = r.findings.find(f => f.area === 'growth')!;
  assert.match(growth.style![0], /계획 중심/);
  assert.match(growth.assumptions![0], /가정/);

  // Example 02 needs the reported fact, not the style alone.
  const repeat = { ...area('marketing', [0, 0, 1, 0, 0]) };
  assert.ok(!analyse({ answers: repeat, goal: goal(), business: business(), ad: ads(), market: null })!.findings.some(f => f.title === '신규 고객 유입 구조 점검'));
  const ex2 = analyse({ answers: repeat, goal: goal(), business: business(), ad: ads(), market: null, observations: { newCustomerSales: 'flat', acquisitionCost: '', approvalDelay: '', channelMessage: '' } })!;
  assert.ok(ex2.findings.find(f => f.title === '신규 고객 유입 구조 점검')!.style![0].includes('기존 고객 중심'));

  // Examples 03 and 04.
  const ex34 = analyse({ answers: { ...area('organization', [4, 4, 4, 3, 4]), ...area('branding', [0, 1, 0, 0, 1]) }, goal: goal(), business: business(), ad: ads(), market: null, observations: { newCustomerSales: '', acquisitionCost: '', approvalDelay: 'often', channelMessage: 'differs' } })!;
  assert.match(ex34.findings.find(f => f.area === 'organization')!.check, /반복적인 승인 과정/);
  assert.match(ex34.findings.find(f => f.area === 'branding')!.style![0], /맞춤 표현 중심/);
});

test('no problem in the data means no forced issue', () => {
  const r = analyse({ answers: {}, goal: goal({ targetAnnual: 330_000_000 }), business: business(), ad: ads(), market: { term: '가습기', volume: '12,000', date: '2026-12-07', status: 'found' } })!;
  assert.equal(r.findings.filter(f => f.kind === 'issue').length, 0);
  assert.equal(r.priorities.length, 0);
});

test('90-day plan: suggestions from findings, no invented numbers, optional', () => {
  const r = analyse({ answers: all('a1'), goal: goal(), business: business({ productCost: 26_000_000 }), ad: ads(), market: null, scale: { stage: '10', basis: 'current', note: '' } })!;
  const list = planSuggestions(r, r.strategies!);
  assert.ok(list.some(x => x.source === 'finding'));
  assert.equal(list.filter(x => x.source === 'strategy').length, 4);
  for (const x of list) if (x.source === 'strategy') { assert.equal(x.current, ''); assert.equal(x.evidence, ''); }
  const plan = planFrom(list[0]);
  assert.equal(plan.target, '');
  assert.equal(cleanPlan({ ...plan, problem: '' }), null);
  assert.equal(cleanPlan({ ...plan, ownerKind: 'boss', owner: 'x'.repeat(100) })!.owner.length, 60);
  const s = snapshot({ answers: all('a1'), goal: goal(), business: business(), ad: ads(), market: null })!;
  assert.equal(s.plan, null);
});

test('saved report: v2 fields stored; STARTER and PLAYER records share storage', async () => {
  const s = snapshot({ answers: area('planning', [4, 3, 3, 2, 1]), surveyPeriod: 'since-start', goal: goal(), business: business(), ad: ads(), market: null, scale: { stage: '10', basis: 'past', note: '' } })!;
  assert.equal(s.surveyVersion, SURVEY_VERSION);
  assert.equal(s.surveyPeriod, 'since-start');
  assert.equal(s.results.style!.planning.a, 65);
  assert.equal(s.results.style!.planning.scores.length, 5);
  assert.equal(s.results.style!.marketing.ready, false);
  assert.ok(s.rules && s.strategyVersion);
  const doc = { ...playerDocument(s), version: 1 as const, id: 'p1', createdAt: '2026-12-07T00:00:00.000Z' };
  assert.equal(readSavedDiagnoses([doc]).length, 1);
  const decoded = await decodeDiagnoses(await encodeDiagnoses([doc]));
  assert.equal(decoded[0].player!.results.profit.profit, 3_000_000);
  assert.equal(decoded[0].player!.scale!.basis, 'past');
  assert.ok(consultationSummary(s).length <= 500);
  const details = consultationDetails({ ...s, plan: planFrom(null) && { ...planFrom(null), problem: '견적 발송 지연' } });
  assert.ok(details.stage!.length <= 500 && details.pains!.includes('견적 발송 지연'));

  const older = snapshot({ answers: area('planning', [4, 4, 4, 4, 4]), goal: goal(), business: business({ monthlySales: 20_000_000 }), ad: ads(), market: null })!;
  const diff = compareReports(s, older)!;
  assert.equal(diff.rows[0].delta, 5_000_000);
  assert.equal(diff.styles!.find(x => x.part === 'planning')!.before, 100);
  assert.equal(compareReports(s, { ...older, goal: { ...older.goal, business: '다른 브랜드' } }), null);
});

test('legacy v1 record: still a PLAYER report, kept as saved, never compared as percentages', () => {
  const s = snapshot({ answers: {}, goal: goal(), business: business(), ad: ads(), market: null })!;
  const legacy = { ...s, surveyVersion: 'player-survey-2026-12-v1', answers: { 'planning-1': 'a', 'planning-2': 'unsure' } as unknown as SurveyAnswers, results: { ...s.results, style: undefined, strategies: undefined, questions: undefined }, rules: undefined, strategyVersion: undefined, scale: undefined, plan: undefined, observations: undefined, surveyPeriod: undefined } as PlayerSnapshot;
  assert.ok(isPlayerSnapshot(legacy));
  assert.equal(hasStyle(legacy), false);
  assert.equal(v1.summarizePart('planning', legacy.answers as unknown as v1.SurveyAnswers)!.answered, 1);
  const diff = compareReports(s, legacy)!;
  assert.equal(diff.sameSurvey, false);
  assert.equal(diff.styles, null);
  assert.equal(diff.changedAnswers, null);
});

test('korean amount helper', () => {
  assert.equal(koreanAmount(300_000_000), '3억원');
  assert.equal(koreanAmount(1_230_000_000), '12억 3,000만원');
  assert.equal(koreanAmount(83_333_333), '8,333만원');
  assert.equal(koreanAmount(-3_000_000), '-300만원');
});

test('PLAYER PDF: builds a multi-page document from a saved snapshot', async () => {
  const { gunzipSync } = await import('node:zlib');
  const { readFileSync } = await import('node:fs');
  const { createDiagnosisPdf } = await import('../src/lib/diagnosis-pdf');
  const { PDFDocument } = await import('pdf-lib');
  const font = new Uint8Array(gunzipSync(readFileSync('public/fonts/Pretendard-Regular.ttf.gz')));
  const s = snapshot({ answers: { ...area('planning', [4, 3, 3, 2, 1]), ...area('marketing', [0, 1, 2, 'na', 'na']) }, goal: goal(), business: business(), ad: ads(), market: { term: '가습기', volume: '12,000', date: '2026-12-07', status: 'found' }, scale: { stage: '1', basis: 'current', note: '' }, plan: { ...planFrom(null), problem: '광고비 차감 후 공헌이익 점검', metric: 'ROAS', current: '300%', target: '350%' } })!;
  const doc = { ...playerDocument(s), version: 1 as const, id: 'p1', createdAt: '2026-12-07T00:00:00.000Z' };
  const blob = await createDiagnosisPdf(doc, font);
  const pdf = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()));
  assert.ok(pdf.getPageCount() >= 1);
  // A legacy v1 record still renders.
  const legacy = { ...doc, player: { ...s, surveyVersion: 'player-survey-2026-12-v1', answers: { 'planning-1': 'a' } as unknown as SurveyAnswers, results: { ...s.results, style: undefined }, plan: undefined, rules: undefined } };
  assert.ok((await createDiagnosisPdf(legacy, font)).size > 1000);
  assert.match(pdf.getTitle() ?? '', /사업 성장 종합 진단서/);
});
