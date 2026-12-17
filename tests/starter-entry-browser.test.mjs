import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join} from 'node:path';

const {KITS_PLAYWRIGHT_PATH: pw, KITS_STARTER_TEST_URL: base, KITS_STARTER_ARTIFACTS: out} = process.env;
test(
  'STARTER 3 local export: offline inputs, financial scenarios, PDF and snapshot handoff',
  {skip: !pw || !base, timeout: 120000},
  async (t) => {
    assert.equal(new URL(base).hostname, '127.0.0.1');
    const browser = await createRequire(import.meta.url)(pw).chromium.launch({
      executablePath: process.env.KITS_CHROME_PATH,
      headless: true,
    });
    t.after(() => browser.close());
    const ctx = await browser.newContext({viewport: {width: 1280, height: 920}, reducedMotion: 'reduce'});
    const page = await ctx.newPage();
    page.setDefaultTimeout(9000);
    const errors = [],
      marketRequests = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (req) => {
      if (/\/api\/(starter-market|keywords)|search\.shopping\.naver|openapi\.naver/.test(req.url()))
        marketRequests.push(req.url());
    });
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === new URL(base).origin ? r.continue() : r.abort(),
    );
    const url = new URL('/tools/starter/', base).href;
    const click = (name) => page.getByRole('button', {name, exact: true}).first().click();
    const input = async (fields) => {
      for (const [field, v] of Object.entries(fields)) {
        const el = page.locator('#mp-' + field);
        await el.focus();
        await el.fill(String(v));
      }
    };
    const score = () => page.locator('.sf-ring b').innerText();
    const grade = () => page.locator('.sf-ring strong').innerText();
    const text = (selector) => page.locator(selector).first().innerText();
    const capture = async (name) => {
      await page.evaluate(() => document.fonts.ready);
      for (const width of [360, 390, 768, 1280]) {
        await page.setViewportSize({width, height: 920});
        const excess = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(excess < 2, name + ' overflow ' + width + ': ' + excess);
        if (out && [390, 1280].includes(width)) {
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.screenshot({
            path: join(out, name + '-' + width + '.png'),
            fullPage: true,
            animations: 'disabled',
          });
        }
      }
    };
    await page.goto(url);
    await page.waitForLoadState('networkidle');
    await ctx.setOffline(true);
    await input({name: '가습기', available: 10000000, price: 50000, cost: 30000, quantity: 200});
    await click('다음: 추가 비용');
    await page.locator('#mp-packaging').waitFor();
    await click('예상 수익 확인');
    assert.match(await text('#mp-form-error'), /입력/);
    assert.equal(await page.locator('#mp-feePercent').inputValue(), '');
    await input({
      packaging: 1000,
      logistics: 3000,
      feePercent: 7,
      returnRate: 5,
      creativeCost: 400000,
      certification: 100000,
    });
    await click('예상 수익 확인');
    assert.match(await text('#mp-form-error'), /처리비/);
    await input({returnHandling: 5000});
    await click('예상 수익 확인');
    assert.match(await text('.op-overview'), /1,950,000/);
    await click('결과 보기');
    await page.locator('.sf-ring').waitFor();
    assert.doesNotMatch(await text('.sf-report'), /네이버|경쟁사|시장 자료|판단 보류|가상 데이터|시장 수요 점수/);
    assert.equal(await grade(), 'A');
    assert.equal(await score(), '78');
    assert.match(await text('.sf-break-title'), /41개/);
    assert.match(await text('.sf-funds'), /3,500,000/);
    await capture('finance');
    for (const frac of [25, 50, 75, 100]) {
      await click(frac + '%');
      assert.match(
        await text('.sf-scenario'),
        new RegExp((((200 * frac) / 100) * 12250 - 500000).toLocaleString('ko-KR') + '원'),
      );
    }
    const price = page.locator('.sf-price input');
    await price.fill('30000');
    assert.equal(await price.inputValue(), '30000');
    assert.equal(await grade(), 'D');
    assert.match(await text('.sf-hero-amount'), /-/);
    await price.fill('50000');
    assert.equal(await score(), '78');
    await page.locator('#op-scenario summary').click();
    await page.locator('#op-scenario select').selectOption('budget');
    await page.locator('#op-scenario [name=value]').fill('500000');
    await click('가정 적용');
    assert.match(await text('#op-scenario'), /1,450,000/);
    assert.equal(await score(), '78');
    await page.locator('#op-scenario summary').click();
    await click('예상 수익으로 돌아가기');
    await click('결과 보기');
    assert.equal(await score(), '78');
    assert.deepEqual(marketRequests, []);
    await ctx.setOffline(false);
    const waiting = page.waitForEvent('download', {timeout: 30000});
    await click('PDF 다운로드');
    const dl = await waiting;
    assert.equal(await dl.failure(), null);
    if (out) await dl.saveAs(join(out, 'finance.pdf'));
    await click('키츠노드와 상담하기');
    await click('상담 양식 닫기');
    await page.getByRole('link', {name: '진단서 저장하기'}).click();
    await page.waitForURL('**/store/login/**');
    const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('starter-transfer')));
    assert.equal(saved.record.starter.finance.version, 'KITS-STARTER-3.0');
    assert.equal(saved.record.starter.finance.score, 78);
    assert.equal(saved.record.breakEven, 41);
    assert.equal(saved.record.marketing, 0);
    assert.equal(saved.record.starter.entry, undefined);
    assert.doesNotMatch(JSON.stringify(saved.record), /시장 수요|네이버|자료 미연결/);
    await page.goto(url);
    assert.equal(await score(), '78');
    await click('입력 조건 변경하기');
    await click('이전 단계');
    await input({available: 0});
    await click('다음: 추가 비용');
    await input({returnRate: 0, certification: 0, creativeCost: 0, packaging: 0, logistics: 0, feePercent: 0});
    await click('예상 수익 확인');
    await click('결과 보기');
    assert.equal(await grade(), 'C');
    assert.match(await text('.sf-funds'), /6,000,000원/);
    assert.match(await text('.sf-break-title'), /0개/);
    await price.fill('20000');
    assert.equal(await grade(), 'D');
    assert.match(await text('.sf-break-title'), /도달 불가/);
    await capture('loss');
    assert.deepEqual(marketRequests, []);
    assert.deepEqual(errors, []);
  },
);
test(
  'mobile touch flow: 0 won profit, loss cap, inventory and price change',
  {skip: !pw || !base, timeout: 45000},
  async (t) => {
    assert.equal(new URL(base).hostname, '127.0.0.1');
    const browser = await createRequire(import.meta.url)(pw).chromium.launch({
      executablePath: process.env.KITS_CHROME_PATH,
      headless: true,
    });
    t.after(() => browser.close());
    const ctx = await browser.newContext({
      viewport: {width: 375, height: 812},
      isMobile: true,
      hasTouch: true,
      reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(9000);
    const attempts = [];
    page.on('pageerror', (err) => attempts.push(err.message));
    await page.route('**/*', (r) => {
      const url = new URL(r.request().url());
      if (url.pathname.includes('/api/') || url.hostname.includes('naver')) attempts.push(url.pathname);
      return url.origin === new URL(base).origin ? r.continue() : r.abort();
    });
    await page.goto(new URL('/tools/starter/', base).href, {waitUntil: 'networkidle'});
    await ctx.setOffline(true);
    const fill = async (fields) => {
      for (const [id, n] of Object.entries(fields)) await page.locator('#mp-' + id).fill(String(n));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    };
    const tap = (name) => page.getByRole('button', {name, exact: true}).first().tap();
    await fill({name: '휴대용 가습기', available: 10000000, price: 10000, cost: 5000, quantity: 100});
    await tap('다음: 추가 비용');
    await fill({packaging: 0, logistics: 0, feePercent: 0, returnRate: 0, creativeCost: 500000, certification: 0});
    assert.equal(await page.locator('#mp-returnHandling').count(), 0);
    await tap('예상 수익 확인');
    await tap('결과 보기');
    assert.equal(await page.locator('.sf-ring strong').innerText(), 'D');
    assert.equal(await page.locator('.sf-hero-amount').innerText(), '0원');
    assert.match(await page.locator('.sf-limit').innerText(), /계산점수 66점 \(B\).*D/);
    assert.match(await page.locator('.sf-break-title').innerText(), /100개.*이익 없음/s);
    await tap('50%');
    assert.match(await page.locator('.sf-scenario').innerText(), /-250,000원.*50개.*250,000원/s);
    await page.locator('.sf-price input').fill('15000');
    assert.match(await page.locator('.sf-break-title').innerText(), /50개.*51개/s);
    assert.equal(await page.locator('.sf-hero-amount').innerText(), '500,000원');
    assert.equal(await page.locator('.sf-scenario b').innerText(), '0원');
    await tap('개선안 보기');
    await page.locator('.sf-actions button').first().tap();
    assert.equal(await page.locator('.sf-hero-amount').innerText(), '666,700원');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(attempts, []);
  },
);

test(
  'STARTER fills only blank costs on request and retains editable examples through resume and report',
  {skip: !pw || !base, timeout: 60000},
  async (t) => {
    assert.equal(new URL(base).hostname, '127.0.0.1');
    const browser = await createRequire(import.meta.url)(pw).chromium.launch({
      executablePath: process.env.KITS_CHROME_PATH,
      headless: true,
    });
    t.after(() => browser.close());
    const page = await browser.newPage({viewport: {width: 1280, height: 900}, reducedMotion: 'reduce'});
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === new URL(base).origin ? r.continue() : r.abort(),
    );
    const field = (key) => page.locator('#mp-' + key);
    const fill = async (key, value) => {
      await field(key).focus();
      await field(key).fill(value);
    };
    const button = (name) => page.getByRole('button', {name, exact: true});
    const apply = button('참고값 넣기');
    const checkValues = async (values) => {
      for (const [key, value] of Object.entries(values))
        assert.equal((await field(key).inputValue()).replaceAll(',', ''), value, key);
    };
    await page.goto(new URL('/tools/starter/', base).href, {waitUntil: 'networkidle'});
    for (const [key, value] of Object.entries({
      name: '가습기', available: '10000000', price: '50000', cost: '30000', quantity: '200',
    })) await fill(key, value);
    await button('다음: 추가 비용').click();
    await apply.waitFor();
    assert.equal(await field('packaging').inputValue(), '');
    await apply.click();
    const defaults = {
      packaging: '1000', logistics: '3000', feePercent: '7', returnRate: '5',
      returnHandling: '5000', creativeCost: '0', certification: '0',
    };
    await checkValues(defaults);
    assert.equal(await page.locator('.sd-example-label').count(), 7);
    assert.ok(await apply.isDisabled());
    for (const width of [1280, 390, 360]) {
      await page.setViewportSize({width, height: 900});
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (out && width !== 360)
        await page.screenshot({path: join(out, 'examples-' + width + '.png'), fullPage: true, animations: 'disabled'});
    }
    await button('예상 수익 확인').click();
    assert.match(await page.locator('.op-overview').innerText(), /2,450,000원.*참고값/s);
    await button('결과 보기').click();
    assert.match(await page.locator('.sf-report header').innerText(), /참고값/);
    await button('입력 조건 변경하기').click();
    await fill('packaging', '0');
    await fill('logistics', '4220');
    await fill('feePercent', '');
    await fill('returnRate', '0');
    await apply.click();
    const edited = {packaging: '0', logistics: '4220', feePercent: '7', returnRate: '0'};
    await checkValues(edited);
    assert.equal(await field('returnHandling').count(), 0);
    assert.equal(await page.locator('.sd-example-label').count(), 3);
    await button('중간 저장').click();
    await page.reload();
    await button('이어서 진단하기').click();
    await checkValues(edited);
    assert.equal(await page.locator('.sd-example-label').count(), 3);
    await button('예상 수익 확인').click();
    await button('결과 보기').click();
    await page.getByRole('link', {name: '진단서 저장하기'}).click();
    await page.waitForURL('**/store/login/**');
    const {record} = await page.evaluate(() => JSON.parse(sessionStorage.getItem('starter-transfer')));
    assert.equal(record.examples, true);
    assert.deepEqual(record.starter.examples.sort(), ['certification','creativeCost','feePercent']);
    assert.equal(record.starter.input.returnHandling, 0);
    assert.deepEqual(errors, []);
  },
);
