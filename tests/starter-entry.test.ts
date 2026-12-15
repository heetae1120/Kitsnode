import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture, now, source} from './market-fixture.mjs';
import {inspect} from '../keyword-api/src/market-evidence.mjs';
import {selectSample, createMarketHandler} from '../keyword-api/api/starter-market.js';
import {
  aggregate,
  analyzeEntry,
  grade,
  priceScore,
  change,
  lookupSample,
  type Sample,
} from '../src/lib/starter-entry';
import {initialScenario, adEconomics} from '../src/lib/starter-opportunity';
import {encodeDiagnoses, decodeDiagnoses} from '../src/lib/diagnosis-storage';
import {completeReport} from '../src/lib/starter-document';

const input = {
  price: 50000,
  quantity: 200,
  cost: 30000,
  feePercent: 7,
  available: 10000000,
  logistics: 3000,
  packaging: 1000,
  returns: 250,
  fixed: 100000,
  certification: 100000,
};
const sample = (d: unknown = fixture()) => inspect(d, source, now).summary as Sample;
const analyze = (s = sample(), price = 50000) =>
  analyzeEntry({...input, price}, '가습기', {status: 'ready', sample: s});
test('missing market keeps profit first even if the default ad assumption loses money', () => {
  assert.ok(adEconomics(input, initialScenario)!.paidUnit < 0);
  const e = analyzeEntry(input, '가습기', {status: 'unlinked'});
  assert.equal(e.total, null);
  assert.equal(e.unit, 11250);
  assert.match(e.verdict, /판단 보류/);
  assert.ok(Object.values(e.scores).every((v) => v === null));
  assert.match(
    analyzeEntry({...input, cost: 41250}, '가습기', {status: 'ready', sample: sample()}).verdict,
    /이익이 남지/,
  );
  const a = analyze();
  for (const scenario of [
    initialScenario,
    {...initialScenario, mode: 'budget' as const, rate: 9, cpc: 100, value: 12000},
    {...initialScenario, value: 50},
  ]) {
    adEconomics(input, scenario);
    assert.deepEqual(analyze(), a);
  }
});
test('model boundaries, valid provisional subsets, percentile midranks and repricing', () => {
  const s = sample(),
    e = analyze(s);
  assert.deepEqual(e.scores, {demand: 95, competition: 65, brand: 50, review: 85, price: 87});
  assert.equal(e.grade, 'A');
  assert.deepEqual(
    [50000, 47900, 65000].map((price) => analyze(s, price).total),
    [76, 78, 64],
  );
  assert.equal(e.comparison?.averageProfit, 8460);
  assert.equal(analyze(s, 47900).unit, 9297);
  assert.equal(priceScore(1, 47000), 100);
  assert.equal(priceScore(47000, 47000), 100);
  assert.deepEqual([0, 39, 40, 59, 60, 74, 75, 89, 90, 100].map(grade), [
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
  assert.equal(aggregate({...e.scores, review: null}).state, '잠정 등급 · 4/5');
  assert.equal(aggregate({...e.scores, brand: null}).total, null);
  const d = fixture();
  d.peers[19].searches = 1000;
  assert.equal(sample(d).metrics.demand.pct, 97.5);
  d.peers[19].searches = 2500;
  assert.equal(analyze(sample(d)).scores.competition, null);
  d.peers[19].device = 'mobile';
  assert.equal(analyze(sample(d)).scores.demand, null);
  d.peers[19].device = 'pc';
  d.peers[19].keyword = '가 습 기';
  assert.equal(sample(d).metrics.demand.n, 19);
  d.peers[19].keyword = d.peers[0].keyword;
  assert.equal(sample(d).metrics.demand.n, 19);
  assert.equal(analyze(sample({...fixture(), products: [], results: 0})).scores.competition, null);
});
test('unique organic top 40, first appearance, brand normalization, identification, concentration', () => {
  const d = fixture();
  d.products[10].brand = '구-름';
  d.products.unshift({...d.products[0], rank: 100, brand: 'fake'});
  const s = sample(d);
  assert.equal(s.products, 40);
  assert.equal(s.brands, 10);
  assert.equal(s.concentration, 0.3);
  assert.equal(s.rivals[0].title, '가상 미니 가습기 1');
  assert.equal(s.rivals[0].hits, 4);
  const less = fixture();
  less.products.pop();
  assert.equal(analyze(sample(less)).scores.brand, null);
  const sparse = fixture();
  sparse.products.slice(0, 9).forEach((row) => (row.brand = '미상'));
  assert.equal(analyze(sample(sparse)).scores.brand, null);
  sparse.products[0].brand = '다른 브랜드';
  assert.notEqual(analyze(sample(sparse)).scores.brand, null);
  const focused = fixture();
  focused.products.slice(0, 30).forEach((row) => (row.brand = '한 곳'));
  assert.match(analyze(sample(focused)).verdict, /집중/);
});
test('review units, negative deltas, observation time, missing history and created reviews stay separate', () => {
  const d = fixture();
  const r = sample(d).rivals[0];
  assert.equal(r.week?.daily, 2);
  assert.equal(r.month?.daily, 3);
  d.products[0].history[0].reviews = 107;
  assert.equal(change(sample(d).rivals[0].week!.daily), '순감 1');
  d.products[1].history = [];
  d.products[2].history[0].id = 'another';
  d.products[3].history[0].unit = 'option';
  d.products[4].history[0].at = '2026-12-08T09:59:00+09:00';
  d.products[5].stable = false;
  Object.assign(d.products[6], {transferred: true});
  Object.assign(d.products[7], {merged: true});
  const s = sample(d);
  assert.equal(analyze(s).scores.review, null);
  assert.ok(s.rivals.slice(1, 8).every((v) => !v.week));
  assert.equal(s.rivals[1].total, 101);
  assert.equal(s.rivals[1].first, '2026-12-15');
  const created = fixture();
  created.reviewMethod = 'created';
  for (const row of created.products)
    Object.assign(row, {
      created: {
        complete: true,
        id: row.id,
        unit: row.unit,
        from: '2026-11-15T10:00:00+09:00',
        to: created.observedAt,
        timestamps: ['2026-12-10T15:02:00+09:00', '2026-11-20T15:00:00+09:00'],
      },
    });
  const c = sample(created);
  assert.equal(c.rivals[0].week?.delta, 1);
  assert.equal(c.rivals[0].month?.delta, 2);
  assert.equal(c.metrics.review.n, 0);
  for (const p of created.peers) p.reviewMethod = 'created';
  assert.equal(sample(created).metrics.review.n, 20);
});
test('only first eligible verified shopping ad, both pages, exact variant, no outlier removal', () => {
  const d = fixture(),
    a = d.ads[0];
  d.ads.push({...a, rank: 5, price: 1});
  for (const invalid of [
    {bid: 200},
    {channel: 'powerlink'},
    {verified: false},
    {kind: 'rental'},
    {conditional: true},
    {spec: '가열식'},
    {accessory: true},
    {session: 'another'},
    {bundle: true},
    {priceType: 'bid'},
  ])
    d.ads.push(Object.assign({...a, id: 'bad' + d.ads.length}, invalid));
  assert.equal(sample(d).ads?.count, 3);
  assert.equal(sample(d).ads?.low.price, 39000);
  d.ads[0].price = 100;
  assert.equal(sample(d).ads?.low.price, 100);
  d.checkedPages = [1];
  assert.equal(analyze(sample(d)).scores.price, null);
  d.ads = [];
  assert.equal(sample(d).organic?.count, 40);
  assert.equal(analyze(sample(d)).scores.price, null);
});
test('variant choice, device and fallback are scoped to live approvals', () => {
  const s = sample();
  const row = {cohort: 'a', summary: s, latest: s.observedAt};
  const alt = {cohort: 'b', summary: {...s, spec: '가열식 대용량'}, latest: s.observedAt};
  const rows = [row, alt];
  const choose = (q: string, key = '') => selectSample(rows, q, key, 'pc', now);
  assert.equal(choose('브랜드 가습기').status, 'choose');
  assert.equal(choose('미니 가습기').choice, 'a');
  assert.equal(choose('가습기 가열식').choice, 'b');
  assert.equal(choose('가습기 필터').status, 'missing');
  assert.equal(choose('가습기 6L').status, 'missing');
  const large = {...alt, summary: {...s, spec: '가열식 대용량 3.5L'}};
  assert.equal(selectSample([large], '가습기 3,500mL', '', 'pc', now).choice, 'b');
  const mobile = {...row, cohort: 'm', summary: {...s, device: 'mobile'}};
  assert.equal(selectSample([row, mobile], '가습기', '', 'mobile', now).choice, 'm');
  assert.equal(choose('가습기', 'b').sample?.spec, '가열식 대용량');
  assert.equal(selectSample([row], '가습기', '', 'pc', now + 31 * 86400000).status, 'expired');
  assert.ok(selectSample([{...row, latest: '2026-12-15T11:00:00+09:00'}], '가습기', '', 'pc', now).previous);
});
test('server rights gate, admin preview binding and public projection', async () => {
  const env = {
    SUPABASE_URL: 'https://mock.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test-key',
    SUPABASE_ANON_KEY: 'public-key',
    CONSULTATION_ADMIN_EMAILS: 'admin@example.org',
    STARTER_MARKET_SOURCES: JSON.stringify([source]),
  };
  let saved: Record<string, unknown> = {};
  const handler = createMarketHandler({
    clock: () => now,
    fetcher: async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).endsWith('/auth/v1/user'))
        return Response.json({id: 'admin', email: 'admin@example.org', email_confirmed_at: 'yes'});
      if (String(url).includes('rpc/starter_lookup'))
        return Response.json([{summary: saved.summary, cohort: saved.cohort, latest: saved.observed_at}]);
      saved = JSON.parse(String(init?.body));
      return Response.json([{id: 'saved'}]);
    },
  });
  const api = (body?: object, auth = true, settings = env) =>
    handler(
      new Request('https://mock/api/starter-market?keyword=humidifier', {
        method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined,
        headers: {'Content-Type': 'application/json', ...(auth ? {Authorization: 'Bearer test'} : {})},
      }),
      settings,
    );
  const data = fixture(),
    preview = {action: 'preview', data};
  assert.equal((await api(preview, false)).status, 401);
  assert.equal((await api(preview, true, {...env, CONSULTATION_ADMIN_EMAILS: ''})).status, 403);
  assert.equal((await api(preview, true, {...env, STARTER_MARKET_SOURCES: '[]'})).status, 503);
  assert.throws(() => inspect(data, {...source, scopes: ['research', 'display']}, now));
  assert.throws(() => inspect({...data, expiresAt: data.observedAt}, source, now));
  const {digest} = await (await api(preview)).json();
  const approval = {action: 'approve', data, digest};
  assert.equal((await api({...approval, data: {...data, version: 'tampered'}})).status, 409);
  assert.equal((await api(approval)).status, 201);
  const result = await (await api(undefined, false)).json();
  assert.equal(result.status, 'ready');
  assert.doesNotMatch(JSON.stringify(result), /private-|sku-|grant_hash|original|history|test-key/);
  assert.equal(result.sample.rivals[0].url, 'https://example.org/0');
  assert.equal(inspect(data, {...source, scopes: source.scopes.slice(0, 4)}, now).summary.rivals[0].url, null);
});
test('three full reports round-trip with no lookup or ad inputs', async () => {
  const entry = analyze();
  const doc = completeReport(
    {
      name: '가습기',
      months: 0,
      price: 50000,
      quantity: 200,
      sales: 10000000,
      costs: 7750000,
      profit: 2250000,
      margin: entry.unit,
      marketing: 2250000,
      breakEven: null,
      priority: entry.verdict,
      action: entry.action,
      examples: false,
    },
    input,
    {},
    'other',
    [],
    {entry},
  );
  const saved = await decodeDiagnoses(await encodeDiagnoses([doc, doc, doc]));
  assert.equal(saved.length, 3);
  assert.deepEqual(saved[0].starter?.entry, entry);
  assert.equal(saved[0].starter?.opportunity, undefined);
});

test('STARTER market requests never use keyword statistics or financial inputs', async (t) => {
  const signal = new AbortController().signal;
  const fetcher = t.mock.method(globalThis, 'fetch', async (url: URL) => {
    assert.equal(url.pathname, '/api/starter-market');
    assert.deepEqual([...url.searchParams.keys()], ['keyword', 'device']);
    return Response.json({status: 'unlinked'});
  });
  assert.deepEqual(await lookupSample('가습기', 'mobile', '', signal), {status: 'unlinked'});
  fetcher.mock.mockImplementation(async () => Response.json({status: 'ready', sample: {version: 'KITS-OP-1.0'}}));
  await assert.rejects(() => lookupSample('가습기', 'mobile', '', signal));
  fetcher.mock.mockImplementation(async () => Response.json({error: 'private'}, {status: 502}));
  await assert.rejects(() => lookupSample('가습기', 'mobile', '', signal));
});
