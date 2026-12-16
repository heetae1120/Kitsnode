import {analyzeEntry, type Sample} from './starter-entry';

// Rendered only in the isolated, read-only walkthrough. No API or document creation.
export function exampleEntry(price: number) {
  const brands = ['구름', '솔바람', '푸른들', '이슬', '먼산', '새싹', '봄빛', '한강', '가을', '안개'];
  const rivals = brands.map((brand, i) => ({
    brand,
    title: '가상 미니 가습기 ' + (i + 1),
    url: null,
    price: 46000 + i * 100,
    hits: 4,
    total: 100 + i,
    first: i === 1 ? '2026-12-15' : '2026-11-15',
    week: i === 1 ? null : i === 0 ? {delta: -7, daily: -1} : {delta: 14, daily: 2},
    month: i === 1 ? null : {delta: 90, daily: 3},
  }));
  const sample: Sample = {
    version: 'KITS-MARKET-2.0',
    source: '가상 데이터',
    keyword: '가습기',
    category: '생활가전',
    family: '본품',
    spec: '초음파식 미니',
    device: 'pc',
    sort: '기본순',
    method: '예시',
    observedAt: '2026-12-15T10:00:00+09:00',
    expiresAt: '2026-12-31T00:00:00+09:00',
    sample: '예시',
    searches: 1000,
    results: 100,
    registered: false,
    products: 40,
    identified: 40,
    brands: 10,
    density: 100,
    concentration: 0.3,
    reviewMethod: 'net',
    rivals,
    reviewLeaders: [...rivals].reverse(),
    metrics: {
      demand: {n: 20, value: 1000, pct: 95},
      competition: {n: 20, value: 10, pct: 65},
      brand: {n: 20, value: 100, pct: 30},
      review: {n: 20, value: 2, pct: 85},
    },
    pages: true,
    organic: null,
    ads: {
      count: 3,
      low: {brand: '구름', title: '가상 미니 가습기 1', price: 39000},
      high: {brand: '푸른들', title: '가상 미니 가습기 3', price: 55000},
      median: 47000,
      average: 47000,
    },
  };
  return analyzeEntry(
    {
      price,
      cost: 30000,
      quantity: 200,
      available: 10000000,
      feePercent: 7,
      logistics: 3000,
      packaging: 1000,
      returns: 250,
      certification: 0,
      fixed: 0,
    },
    sample.keyword,
    {status: 'ready', sample},
  );
}
