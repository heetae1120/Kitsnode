'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises'),{createServer}=require('node:http');
test('one-click keyword results, rank metrics, explicit choice, errors and late product responses',{skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:60000},async t=>{
 const desktop=path.join(__dirname,'..'),built=await require('esbuild').build({entryPoints:[path.join(__dirname,'keyword-performance-fixture.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',nodePaths:[path.join(desktop,'node_modules')],plugins:[require('../react-resolve.cjs')]});
 const css=(await Promise.all(['style.css','operations-flow.css'].map(name=>fs.readFile(path.join(desktop,'ui',name),'utf8')))).join('\n');
 const server=createServer((req,res)=>{res.setHeader('content-type',req.url==='/fixture.js'?'text/javascript':'text/html; charset=utf-8');res.end(req.url==='/fixture.js'?built.outputFiles[0].text:`<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}body{display:block;height:auto;overflow:auto;padding:20px;max-width:1100px;margin:auto}</style><div id="root"></div><script src="/fixture.js"></script></html>`);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
 const browser=await require(process.env.KITS_PLAYWRIGHT_PATH).chromium.launch({headless:true,...(process.env.KITS_CHROME_PATH?{executablePath:process.env.KITS_CHROME_PATH}:{})});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1166,height:900}});page.setDefaultTimeout(5000);
 const calls=[];let mode='success',release;const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'};
 await page.exposeFunction('keywordFixtureRead',async scope=>{calls.push(scope);if(mode==='pending')await new Promise(resolve=>release=resolve);if(mode==='error')return {status:'unavailable',reason:'timeout'};return {status:'ready',...identity,...scope,period:'last30days',observedAtMs:Date.now(),truncated:false,rows:mode==='empty'?[]:[{keyword:'리큐엠보조배터리',impressions:106,clicks:16,cost:5728,directConversionRate:25},{keyword:'미니보조배터리10000',impressions:141,clicks:0,cost:0,directConversionRate:null}]};});
 const origin=`http://127.0.0.1:${server.address().port}`;await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());await page.goto(origin);const panel=page.getByRole('region',{name:'키워드 실적'}),load=panel.getByRole('button',{name:'실적 불러오기',exact:true});assert.equal(calls.length,0);
 await load.click();await panel.getByRole('table').waitFor();const rows=panel.locator('tbody tr');assert.match(await rows.nth(0).innerText(),/1.*미니보조배터리10000/s);assert.match(await rows.nth(1).innerText(),/2.*106.*16.*5,728원.*25%/s);assert.match(await rows.nth(0).innerText(),/—/);assert.equal(await page.getByLabel('선택 키워드').innerText(),'기존 대표');
 await rows.nth(1).getByRole('button',{name:'대표로 선택'}).click();assert.equal(await page.getByLabel('선택 키워드').innerText(),'리큐엠보조배터리');assert.equal(calls.length,1);assert.match(await rows.nth(1).innerText(),/현재 대표.*저장 전/s);assert.equal(await rows.nth(1).getByRole('button',{name:'대표로 선택'}).count(),0);
 await fs.mkdir(path.join(desktop,'dist/verified'),{recursive:true});await panel.screenshot({path:path.join(desktop,'dist/verified/keyword-performance-desktop.png')});await page.setViewportSize({width:620,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);await panel.screenshot({path:path.join(desktop,'dist/verified/keyword-performance-narrow.png')});
 await page.getByRole('button',{name:'운영 상태 전환'}).click();assert.equal(await rows.nth(0).getByRole('button').isDisabled(),true);assert.equal(await load.isEnabled(),true);
 mode='empty';await load.click();await panel.getByText('최근 30일에 조회된 검색어 실적이 없습니다.').waitFor();mode='error';await load.click();await panel.getByText('조회가 지연됐습니다. 다시 불러와 주세요.').waitFor();assert.equal(await panel.getByRole('table').count(),0);
 mode='pending';await load.click();await page.getByRole('button',{name:'다른 상품',exact:true}).click();release();await page.waitForTimeout(100);assert.equal(await panel.getByRole('table').count(),0);assert.equal(await load.isEnabled(),true);

 const operations=await browser.newPage();
 operations.setDefaultTimeout(5000);
 const actions=[],preserved={keyword:'기존 제외',matchType:'PHRASE'};
 let newTerm,verifyRead=true;
 await operations.exposeFunction('keywordFixtureRead',async scope=>({
  status:'ready',...identity,...scope,period:'last30days',observedAtMs:Date.now(),truncated:false,
  rows:Array.from({length:12},(_,i)=>({keyword:'검색어'+i,impressions:200-i,clicks:i,cost:0,directConversionRate:null}))
 }));
 await operations.exposeFunction('keywordFixtureCross',async request=>{
  actions.push(request.action);
  const base={status:'ready',...identity,connectionId:request.connectionId,campaignId:request.campaignId};
  const plan={id:'fixture-plan',version:1,status:'review_required',groups:[{groupId:'grp-one',add:[{keyword:request.keyword,matchType:'EXACT'}],remove:[],preserve:[preserved]}]};
  if(request.action==='prepare_direct'){newTerm=request.keyword;return {...base,plan};}
  if(request.action==='confirm')return {...base,plan:{status:'confirmed'}};
  if(request.action==='apply')return {...base,applied:true,planId:request.planId,planVersion:request.planVersion,writeCount:1};
  assert.equal(request.action,'inspect');
  return {...base,inspection:{groups:[{groupId:'grp-one',productId:'nad-one',rows:[preserved,...(verifyRead?[{keyword:newTerm,matchType:'EXACT'}]:[])]}]}};
 });
 await operations.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 await operations.goto(origin+'/?operations');
 const operationRows=operations.locator('tbody tr');
 await operationRows.first().waitFor();
 assert.equal(await operationRows.count(),10);
 assert.match(await operationRows.first().innerText(),/검색어11/);
 assert.match(await operationRows.last().innerText(),/검색어2/);
 await operationRows.first().getByRole('button',{name:'삭제 요청'}).click();
 const commit=operations.getByRole('button',{name:'네이버애즈에 추가 확정'});
 await commit.waitFor();
 assert.deepEqual(actions,['prepare_direct']);
 await commit.click();
 await operations.getByText('반영 완료',{exact:true}).waitFor();
 assert.deepEqual(actions,['prepare_direct','confirm','apply','inspect']);
 assert.equal(await operations.getByText('기존 제외',{exact:true}).count(),1);
 verifyRead=false;
 await operations.getByRole('textbox',{name:'제외할 검색어'}).fill('확인 안 된 검색어');
 await operations.getByRole('button',{name:'변경 검토'}).click();
 await commit.click();
 await operations.getByText(/예상한 목록과 네이버 조회 결과가 다릅니다/).waitFor();
 assert.equal(await operations.getByText('반영 완료',{exact:true}).count(),1);
});
