/** Pure report calculations for one authorized advertiser target. No fetching or delivery. */
export type HourlyObservation = Readonly<{
  date: string;
  hour: number;
  cost: number | null;
  revenue: number | null;
  conversionType: 'purchase' | 'all' | 'unknown';
}>;

const dayMs = 86_400_000;
const validDate = (value: string) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const validMoney = (value: number | null) => value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER);
const key = (date: string, hour: number) => `${date}/${hour}`;
const roas = (cost: number | null, revenue: number | null) => {
  if (cost === null || cost <= 0 || revenue === null) return null;
  const value = revenue / cost * 100;
  return Number.isFinite(value) ? value : null;
};

/** All expected hours are represented. Missing observations never become zero. */
export function makeAdminHourlyReport({ since, until, observations }: { since: string; until: string; observations: readonly HourlyObservation[] }) {
  if (!validDate(since) || !validDate(until) || since > until || !Array.isArray(observations)) throw new Error('invalid_report');
  const first = Date.parse(`${since}T00:00:00Z`), last = Date.parse(`${until}T00:00:00Z`);
  const days = (last - first) / dayMs + 1;
  if (!Number.isInteger(days) || days > 93 || observations.length > days * 24) throw new Error('invalid_report');
  const bySlot = new Map<string, HourlyObservation>();
  for (const row of observations) {
    if (!row || !validDate(row.date) || row.date < since || row.date > until || !Number.isInteger(row.hour) || row.hour < 0 || row.hour > 23 || !validMoney(row.cost) || !validMoney(row.revenue) || !['purchase', 'all', 'unknown'].includes(row.conversionType)) throw new Error('invalid_observation');
    const slot = key(row.date, row.hour);
    if (bySlot.has(slot)) throw new Error('duplicate_observation');
    bySlot.set(slot, row);
  }
  const slots = Array.from({ length: days * 24 }, (_, i) => {
    const date = new Date(first + Math.floor(i / 24) * dayMs).toISOString().slice(0, 10), hour = i % 24;
    const row = bySlot.get(key(date, hour));
    const cost = row?.cost ?? null;
    // A generic conversion total can include cart or other non-purchase events.
    const purchaseRevenue = row?.conversionType === 'purchase' ? row.revenue : null;
    return { date, hour, observed: !!row, cost, purchaseRevenue, roas: roas(cost, purchaseRevenue) };
  });
  function summarize(items: typeof slots) {
    const sum = (field: 'cost' | 'purchaseRevenue') => {
      if (items.some(item => item[field] === null)) return null;
      const total = items.reduce((value, item) => value + item[field]!, 0);
      return Number.isFinite(total) && total <= Number.MAX_SAFE_INTEGER ? total : null;
    };
    const cost = sum('cost'), purchaseRevenue = sum('purchaseRevenue');
    return { expectedHours: items.length, observedHours: items.filter(item => item.observed).length, cost, purchaseRevenue, roas: roas(cost, purchaseRevenue) };
  }
  return { since, until, timezone: 'Asia/Seoul' as const, slots, total: summarize(slots), byHour: Array.from({ length: 24 }, (_, hour) => ({ hour, ...summarize(slots.filter(item => item.hour === hour)) })) };
}
