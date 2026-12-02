'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {buildReportPresentation,renderDailyCharts,buildMetricInsights,renderMetricInsights,renderHourlyDay}=require('../report-presentation.cjs');
const {makeDailyPerformanceRow,makeDailyPerformance}=require('../performance-report-schema.cjs');
const {renderAutobidPerformanceReportHtml}=require('../report-html.cjs');
const {createNativePerformanceReportExport}=require('../performance-report-export.cjs');
const {report,rehash,now}=require('./performance-report-fixture.cjs');
const dailyRow=(date,overrides={})=>makeDailyPerformanceRow({date,status:'observed',observedAtMs:now,impressions:500,clicks:10,cost:5000,conversions:2,conversionRevenue:20000,...overrides});
const syntheticArtifact=html=>html.replace('<body>','<body><aside style="background:#fff2ce;color:#694300;border:2px solid #d89612;padding:14px 18px;margin-bottom:24px;font-size:16px;font-weight:800;text-align:center" aria-label="가상 데이터 안내">가상 데이터 · 실제 유니킴 실적 아님</aside>');
test('advertiser summary qualifies a partial observed subtotal and never treats missing days as zero or profit',()=>{
 const daily=makeDailyPerformance([dailyRow('2026-11-29',{status:'no_data'}),dailyRow('2026-11-30'),dailyRow('2026-12-01',{status:'no_data'})]);
 const result=buildReportPresentation(daily);assert.match(result.summary.join(' '),/3일 중 1일/);assert.match(result.summary.join(' '),/부분 합계.*5,000원/);assert.match(result.summary.join(' '),/전체 기간 합계가 아니며/);assert.match(result.limitations.join(' '),/순이익으로 해석하지 않습니다/);assert.equal(daily.total.cost,null);
 const chart=renderDailyCharts(daily);assert.equal((chart.match(/<svg\b/g)||[]).length,6);assert.match(chart,/동일한 원화 축/);assert.match(chart,/별도의 비율 축/);assert.match(chart,/data-date="2026-11-29" data-state="missing"/);assert.doesNotMatch(chart,/NaN|Infinity|<script|<foreignObject|(?:onload|href)=/i);
});
test('chart distinguishes observed zero and unavailable values and rejects unsafe labels',()=>{
 const daily=makeDailyPerformance([dailyRow('2026-12-01',{cost:0,conversionRevenue:0,clicks:0,conversions:0})]);
 const chart=renderDailyCharts(daily);assert.match(chart,/data-series="cost"[^>]*data-state="observed" data-value="0"/);assert.doesNotMatch(chart,/data-series="cost"[^>]*data-state="missing"/);
 const unknown=makeDailyPerformance([dailyRow('2026-12-01',{status:'unavailable',reason:'unavailable'})]);assert.match(buildReportPresentation(unknown).summary[0],/0원이었다는 뜻은 아닙니다/);assert.doesNotMatch(renderDailyCharts(unknown),/data-value="0"/);
 assert.throws(()=>renderDailyCharts({...daily,rows:[{...daily.rows[0],date:'<img src=x onerror=alert(1)>'}]}),/invalid_report_presentation/);
});
async function fullReport({tiedAmount}={}){
 const {makeAdminHourlyReport}=await import('../../src/lib/admin-hourly-report.ts');
 const value=report(),dates=Array.from({length:7},(_,i)=>new Date(Date.parse('2026-11-25')+i*86400000).toISOString().slice(0,10));
 value.metrics=makeAdminHourlyReport({since:dates[0],until:dates.at(-1),observations:dates.flatMap(date=>Array.from({length:24},(_,hour)=>({date,hour,cost:tiedAmount??100+hour*10,revenue:tiedAmount??(hour%6===0?500:0),conversionType:'purchase'})))});
 value.sources=dates.map(date=>({date,status:'observed',observedAtMs:now,storage:'history',source:'naver_searchad_stats',currency:'KRW',vatIncluded:true,coverage:'unverified',dataThroughMs:null,sourceTimes:{compTm:null,cycleBaseTm:null}}));
 value.warnings.push('history_available_since_collection_only');value.daily=makeDailyPerformance(dates.map((date,i)=>dailyRow(date,tiedAmount===undefined?{cost:5000+i*300,impressions:500+i*50,clicks:10+i,conversionRevenue:20000+i*1500}:{cost:tiedAmount,impressions:tiedAmount,clicks:tiedAmount,conversions:tiedAmount,conversionRevenue:tiedAmount})));
 return rehash(value);
}
test('seven-day advertiser report has self-contained graphs and narrative, fits export limits and saves the exact verified bytes',async t=>{
 const snapshot=await fullReport(),original=JSON.stringify(snapshot),html=renderAutobidPerformanceReportHtml(snapshot);
 assert.equal(JSON.stringify(snapshot),original);assert.ok(Buffer.byteLength(html)<196608,`seven-day HTML bytes: ${Buffer.byteLength(html)}`);assert.equal((html.match(/<svg\b/g)||[]).length,27);assert.match(html,/성과 요약/);assert.match(html,/운영 피드백과 다음 점검/);assert.match(html,/@page.*A4/);assert.match(html,/default-src 'none'/);assert.doesNotMatch(html,/<script|<iframe|<link|<img|<foreignObject/i);assert.match(html,/전체 전환 매출/);assert.match(html,/report-hourly-date/);
 const modified=structuredClone(snapshot);modified.daily.rows[0].cost=999;assert.throws(()=>renderAutobidPerformanceReportHtml(modified),/invalid_report/);
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'kits-advertiser-export-'));t.after(async()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-advertiser-export-/);await fs.rm(directory,{recursive:true,force:true});});
 const destination=path.join(directory,'report.html');let authorizations=0;
 const save=createNativePerformanceReportExport({enabled:true,ownerWindow:{},dialog:{showSaveDialog:async()=>({canceled:false,filePath:destination})}});
 assert.deepEqual(await save({html,reportId:snapshot.id,authorize:async()=>{authorizations++;return true;}}),{status:'saved'});assert.equal(authorizations,2);assert.equal(await fs.readFile(destination,'utf8'),html);
 const artifacts=path.join(__dirname,'..','dist','samples');await fs.mkdir(artifacts,{recursive:true});await fs.writeFile(path.join(artifacts,'advertiser-report-preview.html'),syntheticArtifact(html),'utf8');
});

test('seven days of tied hourly extrema and maximum supported values fit bounded HTML and JSON and export unchanged',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'kits-metric-size-'));t.after(async()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-metric-size-/);await fs.rm(directory,{recursive:true,force:true});});
 for(const tiedAmount of [100,Number.MAX_SAFE_INTEGER]){
  const snapshot=await fullReport({tiedAmount}),html=renderAutobidPerformanceReportHtml(snapshot),body=JSON.stringify({ok:true,status:'observed',report:snapshot,html});
  assert.ok(Buffer.byteLength(html)<196608,`HTML ${tiedAmount}: ${Buffer.byteLength(html)}`);assert.ok(Buffer.byteLength(body)<262144,`JSON ${tiedAmount}: ${Buffer.byteLength(body)}`);assert.equal((html.match(/<svg\b/g)||[]).length,27);assert.match(html,/외 21개/);assert.match(html,/조|100/);assert.doesNotMatch(html,/NaN|Infinity/);
  const destination=path.join(directory,`${tiedAmount}.html`);let checks=0;const save=createNativePerformanceReportExport({enabled:true,ownerWindow:{},dialog:{showSaveDialog:async()=>({canceled:false,filePath:destination})}});
  assert.deepEqual(await save({html,reportId:snapshot.id,authorize:async()=>{checks++;return true;}}),{status:'saved'});assert.equal(checks,2);assert.equal(await fs.readFile(destination,'utf8'),html);
 }
});
test('synthetic advertiser report renders daily and hourly graphs offline including print content',{skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:20000},async t=>{
 const playwright=require(process.env.KITS_PLAYWRIGHT_PATH),browser=await playwright.chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH||'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1080,height:1000}});await page.route('**/*',route=>route.abort());await page.setContent(syntheticArtifact(renderAutobidPerformanceReportHtml(await fullReport())));await page.getByText('가상 데이터 · 실제 유니킴 실적 아님',{exact:true}).waitFor();
 assert.equal(await page.getByRole('img').count(),27);assert.equal(await page.locator('svg [data-state="observed"]').count(),14);assert.equal(await page.locator('script,iframe').count(),0);assert.ok(await page.getByRole('heading',{name:'01 · 성과 요약'}).isVisible());
 const artifacts=path.join(__dirname,'..','dist','samples');await fs.mkdir(artifacts,{recursive:true});await page.screenshot({path:path.join(artifacts,'advertiser-report-preview.png'),fullPage:true});
 await page.locator('.report-line-chart').first().screenshot({path:path.join(artifacts,'daily-line-preview.png')});await page.locator('.report-metric-insights').screenshot({path:path.join(artifacts,'daily-metric-insights-preview.png')});await page.locator('.report-hourly-day').first().screenshot({path:path.join(artifacts,'hourly-day-preview.png')});
 await page.locator('.report-hourly-date').first().getByText(/시간별 성과 펼치기/).click();assert.equal(await page.locator('.hourly-observations').first().isVisible(),false);await page.emulateMedia({media:'print'});assert.equal(await page.locator('.hourly-observations').first().isVisible(),true);
});

test('ten daily insights distinguish simple means from aggregate ratios and include observed zero',()=>{
 const daily=makeDailyPerformance([dailyRow('2026-11-28',{impressions:100,clicks:10,cost:1000,conversions:1,conversionRevenue:2000}),dailyRow('2026-11-29',{impressions:1000,clicks:20,cost:1000,conversions:4,conversionRevenue:500}),dailyRow('2026-11-30',{status:'no_data'}),dailyRow('2026-12-01',{impressions:100,clicks:0,cost:200,conversions:0,conversionRevenue:0})]);
 const all=buildMetricInsights(daily);assert.equal(all.length,10);const by=key=>all.find(row=>row.key===key);
 assert.equal(by('ctr').mean,4);assert.equal(by('ctr').aggregate,2.5);assert.equal(by('ctr').validCount,3);assert.equal(by('ctr').expectedCount,4);assert.equal(by('clicks').min,0);assert.deepEqual(by('clicks').minDates,['2026-12-01']);assert.equal(by('cost').aggregate,2200);assert.equal(by('cpc').mean,75);assert.equal(by('cpc').validCount,2);assert.equal(by('cpc').aggregate,2200/30);assert.match(by('ctr').explanation,/최저 0%.*최고 10%.*단순평균 4%/);assert.match(by('cpc').explanation,/기간 합산비율/);
 const empty=buildMetricInsights(makeDailyPerformance([dailyRow('2026-12-01',{status:'no_data'})]));assert.ok(empty.every(row=>row.validCount===0&&row.mean===null&&row.aggregate===null));assert.match(renderMetricInsights(daily),/단순평균/);
});
test('line charts break at gaps and hourly rendering always contains exactly 24 original slots',()=>{
 const daily=makeDailyPerformance(Array.from({length:5},(_,i)=>dailyRow(`2026-11-${26+i}`,i===2?{status:'no_data'}:{})));const charts=renderDailyCharts(daily);assert.match(charts,/data-segment="0,1"/);assert.match(charts,/data-segment="3,4"/);assert.doesNotMatch(charts,/data-segment="[^"]*1,3/);
 const slots=[{date:'2026-12-01',hour:0,observed:true,cost:0,purchaseRevenue:0,roas:null},{date:'2026-12-01',hour:2,observed:true,cost:100,purchaseRevenue:200,roas:200}];const hourly=renderHourlyDay(slots,'2026-12-01');assert.equal((hourly.match(/<svg\b/g)||[]).length,3);assert.match(hourly,/hourly-statistics/);assert.match(hourly,/hourly-observations/);assert.match(hourly,/24시간 원본/);assert.match(hourly,/>미확인<\/td>/);assert.match(hourly,/>0<\/td>/);assert.doesNotMatch(hourly,/data-segment=/);assert.throws(()=>renderHourlyDay([...slots,slots[0]],'2026-12-01'),/invalid_report_presentation/);
});
