import test from 'node:test';
import assert from 'node:assert/strict';
import { makeAdminHourlyReport, type HourlyObservation } from '../src/lib/admin-hourly-report';

const day = '2026-11-30';
const rows = (): HourlyObservation[] => Array.from({ length: 24 }, (_, hour) => ({ date: day, hour, cost: 100, revenue: 200, conversionType: 'purchase' }));
test('reports hourly and total ROAS from summed amounts, including measured zero', () => {
  const input = rows(); input[0] = { ...input[0], cost: 0, revenue: 0 }; input[1] = { ...input[1], cost: 200, revenue: 0 };
  const report = makeAdminHourlyReport({ since: day, until: day, observations: input });
  assert.equal(report.slots[0].roas, null);
  assert.equal(report.slots[1].roas, 0);
  assert.equal(report.total.cost, 2400);
  assert.equal(report.total.purchaseRevenue, 4400);
  assert.equal(report.total.roas, 4400 / 2400 * 100);
});
test('missing hours and unknown purchase conversion never become zero or a complete total', () => {
  const input = rows().slice(1); input[0] = { ...input[0], conversionType: 'all' };
  const report = makeAdminHourlyReport({ since: day, until: day, observations: input });
  assert.equal(report.slots[0].observed, false);
  assert.equal(report.slots[0].cost, null);
  assert.equal(report.slots[1].purchaseRevenue, null);
  assert.equal(report.slots[1].roas, null);
  assert.equal(report.total.observedHours, 23);
  assert.equal(report.total.cost, null);
  assert.equal(report.total.roas, null);
});
test('combines same hours across days only when all inputs are present', () => {
  const next = '2026-12-01'; const input = [...rows(), ...rows().map(r => ({ ...r, date: next, cost: 300, revenue: 300 }))];
  const report = makeAdminHourlyReport({ since: day, until: next, observations: input });
  assert.equal(report.byHour[4].cost, 400);
  assert.equal(report.byHour[4].purchaseRevenue, 500);
  assert.equal(report.byHour[4].roas, 125);
  const partial = makeAdminHourlyReport({ since: day, until: next, observations: input.filter(r => !(r.date === next && r.hour === 4)) });
  assert.equal(partial.byHour[4].cost, null);
  assert.equal(partial.byHour[4].roas, null);
});
test('rejects duplicate, invalid, out-of-period and non-finite values', () => {
  const input = rows();
  for (const observations of [[...input, input[0]], [{ ...input[0], date: '2026-11-31' }], [{ ...input[0], date: '2026-11-29' }], [{ ...input[0], cost: NaN }], [{ ...input[0], revenue: -1 }]]) {
    assert.throws(() => makeAdminHourlyReport({ since: day, until: day, observations }));
  }
});
