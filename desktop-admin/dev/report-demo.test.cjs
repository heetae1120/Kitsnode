'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises'),{createHash}=require('node:crypto');
const {pathToFileURL}=require('node:url'),{createReportDemoServer,watermark}=require('./report-demo.cjs');
const hash=text=>createHash('sha256').update(text).digest('hex');
const fixture=()=>import(pathToFileURL(path.join(__dirname,'report-fixtures.mjs')).href);
test('all synthetic scenarios conform to the real report schema without inventing hourly observations',async()=>{
 const f=await fixture(),schema=require('../performance-report-schema.cjs');
 for(const scenario of Object.keys(f.scenarios)){
  const p=await f.makeSyntheticPreview({scenario,hash}),input={connectionId:f.connectionId,productId:f.productId,since:'2026-11-17',until:'2026-11-23'};
  assert.equal(schema.validatePerformanceReport(p.report,input,p.reportStatus),true,scenario);assert.equal(p.report.metrics.total.observedHours,0);assert.ok(p.report.metrics.slots.every(r=>r.observed===false&&r.cost===null));
  if(scenario==='growth'){assert.equal(p.report.daily.total.observedDays,7);assert.ok(p.report.daily.total.clicks>0);}
  if(scenario==='zero_clicks'){assert.equal(p.report.daily.total.clicks,0);assert.equal(p.report.daily.total.cpc,null);assert.equal(p.report.daily.total.ctr,0);}
  if(scenario==='zero_conversions'){assert.equal(p.report.daily.total.conversions,0);assert.equal(p.report.daily.total.cpa,null);assert.equal(p.report.daily.total.roas,0);}
  if(scenario==='partial'){assert.equal(p.report.daily.total.observedDays,6);assert.equal(p.report.daily.total.cost,null);}
  if(scenario==='no_data'){assert.equal(p.report.daily.total.observedDays,0);assert.equal(p.report.daily.total.cost,null);}
 }
 assert.ok(require('../build.cjs').files.every(p=>!p.startsWith('dev/')));
});
test('editable CSV preserves zeros, rejects malformed input and recomputes weighted ratios',async()=>{
 const f=await fixture(),csv='날짜,노출,클릭,광고비,전체전환,전환매출\n2026-11-17,100,10,1000,2,5000\n2026-11-18,300,30,6000,0,0';
 const p=await f.makeSyntheticPreview({scenario:'custom',csv,since:'2026-11-17',until:'2026-11-18',hash});assert.equal(p.report.daily.total.ctr,10);assert.equal(p.report.daily.total.cpc,175);assert.equal(p.report.daily.total.roas,5000/7000*100);
 for(const csv of ['wrong header',f.defaultCsv+'\n2026-11-23,1,1,1,1,1','날짜,노출,클릭,광고비,전체전환,전환매출\n2026-11-17,<script>,1,1,1,1','날짜,노출,클릭,광고비,전체전환,전환매출\n2026-11-17,-1,1,1,1,1'])assert.throws(()=>f.parseCsv(csv));
 const missing=await f.makeSyntheticPreview({scenario:'custom',csv:'날짜,노출,클릭,광고비,전체전환,전환매출\n2026-11-17,100,0,0,-,-',since:'2026-11-17',until:'2026-11-17',hash});assert.equal(missing.report.daily.total.clicks,0);assert.equal(missing.report.daily.total.conversions,null);
});
test('loopback server is GET-only, rejects foreign hosts and exports only watermarked synthetic reports',async t=>{
 const demo=await createReportDemoServer({port:0,bundle:'/* isolated test */'});t.after(demo.close);
 const r=await fetch(demo.origin);assert.equal(r.status,200);assert.match(r.headers.get('content-security-policy'),/connect-src 'none'/);
 assert.equal((await fetch(demo.origin,{method:'POST',body:'data'})).status,405);const foreignStatus=await new Promise((resolve,reject)=>{require('node:http').get(demo.origin,{headers:{Host:'evil.invalid'}},r=>{r.resume();resolve(r.statusCode);}).on('error',reject);});assert.equal(foreignStatus,403);assert.equal((await fetch(demo.origin+'/server-secrets.clixml')).status,404);
 const f=await fixture(),preview=await f.makeSyntheticPreview({scenario:'growth',hash}),url=new URL('/report.html',demo.origin);
 for(const [k,v]of Object.entries({scenario:'growth',csv:f.defaultCsv,since:'2026-11-17',until:'2026-11-23',reportId:preview.reportId}))url.searchParams.set(k,v);
 const exported=await fetch(url),html=await exported.text();assert.equal(exported.status,200);assert.match(exported.headers.get('content-disposition'),/attachment/);assert.ok(html.includes(watermark));assert.match(html,/<title>가상 데이터/);assert.match(html,/role="note"/);
 url.searchParams.set('reportId','b'.repeat(64));assert.equal((await fetch(url)).status,400);
});
test('real report component handles all scenarios, view switching, editable CSV, retry and HTML download',{skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:45000},async t=>{
 const demo=await createReportDemoServer({port:0});t.after(demo.close);const browser=await require(process.env.KITS_PLAYWRIGHT_PATH).chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1360,height:1000}}),errors=[],external=[],methods=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{methods.push(r.method());if(new URL(r.url()).origin!==demo.origin)external.push(r.url());});await page.route('**/*',r=>new URL(r.request().url()).origin===demo.origin?r.continue():r.abort());await page.goto(demo.origin);
 await page.getByRole('note').getByText(/가상 데이터 전용/).waitFor();assert.equal(await page.locator('input[type=password]').count(),0);
 for(const scenario of ['growth','zero_clicks','zero_conversions','partial','no_data','retry']){
  await page.getByLabel('테스트 시나리오').selectOption(scenario);await page.getByRole('button',{name:'분석하기',exact:true}).click();
  if(scenario==='retry'){await page.getByRole('status').getByText('네이버 조회 요청이 많습니다. 잠시 후 다시 분석해 주세요.').waitFor();await page.getByRole('button',{name:'분석하기',exact:true}).click();}
  await page.getByRole('region',{name:'일별 광고 분석',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'HTML 보고서 저장',exact:true}).count(),0);
  if(scenario==='partial')await page.getByText('기간 합계 확인 불가 · 아래 자료가 확인된 날짜의 실적을 확인하세요.').waitFor();
  if(scenario==='no_data')assert.equal(await page.getByRole('region',{name:'일별 광고 분석',exact:true}).getByText('자료 없음',{exact:true}).count(),7);
 }
 await page.getByText('CSV로 임의값 입력',{exact:true}).click();await page.getByLabel('임의 광고 데이터 CSV').fill('날짜,노출,클릭,광고비,전체전환,전환매출\n2026-11-17,100,10,1000,2,5000');await page.getByRole('button',{name:'CSV 적용',exact:true}).click();await page.getByLabel('보고서 종료일').fill('2026-11-17');await page.getByRole('button',{name:'분석하기',exact:true}).click();await page.getByRole('region',{name:'일별 광고 분석',exact:true}).waitFor();await page.getByRole('button',{name:'광고주 보고서 화면',exact:true}).click();assert.equal(await page.locator('.client-report-charts svg').count(),2);
 const downloadReady=page.waitForEvent('download');await page.getByRole('button',{name:'HTML 보고서 저장',exact:true}).click();const download=await downloadReady,html=await fs.readFile(await download.path(),'utf8');assert.ok(html.includes(watermark));assert.match(html,/2026-11-17/);
 await page.screenshot({path:path.join(__dirname,'..','dist','local-synthetic-report-demo.png'),fullPage:true});await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.equal(await page.getByRole('note').isVisible(),true);
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.ok(methods.every(m=>m==='GET'));
});
