'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {buildReportPresentation,renderDailyCharts}=require('../report-presentation.cjs');
const {makeDailyPerformanceRow,makeDailyPerformance}=require('../performance-report-schema.cjs');
const {renderAutobidPerformanceReportHtml}=require('../report-html.cjs');
const {createNativePerformanceReportExport}=require('../performance-report-export.cjs');
const {report,rehash,now}=require('./performance-report-fixture.cjs');
const dailyRow=(date,overrides={})=>makeDailyPerformanceRow({date,status:'observed',observedAtMs:now,impressions:500,clicks:10,cost:5000,conversions:2,conversionRevenue:20000,...overrides});
const syntheticArtifact=html=>html.replace('<body>','<body><aside style="background:#fff2ce;color:#694300;border:2px solid #d89612;padding:14px 18px;margin-bottom:24px;font-size:16px;font-weight:800;text-align:center" aria-label="가상 데이터 안내">가상 데이터 · 실제 유니킴 실적 아님</aside>');
test('advertiser summary qualifies a partial observed subtotal and never treats missing days as zero or profit',()=>{
 const daily=makeDailyPerformance([dailyRow('2026-11-29',{status:'no_data'}),dailyRow('2026-11-30'),dailyRow('2026-12-01',{status:'no_data'})]);
 const result=buildReportPresentation(daily);assert.match(result.summary.join(' '),/3일 중 1일/);assert.match(result.summary.join(' '),/부분 합계.*5,000원/);assert.match(result.summary.join(' '),/전체 기간 합계가 아니며/);assert.match(result.limitations.join(' '),/순이익으로 해석하지 않습니다/);assert.equal(daily.total.cost,null);
 const chart=renderDailyCharts(daily);assert.equal((chart.match(/<svg\b/g)||[]).length,2);assert.match(chart,/동일한 원화 축/);assert.match(chart,/별도의 비율 축/);assert.match(chart,/data-date="2026-11-29" data-state="missing"/);assert.doesNotMatch(chart,/NaN|Infinity|<script|<foreignObject|(?:onload|href)=/i);
});
test('chart distinguishes observed zero and unavailable values and rejects unsafe labels',()=>{
 const daily=makeDailyPerformance([dailyRow('2026-12-01',{cost:0,conversionRevenue:0,clicks:0,conversions:0})]);
 const chart=renderDailyCharts(daily);assert.match(chart,/data-series="cost"[^>]*data-state="observed" data-value="0"/);assert.doesNotMatch(chart,/data-series="cost"[^>]*data-state="missing"/);
 const unknown=makeDailyPerformance([dailyRow('2026-12-01',{status:'unavailable',reason:'unavailable'})]);assert.match(buildReportPresentation(unknown).summary[0],/0원이었다는 뜻은 아닙니다/);assert.doesNotMatch(renderDailyCharts(unknown),/data-value="0"/);
 assert.throws(()=>renderDailyCharts({...daily,rows:[{...daily.rows[0],date:'<img src=x onerror=alert(1)>'}]}),/invalid_report_presentation/);
});
async function fullReport(){
 const {makeAdminHourlyReport}=await import('../../src/lib/admin-hourly-report.ts');
 const value=report(),dates=Array.from({length:7},(_,i)=>new Date(Date.parse('2026-11-25')+i*86400000).toISOString().slice(0,10));
 value.metrics=makeAdminHourlyReport({since:dates[0],until:dates.at(-1),observations:[]});
 value.sources=dates.map(date=>({date,status:'unavailable',reason:'history_not_collected'}));
 value.warnings.push('history_available_since_collection_only');value.daily=makeDailyPerformance(dates.map((date,i)=>dailyRow(date,{cost:5000+i*300,impressions:500+i*50,clicks:10+i,conversionRevenue:20000+i*1500})));
 return rehash(value);
}
test('seven-day advertiser report has self-contained graphs and narrative, fits export limits and saves the exact verified bytes',async t=>{
 const snapshot=await fullReport(),original=JSON.stringify(snapshot),html=renderAutobidPerformanceReportHtml(snapshot);
 assert.equal(JSON.stringify(snapshot),original);assert.ok(Buffer.byteLength(html)<131072);assert.equal((html.match(/<svg\b/g)||[]).length,2);assert.match(html,/성과 요약/);assert.match(html,/운영 피드백과 다음 점검/);assert.match(html,/@page.*A4/);assert.match(html,/default-src 'none'/);assert.doesNotMatch(html,/<script|<iframe|<link|<img|<foreignObject/i);assert.match(html,/전체 전환 매출/);
 const modified=structuredClone(snapshot);modified.daily.rows[0].cost=999;assert.throws(()=>renderAutobidPerformanceReportHtml(modified),/invalid_report/);
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'kits-advertiser-export-'));t.after(async()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-advertiser-export-/);await fs.rm(directory,{recursive:true,force:true});});
 const destination=path.join(directory,'report.html');let authorizations=0;
 const save=createNativePerformanceReportExport({enabled:true,ownerWindow:{},dialog:{showSaveDialog:async()=>({canceled:false,filePath:destination})}});
 assert.deepEqual(await save({html,reportId:snapshot.id,authorize:async()=>{authorizations++;return true;}}),{status:'saved'});assert.equal(authorizations,2);assert.equal(await fs.readFile(destination,'utf8'),html);
 const artifacts=path.join(__dirname,'..','dist','samples');await fs.mkdir(artifacts,{recursive:true});await fs.writeFile(path.join(artifacts,'advertiser-report-preview.html'),syntheticArtifact(html),'utf8');
});
test('synthetic advertiser report renders two readable SVG graphs offline',{skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:20000},async t=>{
 const playwright=require(process.env.KITS_PLAYWRIGHT_PATH),browser=await playwright.chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH||'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1080,height:1000}});await page.route('**/*',route=>route.abort());await page.setContent(syntheticArtifact(renderAutobidPerformanceReportHtml(await fullReport())));await page.getByText('가상 데이터 · 실제 유니킴 실적 아님',{exact:true}).waitFor();
 assert.equal(await page.getByRole('img').count(),2);assert.equal(await page.locator('svg [data-state="observed"]').count(),21);assert.equal(await page.locator('script,iframe').count(),0);assert.ok(await page.getByRole('heading',{name:'01 · 성과 요약'}).isVisible());
 const artifacts=path.join(__dirname,'..','dist','samples');await fs.mkdir(artifacts,{recursive:true});await page.screenshot({path:path.join(artifacts,'advertiser-report-preview.png'),fullPage:true});
});
