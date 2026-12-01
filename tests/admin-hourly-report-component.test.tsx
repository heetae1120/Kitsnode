import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HourlyPerformanceReport } from '../src/components/admin/hourly-performance-report';
import type { HourlyObservation } from '../src/lib/admin-hourly-report';

const date = '2026-11-30';
const rows: HourlyObservation[] = Array.from({ length: 24 }, (_, hour) => ({ date, hour, cost: 100, revenue: 200, conversionType: 'purchase' }));
const base = { advertiser: '합성 광고주', target: '합성 상품', since: date, until: date, source: '합성 자료', collectedAt: '2026-12-01T00:00:00Z', observations: rows };

test('renders a printable report with target, provenance and weighted hourly figures', () => {
  const html = renderToStaticMarkup(<HourlyPerformanceReport {...base}/>);
  assert.match(html, /합성 광고주/); assert.match(html, /합성 상품/); assert.match(html, /합성 자료/);
  assert.match(html, /2026-11-30 ~ 2026-11-30/); assert.match(html, /2026\. 12\. 1\./);
  assert.match(html, /24 \/ 24/); assert.match(html, /2,400원/); assert.match(html, /4,800원/); assert.match(html, /200%/);
  assert.match(html, /인쇄 \/ PDF로 저장/); assert.match(html, /반영이 지연될 수 있습니다/); assert.match(html, /@media print/);
});

test('shows missing and non-purchase conversion values as unknown', () => {
  const html = renderToStaticMarkup(<HourlyPerformanceReport {...base} collectedAt={null} observations={[{...rows[0], conversionType: 'all'}]}/>);
  assert.match(html, /수집된 시간대 1 \/ 24/); assert.match(html, /미확인/);
  assert.match(html, /<dt>광고비<\/dt><dd>—<\/dd>/); assert.match(html, /<dt>구매 ROAS<\/dt><dd>—<\/dd>/);
  assert.doesNotMatch(html, /<dt>구매 ROAS<\/dt><dd>0%<\/dd>/);
});
