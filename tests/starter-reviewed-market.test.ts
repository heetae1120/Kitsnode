import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {fixture, now, source} from './market-fixture.mjs';
import {inspect} from '../keyword-api/src/market-evidence.mjs';
import {createMarketHandler} from '../keyword-api/api/starter-market.js';
import {previewCatalog, approveCatalog} from '../keyword-api/src/reviewed-catalog.mjs';
import {analyzeEntry, sellerPricing, shoppingReviewUrl} from '../src/lib/starter-entry';
import {exampleEntry} from '../src/lib/starter-entry-example';

const input = {
  price: 10000,
  cost: 2000,
  available: 10000000,
  quantity: 200,
  feePercent: 7,
  packaging: 1000,
  logistics: 3000,
  returns: 250,
  certification: 0,
  fixed: 0,
};
test('review leaders use the best-reviewed product per brand, including less exposed brands', () => {
  const data = fixture();
  Object.assign(data.products[39], {brand: '새 브랜드', reviews: 5000});
  Object.assign(data.products[10], {brand: '구 름', reviews: 2000});
  data.products[20].reviews = 2000;
  data.products[30].reviews = 200;
  const {reviewLeaders: leaders, rivals, metrics} = inspect(data, source, now).summary;
  assert.equal(leaders.length, 10);
  assert.equal(leaders[0].brand, '새 브랜드');
  assert.equal(leaders[0].total, 5000);
  assert.ok(!rivals.some((r) => r.brand === '새 브랜드'));
  assert.equal(leaders[1].url, 'https://example.org/10');
  assert.equal(leaders[1].total, 2000);
  assert.equal(leaders[1].week?.delta, 1904);
  assert.equal(leaders[1].month?.delta, 1980);
  assert.equal(leaders.filter((r) => r.brand.replaceAll(' ', '') === '구름').length, 1);
  assert.equal(rivals[0].total, 100);
  assert.equal(rivals[0].week?.daily, 2);
  assert.equal(metrics.review.value, 2);
});
test('partial samples can show cumulative reviews without generating a trend or leaking identifiers', () => {
  const data = fixture();
  const row = data.products[0];
  const product = (rank: number, fields: object) => ({
    ...row,
    id: 'private-' + rank,
    rank,
    brand: '브랜드' + rank,
    reviews: 10000,
    history: [],
    ...fields,
  });
  const products = [
    product(1, {reviews: 0}),
    product(2, {reviews: 114}),
    product(3, {brand: '미상'}),
    product(4, {merged: true}),
    product(5, {reviews: -1}),
    product(6, {spec: '필터'}),
    product(7, {id: 'private-2'}),
    product(8, {reviews: null}),
    product(9, {optionsChanged: true}),
    product(10, {transferred: true}),
  ];
  const {summary: s} = inspect(
    {...data, products, searches: null, results: null, peers: [], ads: []},
    {...source, scopes: source.scopes.slice(0, 4)},
    now,
  );
  assert.deepEqual(
    s.reviewLeaders.map((r) => r.total),
    [114, 0],
  );
  assert.equal(s.reviewLeaders[0].url, null);
  assert.equal(s.reviewLeaders[0].week, null);
  assert.equal(s.reviewLeaders[0].first, '2026-12-15');
  assert.equal(s.metrics.review.value, null);
  assert.equal(s.metrics.review.pct, null);
  assert.doesNotMatch(JSON.stringify(s), /private-|example.org|history/);
});

const catalog = (observations: object[]) => {
  const {confirmation} = previewCatalog(observations, [source], now);
  return approveCatalog(observations, [source], now, confirmation);
};
const localApi = (encoded: string, time = now) => {
  const handle = createMarketHandler({
    clock: () => time,
    fetcher: async () => {
      throw Error('no remote storage');
    },
  });
  return (search = 'keyword=가습기', env: Record<string, string | undefined> = {}, method = 'GET') =>
    handle(new Request('http://localhost/api/starter-market?' + search, {method}), {
      STARTER_MARKET_SOURCES: JSON.stringify([source]),
      STARTER_MARKET_CATALOG: encoded,
      ...env,
    });
};
test('offline approval is bound to the original, model and permissions, emits a projection only', async () => {
  const d = fixture();
  const {confirmation} = previewCatalog([d], [source], now);
  assert.throws(() => previewCatalog([d], [], now), /권한/);
  assert.throws(() => approveCatalog([{...d, reference: 'different'}], [source], now, confirmation), /다시 검수/);
  assert.throws(() => approveCatalog([d], [{...source, grant: 'new'}], now, confirmation), /다시 검수/);
  assert.throws(() => approveCatalog([d], [{...source, scopes: ['display']}], now, confirmation), /권한/);
  const encoded = catalog([d]);
  assert.doesNotMatch(gunzipSync(Buffer.from(encoded, 'base64')).toString(), /private-|sku-|history|비교어/);
  const api = localApi(encoded);
  const ready = await (await api('keyword=브랜드 미스트기')).json();
  assert.equal(ready.status, 'ready');
  assert.equal(ready.sample.reviewLeaders[0].total, 139);
  assert.doesNotMatch(JSON.stringify(ready), /private-|sku-|history|grant|original|비교어/);
  assert.equal((await (await api('keyword=가습기 필터')).json()).status, 'missing');
  assert.equal((await (await api('keyword=선풍기')).json()).status, 'missing');
  assert.equal((await api('original=1')).status, 503);
  assert.equal((await api('', {}, 'POST')).status, 503);
  for (const env of [
    {STARTER_MARKET_SOURCES: '[]'},
    {STARTER_MARKET_CATALOG: ''},
    {SUPABASE_URL: 'https://partial.supabase.co'},
  ]) {
    assert.equal((await (await api(undefined, env)).json()).status, 'unlinked');
  }
  assert.equal(
    (await (await api(undefined, {STARTER_MARKET_SOURCES: JSON.stringify([{...source, grant: 'new'}])})).json())
      .status,
    'missing',
  );
  assert.equal((await api(undefined, {STARTER_MARKET_CATALOG: 'bad'})).status, 502);
});
test('offline catalog selects latest valid evidence, handles expiration and revocation', async () => {
  const d = fixture(),
    newer = {...d, observedAt: '2026-12-15T11:00:00+09:00', version: 'v2', expiresAt: '2026-12-16T00:00:00+09:00'};
  for (const rows of [
    [d, newer],
    [newer, d],
  ]) {
    const encoded = catalog(rows);
    async function lookup(at: number) {
      return (await localApi(encoded, at)()).json();
    }
    const current = await lookup(now);
    assert.equal(current.sample.sample, 'v2');
    assert.equal(current.previous, false);
    const prev = await lookup(now + 86400000);
    assert.equal(prev.sample.sample, 'v1');
    assert.equal(prev.previous, true);
    assert.deepEqual(await lookup(Date.parse(d.expiresAt)), {status: 'expired'});
    assert.deepEqual(await lookup(Date.parse(source.until)), {status: 'unlinked'});
  }
});
test('unlinked entry uses only seller finances, whole-won floor and refundable costs', () => {
  const e = analyzeEntry(input, '가습기', {status: 'unlinked'});
  assert.equal(e.grade, null);
  assert.equal(e.unit, 3050);
  assert.equal(e.pricing.profit, 610000);
  assert.equal(e.pricing.minimum, 6721);
  assert.equal(e.pricing.rate, 30.5);
  assert.equal(e.pricing.cases[0].unit, 2120);
  assert.equal(sellerPricing({...input, feePercent: 100}).minimum, null);
  assert.equal(
    sellerPricing({
      ...input,
      feePercent: 0,
      returns: 0,
      returnRate: 5,
      returnHandling: 5000,
      certification: 5000,
      fixed: 10000,
    }).minimum,
    6325,
  );
  assert.equal(sellerPricing({...input, cost: 5050, returns: 250}).minimum, 10000);
  assert.equal(sellerPricing({...input, cost: 5050, returns: 250, fixed: 1, quantity: 1000000000}).minimum, 10001);
  assert.equal(sellerPricing({...input, price: 1}).cases.length, 1);
  assert.ok(sellerPricing({...input, price: 999999999999}).cases.every((r) => r.price <= 999999999999));
});
test('demo and Naver search are isolated from the real diagnosis', () => {
  const live = analyzeEntry(input, '가습기', {status: 'unlinked'});
  const demo = exampleEntry(50000);
  assert.equal(demo.sample?.source, '가상 데이터');
  assert.equal(demo.grade, 'A');
  assert.deepEqual([demo.total, exampleEntry(47900).total, exampleEntry(65000).total], [76, 78, 64]);
  assert.equal(live.total, null);
  assert.equal(live.sample, undefined);
  assert.equal(live.price, 10000);
  const url = new URL(shoppingReviewUrl(' 가습기 & 물통 #1 '));
  assert.equal(url.origin, 'https://search.shopping.naver.com');
  assert.deepEqual(Object.fromEntries(url.searchParams), {query: '가습기 & 물통 #1', sort: 'review'});
});
