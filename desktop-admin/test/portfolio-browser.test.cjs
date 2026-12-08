'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createServer}=require('node:http'),path=require('node:path'),fs=require('node:fs/promises');
test('desktop keeps multiple registered products, dialogs, settings and reports within the selected advertiser',{skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:40000},async t=>{
 const root=path.join(__dirname,'..');
 const compiled=await require('esbuild').build({entryPoints:[path.join(__dirname,'portfolio-desktop-fixture.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',nodePaths:[path.join(root,'node_modules')],plugins:[require('../react-resolve.cjs')],alias:{'@':path.join(root,'..','src')}});
 const server=createServer(async(req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');res.end(compiled.outputFiles[0].text);return;}if(['/style.css','/app.js','/autobid-product-settings-panel.css','/operations-flow.css','/schedule-wheel.css','/operations-calendar.css'].includes(req.url)){res.setHeader('content-type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await fs.readFile(path.join(root,'ui',req.url.slice(1))));return;}res.setHeader('content-type','text/html; charset=utf-8');res.end((await fs.readFile(path.join(root,'ui/index.html'),'utf8')).replace('src="request.bundle.js"','src="/fixture.js"'));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
 const browser=await require(process.env.KITS_PLAYWRIGHT_PATH).chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1280,height:900}});page.setDefaultTimeout(7000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',a='33333333-3333-4333-8333-333333333333',b='44444444-4444-4444-8444-444444444444',calls=[];
 const settings={minBid:100,maxBid:500,maxChange:50,dailyBudget:10000,windows:[{day:0,startMinute:0,endMinute:1440,pcRank:2,mobileRank:3,maxBid:500}]};let loggedIn=false,hold=false,release,allowB=true;
 await page.exposeFunction('fixtureCall',async(channel,input)=>{
  calls.push(channel);if(channel==='session:login')loggedIn=true;if(channel==='session:logout'){loggedIn=false;return{status:'signed_out',revocation:'confirmed'};}
  if(channel.startsWith('session:'))return loggedIn?{status:'authenticated',actorId,sessionId}:{status:'signed_out'};
  const base={status:'ready',actorId,sessionId};
  if(channel==='admin-accounts:list')return {...base,items:[{scopeId:a,name:'가상 유니킴',adAccountId:'17636',customerId:'111'},{scopeId:b,name:'가상 다른 광고주',adAccountId:'21234',customerId:'222'}].filter(item=>allowB||item.scopeId!==b)};
  if(channel==='managed-connections:request'){
   const ready={...base,ok:true};
   if(input.action==='discover')return {...ready,items:[{adAccountId:'17636',customerId:'111',name:'가상 유니킴',role:'MASTER'},{adAccountId:'21234',customerId:'222',name:'가상 다른 광고주',role:'MASTER'}]};
   if(input.action==='review')return {...ready,review:{version:1,mode:input.mode,connectionId:input.connectionId,adAccountId:input.adAccountId,customerId:input.customerId,expiresAtMs:Date.now()+60000}};
   if(input.action==='apply')return {...ready,mode:input.review.mode,connectionId:input.review.connectionId,revision:2};
  }
  if(channel==='portfolio:list'){
   if(hold&&input.connectionId===a){hold=false;await new Promise(r=>release=r);}
   const name=input.connectionId===a?'유니킴':'다른계정';return {...base,connectionId:input.connectionId,items:[1,2].map(i=>({productId:`nad-${name==='유니킴'?'a':'b'}-${i}`,name:`${name} 품목 ${i}`,campaignName:'캠페인',groupName:'그룹',campaignId:'cmp-one',groupId:'grp-one',advertising:{state:'ON_AIR',reason:'ELIGIBLE',observedAtMs:Date.now()},currentBid:300,providerStatus:'ELIGIBLE',draft:settings,state:{running:true,inFlight:false,blockReason:'none',stopReason:null,spendWon:0,dailyBudgetWon:10000,observedAtMs:Date.now(),settings}})),unavailableProducts:[],coverage:'unverified',observedAtMs:Date.now()};
  }
  if(channel==='admin-catalog:read')return {...base,connectionId:input.connectionId,items:input.action==='campaigns'?[{id:'cmp-one',name:'캠페인',type:'SHOPPING'}]:input.action==='groups'?[{id:'grp-one',name:'그룹',type:'SHOPPING'}]:[1,2].map(i=>({id:`nad-${input.connectionId===a?'a':'b'}-${i}`,name:`선택 품목 ${i}`}))};
  if(channel==='product-drafts:read')return {...base,...input,loadId:actorId,revision:1,settings};
  throw Error('unexpected channel '+channel);
 });
 await page.goto('http://127.0.0.1:'+server.address().port);await page.getByLabel('프로그램 아이디',{exact:true}).fill('kitsnode');await page.getByLabel('프로그램 비밀번호',{exact:true}).fill('synthetic-only');await page.getByRole('button',{name:'로그인',exact:true}).click();
 const connectTo=async account=>{await page.getByRole('navigation').getByRole('button',{name:'운영 현황',exact:true}).click();if(await page.locator('.connection-management').getAttribute('open')===null)await page.getByText('업체 연결 관리',{exact:true}).click();await page.getByRole('button',{name:'네이버 광고주 목록 조회',exact:true}).click();await page.getByLabel('연결할 광고주').selectOption(account);await page.getByRole('button',{name:'선택 광고주 연결',exact:true}).click();await page.locator('.login-advertiser').getByText(account==='17636'?/가상 유니킴/:/가상 다른 광고주/).waitFor();};
 assert.equal(await page.getByLabel('사용할 광고주').count(),0);await connectTo('17636');await page.getByRole('region',{name:'광고주 대시보드'}).getByText('운영 중 광고',{exact:true}).waitFor();await page.locator('.advertiser-summary').getByText('2개',{exact:true}).first().waitFor();await page.screenshot({path:path.join(root,'dist','advertiser-dashboard-preview.png')});await page.locator('.advertiser-group-cards article').filter({hasText:'유니킴 품목 2'}).getByRole('button',{name:'운영 설정',exact:true}).click();
 await page.getByRole('button',{name:'설정 저장',exact:true}).waitFor();assert.equal(await page.getByRole('combobox',{name:/^쇼핑 상품/,includeHidden:true}).inputValue(),'nad-a-2');assert.equal(await page.getByRole('heading',{name:'광고주 요청사항'}).count(),0);assert.equal(calls.includes('advertiser-request:read'),false);
 await page.getByRole('navigation').getByRole('button',{name:'성과 보고서',exact:true}).click();await page.getByRole('button',{name:'등록 품목 전체 보기',exact:true}).click();const popup=page.getByRole('dialog');await popup.getByRole('rowheader',{name:/유니킴 품목 2/}).waitFor();assert.equal(await popup.getByText(/다른계정/).count(),0);
 await page.screenshot({path:path.join(root,'dist','registered-products-preview.png')});
 await page.keyboard.press('Escape');await popup.waitFor({state:'hidden'});await connectTo('21234');
 await page.getByRole('navigation').getByRole('button',{name:'성과 보고서',exact:true}).click();await page.locator('.portfolio-report').getByRole('rowheader',{name:/다른계정 품목 2/}).waitFor();assert.equal(await page.locator('.portfolio-report').getByText(/유니킴 품목/).count(),0);
 assert.equal(await page.getByRole('navigation').getByRole('button',{name:'광고 분석',exact:true}).count(),0);assert.equal(await page.getByRole('navigation').getByRole('button',{name:'실행 결과',exact:true}).count(),0);
 hold=true;await connectTo('17636');await page.waitForFunction(()=>document.querySelector('.advertiser-dashboard')?.textContent.includes('현황 조회 중'));
 await page.getByRole('navigation').getByRole('button',{name:'성과 보고서',exact:true}).click();
 await connectTo('21234');await page.getByRole('navigation').getByRole('button',{name:'성과 보고서',exact:true}).click();await page.locator('.portfolio-report').getByRole('rowheader',{name:/다른계정 품목 2/}).waitFor();if(release)release();await page.waitForTimeout(100);assert.equal(await page.locator('.portfolio-report').getByText(/유니킴 품목/).count(),0);
 await page.setViewportSize({width:800,height:600});assert.equal(await page.locator('main').evaluate(el=>el.scrollWidth<=el.clientWidth),true);assert.deepEqual(errors,[]);assert.equal(await page.getByRole('region',{name:'광고주 연결'}).isVisible(),false);assert.match(await page.locator('#advertiser-connection').innerText(),/가상 다른 광고주\s*광고계정 21234/);
 await page.reload();await page.locator('.login-advertiser').getByText(/가상 다른 광고주/).waitFor();assert.equal(await page.getByLabel('사용할 광고주').count(),0);
 allowB=false;await page.reload();await page.getByText('먼저 업체 연결 관리에서 광고주를 연결해 주세요.',{exact:true}).waitFor();assert.equal(await page.locator('.login-advertiser').count(),0);assert.equal(await page.getByRole('region',{name:'광고주 대시보드'}).count(),0);
});
