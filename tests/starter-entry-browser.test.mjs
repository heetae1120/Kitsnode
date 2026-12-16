import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {fixture, now, source} from './market-fixture.mjs';
import {createMarketHandler} from '../keyword-api/api/starter-market.js';
import {approveCatalog, previewCatalog} from '../keyword-api/src/reviewed-catalog.mjs';

// Run against the local export with the same optional Playwright setup as the other browser tests.
const {KITS_PLAYWRIGHT_PATH: pw, KITS_STARTER_TEST_URL: base, KITS_STARTER_ARTIFACTS: artifacts} = process.env;
test(
  'STARTER export keeps the example separate and persists only the seller snapshot',
  {skip: !pw || !base, timeout: 120000},
  async (t) => {
    assert.equal(new URL(base).hostname, '127.0.0.1');
    const {chromium} = createRequire(import.meta.url)(pw);
    const browser = await chromium.launch({executablePath: process.env.KITS_CHROME_PATH, headless: true});
    t.after(() => browser.close());
    const page = await browser.newPage({viewport: {width: 1280, height: 900}, reducedMotion: 'reduce'});
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const records = [fixture()];
    const {confirmation} = previewCatalog(records, [source], now);
    const env = {
      ALLOWED_ORIGINS: new URL(base).origin,
      STARTER_MARKET_SOURCES: JSON.stringify([source]),
      STARTER_MARKET_CATALOG: approveCatalog(records, [source], now, confirmation),
    };
    const handler = createMarketHandler({clock: () => now});
    let connected = false;
    let queries = 0;
    await page.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.pathname === '/api/starter-market') {
        queries++;
        const response = await handler(
          new Request(url, {headers: {origin: new URL(base).origin}}),
          connected ? env : {ALLOWED_ORIGINS: env.ALLOWED_ORIGINS},
        );
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: await response.text(),
        });
      }
      if (url.origin === new URL(base).origin) return route.continue();
      return route.abort();
    });
    const button = (name) => page.getByRole('button', {name, exact: true}).first();
    const click = (name) => button(name).click();
    const amount = () => page.locator('.me-pricing input').inputValue();
    const checkSizes = async (name) => {
      for (const width of [360, 390, 768, 1280]) {
        await page.setViewportSize({width, height: 900});
        await page.evaluate(() => document.fonts.ready);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(overflow <= 1, name + ' ' + width + 'px overflow ' + overflow);
        if (artifacts && [390, 1280].includes(width)) {
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.screenshot({
            path: join(artifacts, name + '-' + width + '.png'),
            fullPage: true,
            animations: 'disabled',
          });
        }
      }
    };
    const pdf = async (name) => {
      const waiting = page.waitForEvent('download', {timeout: 30000});
      await click('PDF 다운로드');
      const download = await waiting;
      assert.equal(await download.failure(), null);
      if (artifacts) await download.saveAs(join(artifacts, name + '.pdf'));
    };
    await page.goto(new URL('/tools/starter/', base).href);
    await page.locator('#mp-name').waitFor();
    await page.waitForLoadState('networkidle');
    for (const [id, value] of Object.entries({
      name: '가습기',
      available: '10000000',
      price: '10000',
      cost: '2000',
      quantity: '200',
    })) {
      await page.locator('#mp-' + id).fill(value);
    }
    for (const name of ['다음: 추가 비용', '참고값 적용', '진단 결과 보기', '결과 보기']) await click(name);
    await page
      .locator('.me-summary')
      .getByText(/승인된 시장 자료/)
      .waitFor();
    assert.match(await page.locator('.me-unit').innerText(), /3,050원/);
    assert.match(await page.locator('.me-floor').innerText(), /6,721원/);
    assert.equal(await page.locator('.me-grade').count(), 0);
    assert.equal(
      new URL(await page.locator('.me-shopping').getAttribute('href')).searchParams.get('query'),
      '가습기',
    );
    await checkSizes('seller');
    await pdf('seller');
    await click('예시 보기 · 가상 데이터');
    assert.equal(await page.locator('.me-grade b').innerText(), '76');
    assert.equal(await page.getByText('진단서 저장하기', {exact: true}).count(), 0);
    assert.equal(await button('PDF 다운로드').count(), 0);
    assert.equal(await button('중간 저장').isVisible(), false);
    await click('누적 리뷰 많은 순');
    assert.match(await page.locator('.me-table tbody tr').first().innerText(), /109건/);
    await click('브랜드 5개 더 보기');
    assert.equal(await page.locator('.me-table tbody tr').count(), 10);
    await click('접기');
    await checkSizes('example');
    await page.locator('.me-pricing input').fill('47900');
    await click('판매가 적용');
    assert.equal(await page.locator('.me-grade b').innerText(), '78');
    await click('내 진단으로 돌아가기');
    assert.equal(await amount(), '10,000');
    assert.equal(queries, 1);
    await page.locator('button.me-case-row').first().click();
    assert.equal(await amount(), '9,000');
    assert.match(await page.locator('.me-unit').innerText(), /2,120원/);
    await click('예상 수익으로 돌아가기');
    await click('결과 보기');
    assert.equal(await amount(), '9,000');
    connected = true;
    await click('재조회');
    await page.locator('.me-grade').waitFor();
    await click('30일');
    assert.match(await page.locator('.me-table tbody tr').first().innerText(), /\+90건/);
    await click('누적 리뷰 많은 순');
    assert.match(await page.locator('.me-table tbody tr').first().innerText(), /139건/);
    await pdf('fixture');
    await page.locator('.me-search input').fill('선풍기');
    await click('재조회');
    await page
      .locator('.me-summary')
      .getByText(/동급 상품 자료가 부족/)
      .waitFor();
    assert.equal(await page.locator('.me-table,.me-grade').count(), 0);
    await page.getByRole('link', {name: '진단서 저장하기'}).click();
    await page.waitForURL('**/store/login/**');
    const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('starter-transfer')));
    assert.equal(saved.record.starter.entry.price, 9000);
    assert.equal(saved.record.starter.entry.term, '선풍기');
    assert.equal(saved.record.starter.entry.pricing.minimum, 6721);
    assert.doesNotMatch(JSON.stringify(saved.record), /가상 데이터|가상 미니/);
    const before = queries;
    await page.goto(new URL('/tools/starter/', base).href);
    await page.locator('.me-summary').waitFor();
    assert.equal(await amount(), '9,000');
    assert.equal(await page.locator('.me-search input').inputValue(), '선풍기');
    assert.equal(queries, before);
    assert.deepEqual(errors, []);
  },
);
