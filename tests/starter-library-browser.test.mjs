import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const pw = process.env.KITS_PLAYWRIGHT_PATH;
test(
  'STARTER account library: local save, reload all three model versions, enforce limit',
  {skip: !pw, timeout: 45000},
  async (t) => {
    // The actual library, compression and report components run with an in-memory account.
    const account = `
  const user={id:'local-owner',user_metadata:{}};
  const session={user};
  const listeners=new Set();
  const client={auth:{
    getUser:async()=>({data:{user}}),getSession:async()=>({data:{session}}),
    onAuthStateChange(fn){listeners.add(fn); fn('INITIAL_SESSION',session);
     return {data:{subscription:{unsubscribe(){listeners.delete(fn)}}}}},
    async updateUser({data}){user.user_metadata=data;
      for(const fn of listeners) fn('USER_UPDATED',session);
      return {data:{user}}}
  }};
  export const memberBrowserClient=()=>client;
 `;
    const app = `
  import {createRoot} from 'react-dom/client';
  import {DiagnosisDownload} from './src/components/diagnosis-download';
  import {memberBrowserClient} from '@/lib/member-browser-client';
  import {analyzeFinance} from './src/lib/starter-finance';
  import {analyzeEntry} from './src/lib/starter-entry';
  import {analyzeOpportunity,initialScenario} from './src/lib/starter-opportunity';
  import {emptyMarket} from './src/lib/starter-market';
  import {completeReport} from './src/lib/starter-document';
  const p={price:100,cost:50,quantity:100,available:10000,fixed:0,certification:0,returns:0,feePercent:0,logistics:0,packaging:0};
  const base={months:0,quantity:100,sales:10000,costs:5000,profit:5000,margin:50,marketing:0,breakEven:0,priority:'확인',action:'확인',examples:false};
  const report=(name,extra)=>completeReport({...base,name},p,{},'other',[],extra);
  const old=[report('버전1',{opportunity:analyzeOpportunity(p,initialScenario,emptyMarket('버전1'),null)}),
    report('버전2',{entry:analyzeEntry(p,'버전2',{status:'unlinked'})})];
  const root=createRoot(document.querySelector('main'));
  window.renderReport=(name)=>{const r=report(name,{finance:analyzeFinance(p),financeAd:initialScenario});
   root.render(<DiagnosisDownload key={name} snapshot={r} report={r}/>);};
  memberBrowserClient().auth.updateUser({data:{kitsnode_diagnoses:old}}).then(()=>window.renderReport('버전3'));
 `;
    const bundle = await build({
      stdin: {contents: app, resolveDir: process.cwd(), loader: 'tsx'},
      write: false,
      bundle: true,
      platform: 'browser',
      format: 'iife',
      jsx: 'automatic',
      loader: {'.css': 'empty'},
      define: {'process.env': '{}', 'process.env.NODE_ENV': '"production"'},
      plugins: [
        {
          name: 'local-member',
          setup(b) {
            b.onResolve({filter: /member-browser-client$/}, () => ({path: 'account', namespace: 'mock'}));
            b.onResolve({filter: new RegExp('^next/link$')}, () => ({path: 'link', namespace: 'mock'}));
            b.onLoad({filter: /.*/, namespace: 'mock'}, ({path}) => ({
              contents: path === 'account' ? account : 'export default function Link(){return null}',
            }));
          },
        },
      ],
    });
    const browser = await createRequire(import.meta.url)(pw).chromium.launch({
      headless: true,
      executablePath: process.env.KITS_CHROME_PATH,
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) =>
      r.request().url() === 'https://example.test/'
        ? r.fulfill({contentType: 'text/html', body: '<main></main>'})
        : r.abort(),
    );
    await page.goto('https://example.test/');
    await page.addScriptTag({content: bundle.outputFiles[0].text});
    const save = () => page.getByRole('button', {name: '진단서 저장하기', exact: true}).click();
    await save();
    await page.getByText(/진단서 저장 완료/).waitFor();
    await page.evaluate(() => window.renderReport('새 진단'));
    await page.locator('.sr-save summary').first().click();
    const rows = page.locator('.sr-library > section');
    await rows.nth(2).waitFor();
    assert.equal(await rows.count(), 3);
    for (const [name, version] of [
      ['버전3', 'KITS-STARTER-3.0'],
      ['버전2', 'KITS-MARKET-2.0'],
      ['버전1', 'KITS-OP-1.0'],
    ]) {
      await rows.filter({hasText: name}).getByRole('button', {name: '진단서 보기'}).click();
      const detail = page.locator('dialog[open]');
      await detail.waitFor();
      assert.ok((await detail.textContent()).includes(version));
      await detail.locator('button[data-diagnosis-back]').first().click();
    }
    await save();
    await page
      .getByRole('status')
      .filter({hasText: /최대 3개/})
      .waitFor();
    assert.equal(await rows.count(), 3);
    assert.deepEqual(errors, []);
  },
);
