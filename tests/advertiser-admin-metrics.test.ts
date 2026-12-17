import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { calculateCombinedRoas, calculateInventoryTurnover, calculatePeriodProfit, calculateRoas } from '../src/lib/advertiser-admin-metrics';

const ok = (value: number) => ({ status: 'available', value });
const unavailable = (reason: string) => ({ status: 'unavailable', reason });

test('ROAS uses attributed revenue and preserves missing, zero and invalid states', () => {
  assert.deepEqual(calculateRoas(40000, 10000), ok(400));
  assert.deepEqual(calculateRoas(0, 10000), ok(0));
  assert.deepEqual(calculateRoas(null, 10000), unavailable('missing'));
  assert.deepEqual(calculateRoas(40000, 0), unavailable('zero_denominator'));
  assert.deepEqual(calculateRoas(NaN, 0), unavailable('invalid'));
  assert.deepEqual(calculateRoas(-1, 10000), unavailable('invalid'));
});

test('combined ROAS weights spend and never hides missing rows', () => {
  assert.deepEqual(calculateCombinedRoas([{ purchaseRevenue: 100, adSpend: 10 }, { purchaseRevenue: 0, adSpend: 90 }]), ok(100));
  assert.deepEqual(calculateCombinedRoas([]), unavailable('missing'));
  assert.deepEqual(calculateCombinedRoas([{ purchaseRevenue: 100, adSpend: 10 }, { purchaseRevenue: null, adSpend: 20 }]), unavailable('missing'));
  assert.deepEqual(calculateCombinedRoas([{ purchaseRevenue: 10, adSpend: 10 }, { purchaseRevenue: -1, adSpend: 1 }]), unavailable('invalid'));
});

const period = { netSales: 100000, costOfGoods: 40000, adSpend: 10000, fees: 5000, shipping: 5000, otherCosts: 0, scopeVerified: true };
test('period ROI includes each expense once and preserves losses', () => {
  assert.deepEqual(calculatePeriodProfit(period), { profit: ok(40000), roi: ok(40000 / 60000 * 100) });
  assert.deepEqual(calculatePeriodProfit({ ...period, netSales: 30000 }), { profit: ok(-30000), roi: ok(-50) });
  assert.deepEqual(calculatePeriodProfit({ ...period, costOfGoods: null }).roi, unavailable('missing'));
  assert.deepEqual(calculatePeriodProfit({ ...period, scopeVerified: false }).roi, unavailable('incompatible_scope'));
  assert.deepEqual(calculatePeriodProfit({ netSales: 100, costOfGoods: 0, adSpend: 0, fees: 0, shipping: 0, otherCosts: 0, scopeVerified: true }), { profit: ok(100), roi: unavailable('zero_denominator') });
  assert.deepEqual(calculatePeriodProfit({ ...period, otherCosts: -1 }).roi, unavailable('invalid'));
});

test('inventory turnover uses average inventory cost and requires known inputs', () => {
  assert.deepEqual(calculateInventoryTurnover(120, 20, 40), ok(4));
  assert.deepEqual(calculateInventoryTurnover(0, 20, 40), ok(0));
  assert.deepEqual(calculateInventoryTurnover(120, null, 40), unavailable('missing'));
  assert.deepEqual(calculateInventoryTurnover(120, 0, 0), unavailable('zero_denominator'));
  assert.deepEqual(calculateInventoryTurnover(120, Infinity, 40), unavailable('invalid'));
});
