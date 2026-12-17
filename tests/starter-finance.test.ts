import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {analyzeFinance, financeGrade, metricText, saleScenario} from '../src/lib/starter-finance';
import {marketingBreakEvenUnits, type MarketingPlanInput} from '../src/lib/marketing-plan';
import {completeReport} from '../src/lib/starter-document';
import {diagnosisPdf} from '../src/lib/diagnosis-document';
import {encodeDiagnoses, decodeDiagnoses} from '../src/lib/diagnosis-storage';
import {analyzeEntry} from '../src/lib/starter-entry';
import {adEconomics, analyzeOpportunity, initialScenario} from '../src/lib/starter-opportunity';
import {emptyMarket} from '../src/lib/starter-market';

const simple: MarketingPlanInput = {
  price: 100,
  cost: 50,
  quantity: 100,
  available: 10000,
  fixed: 0,
  certification: 0,
  returns: 0,
  feePercent: 0,
  logistics: 0,
  packaging: 0,
};
const input = {
  price: 50000,
  cost: 30000,
  quantity: 200,
  available: 10000000,
  fixed: 400000,
  certification: 100000,
  returns: 250,
  returnRate: 5,
  returnHandling: 5000,
  feePercent: 7,
  logistics: 3000,
  packaging: 1000,
};
const analyze = (changes: Partial<MarketingPlanInput> = {}) => analyzeFinance({...simple, ...changes});

test('ordinary sale is scored locally without any lookup or advertising budget', (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    throw Error('offline');
  });
  const f = analyzeFinance(input);
  assert.equal(f.version, 'KITS-STARTER-3.0');
  assert.deepEqual([f.fee, f.variable, f.contribution, f.unit], [3500, 37750, 12250, 9750]);
  assert.deepEqual(
    [f.revenue, f.purchase, f.selling, f.fixed, f.profit],
    [10000000, 6000000, 1550000, 500000, 1950000],
  );
  assert.equal(f.breakEven, marketingBreakEvenUnits(input, 0));
  assert.deepEqual([f.breakEven, f.firstProfit, f.remaining], [41, 41, 3500000]);
  assert.deepEqual(
    f.metrics.map((m) => [m.grade, m.score, m.weight]),
    [
      ['B', 66.75, 40],
      ['A', 89.625, 30],
      ['A', 82.5, 30],
    ],
  );
  assert.deepEqual([f.score, f.grade], [78, 'A']);
  for (const value of [0, 500000, 3000000]) {
    const scenario = adEconomics(input, {...initialScenario, mode: 'budget', value})!;
    assert.equal(scenario.result.totalProfit, f.profit - value);
    assert.deepEqual(analyzeFinance({...input, marketingBudget: value}), f);
  }
  assert.equal(fetch.mock.callCount(), 0);
});
test('profitability, reserves and break-even thresholds, interpolation and grades', () => {
  for (const [rate, points] of [
    [0, 0],
    [4, 16],
    [10, 40],
    [15, 50],
    [20, 60],
    [25, 67.5],
    [30, 75],
    [40, 90],
    [70, 95],
    [100, 100],
  ]) {
    const f = analyze({cost: 100 - rate});
    for (const i of [0, 2]) {
      assert.equal(f.metrics[i].score, points);
      assert.equal(f.metrics[i].grade, financeGrade(points));
    }
  }
  for (const [units, points] of [
    [0, 100],
    [20, 90],
    [30, 82.5],
    [40, 75],
    [60, 60],
    [80, 40],
    [90, 20],
    [100, 0],
    [101, 0],
  ]) {
    const f = analyze({fixed: units * 50});
    assert.deepEqual([f.breakEven, f.metrics[1].score, f.metrics[1].grade], [units, points, financeGrade(points)]);
  }
  assert.deepEqual([0, 39, 40, 59, 60, 74, 75, 89, 90, 100].map(financeGrade), [
    'D',
    'D',
    'C',
    'C',
    'B',
    'B',
    'A',
    'A',
    'S',
    'S',
  ]);
  assert.equal(analyze({cost: 0}).score, 100);
  assert.equal(analyze({cost: 90.01}).metrics[0].grade, 'D');
  assert.equal(analyze({cost: 99}).metrics[0].score, 4);
  assert.deepEqual(metricText(analyze({cost: 60.001}).metrics[0]), {points: '90 미만', ratio: '40% 미만'});
  assert.equal(metricText(analyze({quantity: 100000, fixed: 1000050}).metrics[1]).ratio, '20% 초과');
});
test('signed losses, zero contribution, unrecoverable fixed expenses and D override', () => {
  for (const cost of [100, 105]) {
    const f = analyze({cost});
    assert.deepEqual([f.contribution, f.profit], [100 - cost, (100 - cost) * 100]);
    assert.deepEqual(
      [f.breakEven, f.firstProfit, f.metrics[0].score, f.metrics[1].score, f.grade],
      [null, null, 0, 0, 'D'],
    );
  }
  for (const fixed of [5000, 5001]) {
    const f = analyze({fixed, available: 100000});
    assert.equal(f.breakEven, fixed === 5000 ? 100 : 101);
    assert.equal(f.firstProfit, null);
    assert.equal(f.grade, 'D');
    assert.equal(f.original, 'B');
    assert.match(f.explanation, /D/);
  }
  const f = analyze({fixed: 5001, available: 0});
  assert.equal(f.grade, 'D');
  assert.equal(f.risks.length, 2);
});
test('zero fixed expenses and exact break-even differ from the first profitable sale', () => {
  assert.deepEqual([analyze().breakEven, analyze().firstProfit], [0, 1]);
  const p = {...simple, cost: 99, feePercent: 0.9, fixed: 1};
  const f = analyzeFinance(p);
  assert.deepEqual([f.contribution, f.breakEven, f.firstProfit, f.profit], [0.1, 10, 11, 9]);
  assert.equal(saleScenario(f, p, 10).result, 0);
});
test('initial outlay includes both fixed costs, excludes selling costs and respects zero budget', () => {
  const f = analyze({available: 4000, fixed: 20, certification: 30, logistics: 5});
  assert.deepEqual([f.initial, f.remaining, f.shortfall, f.capacity], [5050, -1050, 1050, 79]);
  assert.deepEqual([f.metrics[2].score, f.original, f.grade], [0, 'B', 'C']);
  assert.match(f.explanation, /C/);
  assert.equal(f.advice[0].after, 79 * 45 - 50);
  const zero = analyze({available: 0, cost: 0});
  assert.deepEqual(
    [zero.metrics[2].rate, zero.metrics[2].score, zero.shortfall, zero.capacity],
    [null, 0, 0, null],
  );
  assert.equal(analyze({available: 0, cost: 0, fixed: 1}).capacity, 0);
  assert.equal(analyze({available: 0}).grade, 'C');
  const fractional = analyze({available: 0.3, quantity: 3, cost: 0.1});
  assert.deepEqual([fractional.remaining, fractional.capacity, fractional.shortfall], [0, 3, 0]);
  assert.equal(analyze({price: 3, cost: 2.1}).metrics[0].grade, 'A');
});
test('original return inputs take precedence and partial sales leave unsold inventory at cost', () => {
  const p = {...simple, returnRate: 70, returnHandling: 100, quantity: 7, fixed: 100};
  const f = analyzeFinance(p);
  assert.deepEqual([f.contribution, f.profit, f.grade], [-20, -240, 'D']);
  for (const [portion, sold] of [
    [0, 0],
    [25, 1],
    [50, 3],
    [75, 5],
    [100, 7],
  ]) {
    assert.deepEqual(saleScenario(f, p, portion), {
      sold,
      left: 7 - sold,
      stock: (7 - sold) * 50,
      result: -100 - 20 * sold,
    });
  }
});
test('recommendation is the lowest whole price that reaches the margin goal with new fees', () => {
  const f = analyzeFinance(input);
  assert.ok(f.advice.length > 0 && f.advice.length <= 3);
  const idea = f.advice.find((v) => v.price)!;
  const next = analyzeFinance({...input, price: idea.price!});
  assert.ok(next.netRate >= 20);
  assert.ok(analyzeFinance({...input, price: idea.price! - 1}).netRate < 20);
  assert.equal(idea.after, next.profit);
  assert.equal(idea.delta, next.profit - f.profit);
  assert.notEqual(f.fee, next.fee);
  assert.equal(analyzeFinance({...input, price: 30000}).grade, 'D');
  assert.ok(!analyze({feePercent: 100}).advice.some((i) => i.price));
});
test('three versions coexist in the shared account limit with unchanged snapshots and PDFs', async () => {
  const finance = analyzeFinance(input);
  const base = {
    name: '가습기',
    months: 0,
    quantity: input.quantity,
    sales: finance.revenue,
    costs: finance.revenue - finance.profit,
    profit: finance.profit,
    margin: finance.unit,
    marketing: 0,
    breakEven: finance.breakEven,
    priority: finance.message,
    action: finance.advice[0].title,
    examples: false,
  };
  const op = analyzeOpportunity(input, initialScenario, emptyMarket(base.name), null);
  const entry = analyzeEntry(input, base.name, {status: 'unlinked'});
  const list = [{finance, financeAd: initialScenario}, {opportunity: op}, {entry}].map((evidence) =>
    completeReport(base, input, {}, 'other', [], evidence),
  );
  const saved = await decodeDiagnoses(await encodeDiagnoses([...list, list[0]]));
  assert.deepEqual(saved, JSON.parse(JSON.stringify(list)));
  assert.deepEqual(
    [saved[0].starter?.finance?.version, saved[1].starter?.opportunity?.version, saved[2].starter?.entry?.version],
    ['KITS-STARTER-3.0', 'KITS-OP-1.0', 'KITS-MARKET-2.0'],
  );
  assert.doesNotMatch(JSON.stringify(saved[0]), /검색량|키워드|네이버|시장 수요|자료 미연결/);
  const font = gunzipSync(readFileSync('public/fonts/Pretendard-Regular.ttf.gz'));
  for (const item of saved) {
    const pdf = await diagnosisPdf(item, font);
    assert.equal(pdf.type, 'application/pdf');
    assert.equal(await pdf.slice(0, 5).text(), '%PDF-');
  }
});
