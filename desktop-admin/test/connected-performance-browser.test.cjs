'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createServer}=require('node:http'),{createRequire}=require('node:module'),{createHash}=require('node:crypto'),path=require('node:path'),fs=require('node:fs/promises');
const playwrightPath=process.env.KITS_PLAYWRIGHT_PATH;
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',otherSession='77777777-7777-4777-8777-777777777777',accountA='33333333-3333-4333-8333-333333333333',accountB='44444444-4444-4444-8444-444444444444';
const NOW=Date.parse('2026-12-02T03:00:00Z'),DAY=86400000;

test('actual desktop report preview preserves unknown values and fences delayed date, product, account, session and logout results',{skip:!playwrightPath,timeout:45000},async t=>{
 const {makeAdminHourlyReport}=await import('../../src/lib/admin-hourly-report.ts');
 const root=path.join(__dirname,'..'),compiled=await require('esbuild').build({entryPoints:[path.join(__dirname,'connected-performance-fixture.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',nodePaths:[path.join(root,'node_modules')],plugins:[require('../react-resolve.cjs')],alias:{'@':path.join(root,'..','src')}});
 const server=createServer(async(request,response)=>{
  if(request.url==='/fixture.js'){response.writeHead(200,{'content-type':'text/javascript'});response.end(compiled.outputFiles[0].text);return;}
  if(['/style.css','/autobid-product-settings-panel.css','/app.js'].includes(request.url)){response.writeHead(200,{'content-type':request.url.endsWith('.css')?'text/css':'text/javascript'});response.end(await fs.readFile(path.join(root,'ui',request.url.slice(1))));return;}
  if(request.url!=='/'){response.writeHead(404);response.end();return;}
  response.writeHead(200,{'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'"});response.end((await fs.readFile(path.join(root,'ui','index.html'),'utf8')).replace('src="request.bundle.js"','src="/fixture.js"'));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)}));
 const browser=await createRequire(__filename)(playwrightPath).chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1440,height:1100}});page.setDefaultTimeout(5000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(value=>{Date.now=()=>value;},NOW);
 let loggedIn=false,currentSession=sessionId,holdGenerate=false,holdSave=false,historyMissing=false,dailyExample=false,pendingGenerate,pendingSave,enteredGenerate,enteredSave,saveResult='cancelled',generateFailure=null;
 const calls={generate:[],save:[],status:0};
 const ready=extra=>({status:'ready',actorId,sessionId,...extra});
 const reportFor=input=>{
  const metrics=makeAdminHourlyReport({since:input.since,until:input.until,observations:historyMissing?[]:[{date:input.since,hour:0,cost:110,revenue:null,conversionType:'unknown'}]});
  const count=(Date.parse(input.until)-Date.parse(input.since))/DAY+1;
  const material={version:1,scope:{connectionId:input.connectionId,productId:input.productId,accountSuffix:input.connectionId===accountA?'0303':'0404',bindingFingerprint:'b'.repeat(64)},generatedAtMs:NOW,metrics,
   sources:Array.from({length:count},(_,i)=>{const date=new Date(Date.parse(input.since)+i*DAY).toISOString().slice(0,10);return historyMissing?{date,status:'unavailable',reason:'history_not_collected'}:{date,status:i?'no_data':'observed',observedAtMs:input.since<'2026-11-26'?Date.parse(input.since)+2*DAY:NOW,storage:input.since<'2026-11-26'?'history':'live',coverage:'unverified',currency:'KRW',vatIncluded:true,dataThroughMs:null,sourceTimes:{compTm:null,cycleBaseTm:null}};}),budgetEligible:false,coverage:'unverified',delivery:'manual_review',warnings:['provider_data_may_change','missing_values_are_unknown','purchase_revenue_requires_explicit_purchase_fields','history_available_since_collection_only']};
  if(dailyExample){const schema=require('../performance-report-schema.cjs');material.daily=schema.makeDailyPerformance(Array.from({length:count},(_,i)=>schema.makeDailyPerformanceRow({date:new Date(Date.parse(input.since)+i*DAY).toISOString().slice(0,10),status:i===1?'observed':'no_data',observedAtMs:NOW,impressions:500,clicks:10,cost:5000,conversions:2,conversionRevenue:60000})));}
  const report={...material,id:createHash('sha256').update(JSON.stringify(material)).digest('hex')};return ready({connectionId:input.connectionId,productId:input.productId,reportId:report.id,reportStatus:'partial',report});
 };
 await page.exposeFunction('fixtureCall',async(channel,input)=>{
  if(channel==='session:status'){calls.status++;return loggedIn?{status:'authenticated',actorId,sessionId:currentSession}:{status:'signed_out'};}
  if(channel==='session:login'){loggedIn=true;currentSession=sessionId;return {status:'authenticated',actorId,sessionId};}
  if(channel==='session:logout'){loggedIn=false;return {status:'signed_out',revocation:'confirmed'};}
  if(channel==='admin-accounts:list')return ready({items:[{scopeId:accountA,name:'합성 광고계정 A'},{scopeId:accountB,name:'합성 광고계정 B'}]});
  if(channel==='advertiser-request:read')return ready({scopeId:input.scopeId,preferences:null});
  if(channel==='product-drafts:read')return ready({connectionId:input.connectionId,productId:input.productId,loadId:'55555555-5555-4555-8555-555555555555',revision:0,settings:null});
  if(channel==='admin-catalog:read')return ready({connectionId:input.connectionId,items:input.action==='campaigns'?[{id:'cmp-shopping',name:'합성 캠페인',type:'SHOPPING'}]:input.action==='groups'?[{id:'grp-shopping',name:'합성 그룹',type:'SHOPPING'}]:[{id:'nad-a',name:'합성 상품 A',type:'SHOPPING_PRODUCT_AD'},{id:'nad-b',name:'합성 상품 B',type:'SHOPPING_PRODUCT_AD'}]});
  if(channel==='performance-reports:generate'){calls.generate.push(input);if(generateFailure)return {status:'unavailable',reason:generateFailure};if(holdGenerate){enteredGenerate?.();return new Promise(resolve=>{pendingGenerate=()=>resolve(reportFor(input));});}return reportFor(input);}
  if(channel==='performance-reports:save'){assert.deepEqual(Object.keys(input),['reportId']);calls.save.push(input);if(holdSave){enteredSave?.();return new Promise(resolve=>{pendingSave=()=>resolve({status:'saved'});});}return {status:saveResult};}
  throw Error('Unexpected synthetic fixture channel');
 });
 const origin=`http://127.0.0.1:${server.address().port}`;await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());await page.goto(origin);
 const login=async()=>{await page.getByLabel('프로그램 아이디',{exact:true}).fill('fixture@example.invalid');await page.getByLabel('프로그램 비밀번호',{exact:true}).fill('synthetic-only');await page.getByRole('button',{name:'로그인',exact:true}).click();await page.getByRole('button',{name:'로그아웃',exact:true}).waitFor();};
 const selectProduct=async(account=accountA,product='nad-a')=>{if(await page.getByLabel('설정 광고계정').inputValue()!==account)await page.getByLabel('설정 광고계정').selectOption(account);await page.getByLabel('쇼핑 캠페인').selectOption('cmp-shopping');await page.getByLabel('쇼핑 광고그룹').selectOption('grp-shopping');await page.getByLabel('쇼핑 상품').selectOption(product);await page.getByRole('heading',{name:'성과 보고서',exact:true}).waitFor().catch(async e=>{throw Error(e.message+'\n'+await page.locator('#autobid-workspace').innerText()+'\n'+errors.join('\n'));});};
 await login();await page.getByRole('button',{name:'자동입찰 설정',exact:true}).click();await selectProduct();
 const preview=page.locator('.performance-report-preview'),generate=async()=>{await page.getByLabel('집계 시간').selectOption('all');await page.getByRole('button',{name:'성과 보고서 만들기',exact:true}).click();};
 await page.getByLabel('보고서 시작일').fill('2026-12-01');await page.getByLabel('보고서 종료일').fill('2026-12-01');await generate();await preview.waitFor();
 assert.equal(await preview.locator('.hourly-observations tbody tr').count(),24);assert.match(await preview.locator('.hourly-observations tbody tr').nth(1).innerText(),/확인 불가/);assert.equal(await page.getByLabel('시간별 조회 날짜').inputValue(),'2026-12-01');assert.equal(calls.save.length,0);
 await page.getByRole('button',{name:'HTML 보고서 저장',exact:true}).click();await page.getByText('저장을 취소했습니다.',{exact:true}).waitFor();assert.equal(calls.save.length,1);saveResult='saved';await page.getByRole('button',{name:'HTML 보고서 저장',exact:true}).click();await page.getByText('HTML 보고서를 저장했습니다.',{exact:true}).waitFor();assert.equal(calls.save.length,2);
 const screenshot=path.join(root,'dist','verified','performance-report.png');await fs.mkdir(path.dirname(screenshot),{recursive:true});await page.screenshot({path:screenshot,fullPage:true});
 // Stored historical days can be selected, but each report remains a maximum of seven days.
 assert.equal(await page.getByLabel('보고서 시작일').getAttribute('min'),'2025-12-03');
 await page.getByLabel('보고서 시작일').fill('2026-01-01');await page.getByLabel('보고서 종료일').fill('2026-01-07');await generate();await preview.waitFor();assert.equal(await preview.locator('.hourly-observations tbody tr').count(),24);const generationCount=calls.generate.length;await page.getByLabel('시간별 조회 날짜').selectOption('2026-01-07');assert.match(await preview.locator('.hourly-coverage').innerText(),/2026-01-07.*0\/24/);assert.equal(await preview.locator('.hourly-observations tbody tr').count(),24);assert.equal(calls.generate.length,generationCount);await page.getByRole('button',{name:'이전 날짜 시간 실적',exact:true}).click();assert.equal(await page.getByLabel('시간별 조회 날짜').inputValue(),'2026-01-06');
 await preview.getByText('날짜별 수집 상태',{exact:true}).click();await preview.getByText(/2026-01-01 · 응답 관측 · 저장 자료/).waitFor();assert.equal(calls.generate.at(-1).since,'2026-01-01');
 await page.getByLabel('보고서 종료일').fill('2026-01-08');assert.equal(await page.getByRole('button',{name:'성과 보고서 만들기',exact:true}).isDisabled(),true);assert.equal(await preview.count(),0);
 await page.getByLabel('보고서 시작일').fill('2025-12-02');await page.getByLabel('보고서 종료일').fill('2025-12-02');assert.equal(await page.getByRole('button',{name:'성과 보고서 만들기',exact:true}).isDisabled(),true);
 await page.getByLabel('보고서 시작일').fill('2025-12-03');await page.getByLabel('보고서 종료일').fill('2025-12-03');historyMissing=true;await generate();await preview.waitFor();assert.equal(await preview.locator('.hourly-observations tbody tr').first().locator('td').nth(3).innerText(),'확인 불가');await preview.getByText('날짜별 수집 상태',{exact:true}).click();await preview.getByText('2025-12-03 · 저장된 자료 없음',{exact:true}).waitFor();historyMissing=false;
 dailyExample=true;historyMissing=true;await page.getByLabel('보고서 시작일').fill('2026-11-17');await page.getByLabel('보고서 종료일').fill('2026-11-19');await generate();await preview.waitFor();const dailyPanel=preview.getByRole('region',{name:'일별 광고 분석'});await dailyPanel.getByRole('heading',{name:'일별 광고 분석 · 선택 상품'}).waitFor();assert.equal(await dailyPanel.locator('tbody tr').count(),3);assert.equal(await dailyPanel.locator('tbody tr').nth(1).locator('td').nth(4).innerText(),'5,000');assert.match(await dailyPanel.innerText(),/기간 합계 확인 불가/);assert.doesNotMatch(await dailyPanel.innerText(),/확인 불가[원%]/);assert.match(await dailyPanel.innerText(),/전체 전환/);assert.equal(await preview.locator('details').first().getAttribute('open'),null);await page.screenshot({path:path.join(root,'dist','verified','historical-daily-performance.png'),fullPage:true});dailyExample=false;historyMissing=false;
 // The same validated data has distinct analysis and client-report presentations.
 const callsBeforeViewSwitch=calls.generate.length;
 await page.getByRole('button',{name:'분석 보기',exact:true}).click();
 await page.getByRole('heading',{name:'광고 지표',exact:true}).waitFor();
 assert.equal(await preview.getByRole('region',{name:'운영 피드백',exact:true}).count(),0);
 assert.equal(await preview.getByRole('region',{name:'광고 성과 그래프',exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'HTML 보고서 저장',exact:true}).count(),0);
 assert.equal(await dailyPanel.locator('tbody tr').count(),3);
 await page.getByRole('button',{name:'보고서 보기',exact:true}).click();
 await preview.getByRole('heading',{name:'광고 성과 보고서',exact:true}).waitFor();
 await preview.getByRole('region',{name:'성과 요약',exact:true}).waitFor();
 await preview.getByRole('region',{name:'운영 피드백',exact:true}).waitFor();
 assert.equal(await preview.locator('.client-report-charts svg').count(),6);assert.equal(await preview.locator('.client-report-metric-insights').getByText('최저',{exact:true}).count()>0,true);
 assert.equal(calls.generate.length,callsBeforeViewSwitch);
 assert.equal(await page.getByLabel('보고서 시작일').inputValue(),'2026-11-17');
 await page.screenshot({path:path.join(root,'dist','verified','client-report-presentation.png'),fullPage:true});
 // A failed generation is retryable after editing the period; no busy/key state sticks.
 generateFailure='rate_limited';await page.getByLabel('보고서 시작일').fill('2026-11-18');await page.getByLabel('보고서 종료일').fill('2026-11-18');await generate();await page.getByText('네이버 조회 요청이 많습니다. 잠시 후 다시 분석해 주세요.',{exact:true}).waitFor();assert.equal(await preview.count(),0);
 generateFailure=null;await page.getByLabel('보고서 종료일').fill('2026-11-19');await generate();await preview.waitFor();assert.equal(calls.generate.at(-1).until,'2026-11-19');
 await page.getByLabel('보고서 시작일').fill('2026-12-01');await page.getByLabel('보고서 종료일').fill('2026-12-01');await generate();await preview.waitFor();
 await page.getByLabel('보고서 시작일').fill('2026-11-30');assert.equal(await preview.count(),0);assert.equal(await page.getByRole('button',{name:'HTML 보고서 저장',exact:true}).count(),0);
 // A changed date invalidates a generation that has not returned yet.
 holdGenerate=true;let entered=new Promise(resolve=>{enteredGenerate=resolve;});await generate();await entered;await page.getByLabel('보고서 시작일').fill('2026-11-29');pendingGenerate();assert.equal(await preview.count(),0);
 // Product switch while a previous response is still pending.
 entered=new Promise(resolve=>{enteredGenerate=resolve;});await generate();await entered;await page.getByLabel('쇼핑 상품').selectOption('nad-b');pendingGenerate();await page.getByText('합성 상품 B · 선택한 상품 1개의 성과입니다. 최근 365일 안에서 최대 7일을 선택하세요.',{exact:true}).waitFor();assert.equal(await preview.count(),0);
 // Account switch also unmounts the old target proof immediately.
 entered=new Promise(resolve=>{enteredGenerate=resolve;});await generate();await entered;await page.getByLabel('설정 광고계정').selectOption(accountB);pendingGenerate();await selectProduct(accountB);assert.equal(await preview.count(),0);
 // Changed session identity after provider response cannot publish its report.
 entered=new Promise(resolve=>{enteredGenerate=resolve;});await generate();await entered;currentSession=otherSession;pendingGenerate();await page.getByText('보고서를 확인하지 못했습니다. 로그인 상태와 조회 기간을 확인해 주세요.',{exact:true}).waitFor();assert.equal(await preview.count(),0);currentSession=sessionId;
 // Logout removes the whole product report while a generation is pending.
 entered=new Promise(resolve=>{enteredGenerate=resolve;});await generate();await entered;await page.getByRole('button',{name:'로그아웃',exact:true}).click();pendingGenerate();await page.getByText('광고주를 연결한 후 상품을 선택하세요.').waitFor();assert.equal(await page.getByRole('heading',{name:'성과 보고서',exact:true}).count(),0);
 // A date edit cancels the UI result of an already pending explicit save.
 holdGenerate=false;await login();await selectProduct();await generate();await preview.waitFor();holdSave=true;const saving=new Promise(resolve=>{enteredSave=resolve;});await page.getByRole('button',{name:'HTML 보고서 저장',exact:true}).click();await saving;await page.getByLabel('보고서 시작일').fill('2026-11-27');pendingSave();await page.getByRole('button',{name:'성과 보고서 만들기',exact:true}).waitFor();assert.equal(await preview.count(),0);assert.equal(await page.getByText('HTML 보고서를 저장했습니다.',{exact:true}).count(),0);
 assert.deepEqual(errors,[]);assert.equal(await page.locator('iframe').count(),0);assert.equal(calls.generate.length>=6,true);assert.equal(calls.status>calls.generate.length,true);
});
