import { strict as assert } from 'node:assert';
import test from 'node:test';
import {
  breakEven, comparison, interpolateSpend, order, orderExample,
} from '../src/components/agency/order-example';

test('each advertised ROAS is compared with the result of the same 50,000 won sale', () => {
  for (let spend = 2000; spend <= order.maximum; spend += 10) {
    const result = orderExample(spend);
    assert.equal(result.roas, Math.round(5_000_000 / spend));
    assert.equal(result.margin, 50_000 - 35_000 - 7000 - spend);
    assert.equal(result.tone, spend === 8000 ? 'even' : spend > 8000 ? 'loss' : 'good');
  }
});

test('automatic comparison opens at a loss and includes break-even and the next scene’s target', () => {
  assert.equal(comparison[0].spend, order.initial);
  assert.equal(comparison[1].spend, breakEven);
  assert.equal(comparison[2].spend, breakEven - order.target);
  assert.deepEqual(comparison.map(({ spend }) => {
    const { roas, margin, outcome } = orderExample(spend);
    return [spend, roas, margin, outcome];
  }), [
    [10000, 500, -2000, '손해'],
    [8000, 625, 0, '본전'],
    [5000, 1000, 3000, '이익'],
    [14000, 357, -6000, '손해'],
  ]);
});

test('all transitions, including the loop, reach both stops without overshoot or invalid ROAS', () => {
  for (const [index, { spend, hold }] of comparison.entries()) {
    const next = comparison[(index + 1) % comparison.length].spend;
    assert.ok(hold >= 2000);
    assert.equal(interpolateSpend(spend, next, -0.05), spend);
    assert.equal(interpolateSpend(spend, next, 1.05), next);
    let previous: number = spend;
    for (let frame = 0; frame <= 100; frame++) {
      const value = interpolateSpend(spend, next, frame / 100);
      assert.ok((value - previous) * (next - spend) >= 0);
      assert.equal(value % 10, 0);
      assert.ok(value > 0 && value <= order.maximum);
      assert.equal(orderExample(value).margin + value, breakEven);
      previous = value;
    }
    assert.equal(previous, next);
  }
});
