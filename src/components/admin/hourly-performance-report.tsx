'use client';

import { makeAdminHourlyReport, type HourlyObservation } from '@/lib/admin-hourly-report';

type Props = {
  advertiser: string;
  target: string;
  since: string;
  until: string;
  source: string;
  collectedAt: string | null;
  observations: readonly HourlyObservation[];
};

const amount = (value: number | null, unit: string) => value === null ? '—' : `${new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 }).format(value)}${unit}`;
const label = (value: string) => value.trim() || '미확인';
const collected = (value: string | null) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) return '미확인';
  return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
};

/** A standalone, read-only report. The caller must authorize and bind its data. */
export function HourlyPerformanceReport({ advertiser, target, since, until, source, collectedAt, observations }: Props) {
  const report = makeAdminHourlyReport({ since, until, observations });
  return <section className="hourly-report" aria-labelledby="hourly-report-title">
    <style>{`@media print { .hourly-report__print { display:none !important; } .hourly-report table { width:100%; border-collapse:collapse; } .hourly-report tr { break-inside:avoid; } .hourly-report th, .hourly-report td { border:1px solid #888; padding:4px; } }`}</style>
    <header><h1 id="hourly-report-title">시간대별 광고 성과 보고서</h1>
      <button className="hourly-report__print" type="button" onClick={() => window.print()}>인쇄 / PDF로 저장</button>
    </header>
    <dl>
      <div><dt>광고주</dt><dd>{label(advertiser)}</dd></div>
      <div><dt>조회 대상</dt><dd>{label(target)}</dd></div>
      <div><dt>보고 기간</dt><dd>{since} ~ {until} (한국 시간)</dd></div>
      <div><dt>자료 출처</dt><dd>{label(source)}</dd></div>
      <div><dt>수집 시각</dt><dd>{collected(collectedAt)} {collected(collectedAt) !== '미확인' && '(한국 시간)'}</dd></div>
    </dl>
    <p>수집된 시간대 {report.total.observedHours} / {report.total.expectedHours}. 자료가 없거나 확인되지 않은 값은 —로 표시하며 0으로 계산하지 않습니다.</p>
    <p>전환 및 광고 통계는 반영이 지연될 수 있습니다. 구매 완료로 구분된 매출만 사용하며, 전환 귀속과 취소·반품 반영 여부는 자료 출처에서 확인해야 합니다.</p>
    <h2>기간 합계</h2>
    <dl><div><dt>광고비</dt><dd>{amount(report.total.cost, '원')}</dd></div><div><dt>구매전환 매출</dt><dd>{amount(report.total.purchaseRevenue, '원')}</dd></div><div><dt>구매 ROAS</dt><dd>{amount(report.total.roas, '%')}</dd></div></dl>
    <h2>시간대별 성과</h2>
    <p>같은 시간대의 날짜별 금액을 합산합니다. 모든 날짜의 해당 지표가 확인된 경우에만 합계와 ROAS를 표시합니다.</p>
    <table><caption>{since} ~ {until} · 한국 시간</caption><thead><tr><th scope="col">시간</th><th scope="col">수집된 시간대</th><th scope="col">광고비</th><th scope="col">구매전환 매출</th><th scope="col">구매 ROAS</th></tr></thead>
      <tbody>{report.byHour.map(row => <tr key={row.hour}><th scope="row">{String(row.hour).padStart(2, '0')}:00~{String(row.hour + 1).padStart(2, '0')}:00</th><td>{row.observedHours} / {row.expectedHours}</td><td>{amount(row.cost, '원')}</td><td>{amount(row.purchaseRevenue, '원')}</td><td>{amount(row.roas, '%')}</td></tr>)}</tbody>
    </table>
    <p>구매 ROAS = 구매전환 매출 ÷ 광고비 × 100. 광고비가 0이거나 매출·비용이 확인되지 않으면 ROAS를 표시하지 않습니다.</p>
  </section>;
}
