import test from 'node:test';
import assert from 'node:assert/strict';
import { growthTarget, profitability, growthGap, adAnalysis, adScenario, scenario, waterfall, koreanAmount, ceilCount, goalErrors, businessErrors, type BusinessInput, type GoalInput, type AdInput } from '../src/lib/player/analysis';
import { analyse, snapshot, playerDocument, consultationSummary, compareReports } from '../src/lib/player/document';
import { SURVEY_ITEMS, activeSurveyItems, summarizePart, cleanAnswers, surveyComplete } from '../src/lib/player/survey';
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

test('cross analysis cites its evidence and never exceeds three priorities', () => {
  const answers = Object.fromEntries(activeSurveyItems().map(i => [i.id, 'a' as const]));
  const r = analyse({ answers, goal: goal(), business: business({ inventory: 5000, cash: 1_000_000 }), ad: ads({ productRate: 20 }), market: null })!;
  assert.ok(r.priorities.length <= 3);
  for (const f of r.findings) { assert.ok(f.evidence.length > 0); assert.ok(f.check.length > 0); }
  const growth = r.findings.find(f => f.area === 'growth')!;
  assert.ok(growth.answers[0].includes('다음 달에 할 일'));
  const adFinding = r.findings.find(f => f.area === 'ads')!;
  assert.ok(adFinding.answers[0].includes('매출과 판매량'));
  assert.ok(r.findings.some(f => f.area === 'inventory'));
  assert.ok(r.findings.some(f => f.area === 'cash' && f.kind === 'issue'));
});

test('no problem in the data means no forced issue', () => {
  const r = analyse({ answers: {}, goal: goal({ targetAnnual: 330_000_000 }), business: business(), ad: ads(), market: { term: '가습기', volume: '12,000', date: '2026-12-07', status: 'found' } })!;
  assert.equal(r.findings.filter(f => f.kind === 'issue').length, 0);
  assert.equal(r.priorities.length, 0);
});

test('survey data: 20 items, originals kept, unsure never becomes A or B', () => {
  assert.equal(SURVEY_ITEMS.length, 20);
  assert.equal(SURVEY_ITEMS.filter(i => i.source === 'original').length, 5);
  assert.equal(SURVEY_ITEMS.find(i => i.id === 'planning-1')!.question, '새 아이디어가 나오면 가장 먼저 무엇을 하나요?');
  const s = summarizePart('planning', { 'planning-1': 'a', 'planning-2': 'unsure', 'planning-3': 'b', 'planning-4': 'a', 'planning-5': 'b' })!;
  assert.equal(s.answered, 4);
  assert.equal(s.unsure, 1);
  assert.ok(!/%|점/.test(s.sentence));
  assert.deepEqual(cleanAnswers({ 'planning-1': 'a', bogus: 'a', 'planning-2': 'x' }), { 'planning-1': 'a' });
  assert.equal(surveyComplete({ 'planning-1': 'a' }), false);
});

test('saved report: shared storage accepts PLAYER and STARTER records together', async () => {
  const s = snapshot({ answers: { 'planning-1': 'a' }, goal: goal(), business: business(), ad: ads(), market: null })!;
  const doc = { ...playerDocument(s), version: 1 as const, id: 'p1', createdAt: '2026-12-07T00:00:00.000Z' };
  assert.equal(readSavedDiagnoses([doc]).length, 1);
  const decoded = await decodeDiagnoses(await encodeDiagnoses([doc]));
  assert.equal(decoded[0].player!.results.profit.profit, 3_000_000);
  assert.ok(consultationSummary(s).length <= 500);
  const older = snapshot({ answers: { 'planning-1': 'b' }, goal: goal(), business: business({ monthlySales: 20_000_000 }), ad: ads(), market: null })!;
  const diff = compareReports(s, older)!;
  assert.equal(diff.rows[0].delta, 5_000_000);
  assert.equal(diff.changedAnswers, 1);
  assert.equal(compareReports(s, { ...older, goal: { ...older.goal, business: '다른 브랜드' } }), null);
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
  const s = snapshot({ answers: { 'planning-1': 'a', 'marketing-1': 'a' }, goal: goal(), business: business(), ad: ads(), market: { term: '가습기', volume: '12,000', date: '2026-12-07', status: 'found' } })!;
  const doc = { ...playerDocument(s), version: 1 as const, id: 'p1', createdAt: '2026-12-07T00:00:00.000Z' };
  const blob = await createDiagnosisPdf(doc, font);
  const pdf = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()));
  assert.ok(pdf.getPageCount() >= 2);
  assert.match(pdf.getTitle() ?? '', /사업 성장 종합 진단서/);
});
