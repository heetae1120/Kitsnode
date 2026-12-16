import {model} from './market-model.mjs';

const day = 86_400_000;
const count = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 1e12;
const positive = (n) => count(n) && n > 0;
const label = (v, max = 60) =>
  typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= max && !/[\p{C}]/u.test(v);
export const normalize = (v) =>
  typeof v === 'string'
    ? v
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, '')
    : '';
const knownBrand = (v) =>
  label(v) &&
  !['', '없음', '미상', '기타', '정보없음', '미확인', '브랜드없음', 'unknown', 'na', '무브랜드'].includes(
    normalize(v),
  );
export function kst(t) {
  if (typeof t !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+09:00$/.test(t)) return NaN;
  const ms = Date.parse(t);
  return Number.isFinite(ms) && new Date(ms + 9 * 3600000).toISOString().slice(0, 19) === t.slice(0, 19)
    ? ms
    : NaN;
}

export function permits(source, now) {
  return (
    source &&
    ['id', 'name', 'grant'].every((k) => label(source[k])) &&
    Array.isArray(source.scopes) &&
    ['research', 'display', 'storage', 'pdf'].every((scope) => source.scopes.includes(scope)) &&
    kst(source.from) <= now &&
    now < kst(source.until)
  );
}

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b),
    mid = Math.floor(sorted.length / 2);
  return (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
};
function distribution(rows) {
  if (!rows.length) return null;
  const prices = rows.map((r) => r.price);
  const extreme = (price) => {
    const {title, brand} = rows.find((r) => r.price === price);
    return {title, brand, price};
  };
  return {
    count: rows.length,
    low: extreme(Math.min(...prices)),
    high: extreme(Math.max(...prices)),
    average: prices.reduce((a, b) => a + b) / prices.length,
    median: median(prices),
  };
}
function percentile(value, peers) {
  const values = peers.filter((v) => Number.isFinite(v));
  const n = values.length;
  const pct =
    value === null || n < model.minPeers
      ? null
      : (100 * values.reduce((sum, x) => sum + (x < value ? 1 : x === value ? 0.5 : 0), 0)) / n;
  return {value, n, pct};
}

const context = ['source', 'category', 'device', 'sort', 'observedAt', 'method', 'days'];
const matches = (row, d, keys) => keys.every((k) => row[k] === d[k]);
const compatible = (row, d) => context.every((k) => !(k in row) || row[k] === d[k]);
function productURL(value, source) {
  try {
    const u = new URL(value);
    if (
      source.scopes.includes('links') &&
      Array.isArray(source.hosts) &&
      source.hosts.includes(u.hostname) &&
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      u.href.length <= 240
    )
      return u.href;
  } catch {
    /* Links are optional. */
  }
  return null;
}

function products(d, source, ad, skip) {
  const rows = ad ? d.ads : d.products;
  const result = [],
    seen = new Set(),
    positions = new Set();
  const sorted = [...rows].sort((a, b) => (ad ? a?.page - b?.page : 0) || a?.rank - b?.rank);
  for (const row of sorted) {
    if (!row || typeof row !== 'object' || !label(row.id, 100) || !positive(row.rank) || !label(row.title, 120)) {
      skip('상품 식별자·이름·순위 오류');
      continue;
    }
    if (
      !compatible(row, d) ||
      ('keyword' in row && row.keyword !== d.keyword) ||
      !matches(row, d, ['family', 'spec']) ||
      row.kind !== 'standard' ||
      row.priceType !== 'sale' ||
      !positive(row.price) ||
      'bid' in row ||
      'cpc' in row ||
      ['conditional', 'rental', 'bundle', 'accessory', 'consumable'].some((k) => row[k])
    ) {
      skip('동급 단품·무조건 판매가 기준 불일치');
      continue;
    }
    if (
      ad
        ? row.channel !== 'naver-shopping-ad' ||
          row.verified !== true ||
          ![1, 2].includes(row.page) ||
          row.session !== d.session
        : row.channel !== 'organic'
    ) {
      skip('노출 유형·광고 표시·페이지 확인 실패');
      continue;
    }
    if (seen.has(row.id)) {
      skip('중복 상품 ID');
      continue;
    }
    const position = (ad ? row.page : 0) + ':' + row.rank;
    if (positions.has(position)) {
      skip('중복 노출 위치');
      continue;
    }
    positions.add(position);
    seen.add(row.id);
    if (!ad && result.length >= model.products) {
      skip('상위 40개 밖');
      continue;
    }
    result.push({...row, brand: knownBrand(row.brand) ? row.brand : null, url: productURL(row.url, source)});
  }
  return result;
}

// Historical observations belong to one licensed snapshot, never to another upload.
function representative(row, d, source, skip) {
  const {brand, title, url, price} = row,
    end = kst(d.observedAt);
  const total = count(row.reviews) ? row.reviews : null;
  const times = new Map();
  if (label(row.unit) && row.stable === true && !row.merged && !row.transferred && !row.optionsChanged) {
    for (const h of Array.isArray(row.history) ? row.history : []) {
      const at = kst(h?.at);
      if (
        !h ||
        h.id !== row.id ||
        h.unit !== row.unit ||
        h.source !== d.source ||
        h.device !== d.device ||
        !(at < end && at >= kst(source.from)) ||
        (end - at) % day ||
        !count(h.reviews) ||
        h.stable !== true ||
        h.transferred ||
        h.optionsChanged ||
        h.merged
      ) {
        skip('리뷰 이력의 상품·시각·집계 단위 불일치');
        continue;
      }
      if (times.has(at)) {
        times.set(at, null);
        skip('중복 이력 시각');
        continue;
      }
      times.set(at, h.reviews);
    }
  }
  function period(days) {
    const start = end - days * day;
    let delta;
    if (d.reviewMethod === 'net') {
      if (total === null || !count(times.get(start))) return null;
      delta = total - times.get(start);
    } else {
      const c = row.created;
      if (
        row.stable !== true ||
        row.merged ||
        row.transferred ||
        row.optionsChanged ||
        !label(row.unit) ||
        !c ||
        typeof c !== 'object' ||
        !compatible(c, d) ||
        c.id !== row.id ||
        c.unit !== row.unit ||
        c.complete !== true ||
        c.to !== d.observedAt ||
        !(kst(c.from) <= start && kst(c.from) >= kst(source.from)) ||
        !Array.isArray(c.timestamps) ||
        c.timestamps.some((t) => !(kst(t) > kst(c.from) && kst(t) <= end))
      )
        return null;
      delta = c.timestamps.filter((t) => kst(t) > start).length;
    }
    return {delta, daily: delta / days};
  }
  const first = Math.min(end, ...times.keys());
  return {
    brand,
    title,
    url,
    price,
    total,
    first: new Date(first + 9 * 3600000).toISOString().slice(0, 10),
    week: period(7),
    month: period(30),
  };
}

export function inspect(d, source, now) {
  if (!permits(source, now) || d?.source !== source.id)
    throw Error('서버에서 시장조사·표시·저장·PDF 권한을 확인할 수 없습니다.');
  if (
    !['reference', 'keyword', 'category', 'family', 'spec', 'sort', 'method', 'version'].every((k) =>
      label(d[k]),
    ) ||
    !normalize(d.keyword) ||
    !normalize(d.family) ||
    !normalize(d.spec) ||
    !['pc', 'mobile'].includes(d.device) ||
    d.days !== 30 ||
    !['net', 'created'].includes(d.reviewMethod) ||
    !['aliases', 'products', 'ads', 'peers'].every((k) => Array.isArray(d[k])) ||
    d.aliases.length > 20 ||
    d.aliases.some((v) => !label(v) || !normalize(v)) ||
    ![d.searches, d.results].every((n) => n === null || count(n))
  )
    throw Error('출처 기록, 대표어, 표본 조건 또는 집계값을 확인하세요.');
  if (!(
    kst(d.observedAt) <= now &&
    kst(d.observedAt) >= kst(source.from) &&
    now < kst(d.expiresAt) &&
    kst(d.expiresAt) <= kst(source.until)
  ))
    throw Error('관측일·만료일과 허가 기간을 확인하세요. KST 기준입니다.');
  const excluded = new Map();
  const skip = (why) => excluded.set(why, (excluded.get(why) || 0) + 1);
  const organic = products(d, source, false, skip),
    ads = products(d, source, true, skip);
  if (!organic.length && !ads.length && d.searches === null && d.results === null)
    throw Error('표시 가능한 유효 자료가 없습니다.');
  if (d.results !== null && d.results < organic.length) throw Error('전체 결과 수가 동급 표본 수보다 작습니다.');
  const groups = new Map();
  const mostReviewed = new Map();
  let identified = 0;
  for (const row of organic) {
    if (!row.brand) continue;
    identified++;
    const key = normalize(row.brand);
    if (!groups.has(key)) groups.set(key, {hits: 0, row});
    groups.get(key).hits++;
    // A different SKU may have the most reviews. Keep the first exposure for the score.
    if (
      !row.merged &&
      !row.transferred &&
      !row.optionsChanged &&
      count(row.reviews) &&
      row.reviews > (mostReviewed.get(key)?.reviews ?? -1)
    ) {
      mostReviewed.set(key, row);
    }
  }
  const observations = new Map();
  function readProduct(row) {
    if (!observations.has(row.id)) observations.set(row.id, representative(row, d, source, skip));
    return observations.get(row.id);
  }
  const reviewLeaders = [...mostReviewed.values()]
    .sort((a, b) => b.reviews - a.reviews || a.rank - b.rank)
    .slice(0, model.representatives)
    .map(readProduct);
  const sorted = [...groups.values()].sort((a, b) => b.hits - a.hits);
  const concentration = identified ? sorted.slice(0, 3).reduce((n, g) => n + g.hits, 0) / identified : null;
  const rivals = sorted.slice(0, model.representatives).map((g) => ({...readProduct(g.row), hits: g.hits}));
  const reviews = rivals.flatMap((r) => (r.week ? [r.week.daily] : []));
  const peers = [],
    seen = new Set([d.keyword, ...d.aliases].map(normalize));
  for (const p of d.peers) {
    const key = normalize(p?.keyword);
    if (!key || !label(p.keyword) || !matches(p, d, context) || !count(p.searches) || !label(p.reference)) {
      skip('비교어의 출처·세부 분류·기간·관측 조건 불일치');
      continue;
    }
    if (seen.has(key)) {
      skip('대상 또는 중복 비교어');
      continue;
    }
    seen.add(key);
    peers.push(p);
  }
  const {searches, results} = d;
  const similar =
    searches === null
      ? []
      : peers.filter(
          (p) => p.searches >= searches * model.demandBand[0] && p.searches <= searches * model.demandBand[1],
        );
  const eligible = (n, id) => n === model.products && count(id) && id <= n && id >= n * model.coverage;
  const density = groups.size && searches !== null ? searches / groups.size : null;
  const metrics = {
    demand: percentile(
      searches,
      peers.map((p) => p.searches),
    ),
    competition: percentile(
      results && searches !== null ? searches / results : null,
      similar.map((p) => (positive(p.results) ? p.searches / p.results : null)),
    ),
    brand: percentile(
      eligible(organic.length, identified) ? density : null,
      similar.map((p) =>
        eligible(p.products, p.identified) && positive(p.brands) && p.brands <= p.identified
          ? p.searches / p.brands
          : null,
      ),
    ),
    review: percentile(
      reviews.length >= model.minReviews ? median(reviews) : null,
      peers.map((p) =>
        p.reviewMethod === d.reviewMethod &&
        p.reviewDays === 7 &&
        count(p.reviewN) &&
        p.reviewN >= model.minReviews &&
        p.reviewN <= model.representatives &&
        Number.isFinite(p.reviewMedian) &&
        (d.reviewMethod === 'net' || p.reviewMedian >= 0)
          ? p.reviewMedian
          : null,
      ),
    ),
  };
  const pages =
    label(d.session) && Array.isArray(d.checkedPages) && [1, 2].every((page) => d.checkedPages.includes(page));
  const summary = {
    version: model.version,
    source: source.name,
    keyword: d.keyword,
    category: d.category,
    family: d.family,
    spec: d.spec,
    device: d.device,
    sort: d.sort,
    method: d.method,
    observedAt: d.observedAt,
    expiresAt: d.expiresAt,
    sample: d.version,
    searches,
    results,
    registered: d.registered === true,
    products: organic.length,
    identified,
    brands: groups.size,
    density,
    concentration,
    reviewMethod: d.reviewMethod,
    rivals,
    reviewLeaders,
    metrics,
    organic: distribution(organic),
    pages,
    ads: distribution(ads),
  };
  return {
    summary,
    preview: {
      organic: organic.length,
      ads: ads.length,
      peers: peers.length,
      reviews: reviews.length,
      pages,
      excluded: Object.fromEntries(excluded),
    },
  };
}
