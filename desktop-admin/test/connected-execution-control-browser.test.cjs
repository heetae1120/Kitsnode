'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createServer}=require('node:http'),{createRequire}=require('node:module'),path=require('node:path'),fs=require('node:fs/promises');
const playwrightPath=process.env.KITS_PLAYWRIGHT_PATH,NOW=Date.parse('2026-12-02T03:00:00Z');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',otherSession='77777777-7777-4777-8777-777777777777',accountA='33333333-3333-4333-8333-333333333333',accountB='44444444-4444-4444-8444-444444444444';
test('simple bidding saves once, starts without separate approval, blocks unsaved edits and fences stale advertiser results',{skip:!playwrightPath,timeout:30000},async t=>{
 const root=path.join(__dirname,'..'),compiled=await require('esbuild').build({entryPoints:[path.join(__dirname,'connected-execution-control-fixture.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',nodePaths:[path.join(root,'node_modules')],plugins:[require('../react-resolve.cjs')],alias:{'@':path.join(root,'..','src')}});
 const server=createServer(async(req,res)=>{if(req.url==='/fixture.js'){res.writeHead(200,{'content-type':'text/javascript'});res.end(compiled.outputFiles[0].text);return;}if(['/style.css','/autobid-product-settings-panel.css','/app.js'].includes(req.url)){res.writeHead(200,{'content-type':req.url.endsWith('.css')?'text/css':'text/javascript'});res.end(await fs.readFile(path.join(root,'ui',req.url.slice(1))));return;}if(req.url!=='/'){res.writeHead(404);res.end();return;}res.writeHead(200,{'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'"});res.end((await fs.readFile(path.join(root,'ui/index.html'),'utf8')).replace('src="request.bundle.js"','src="/fixture.js"'));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
 const browser=await createRequire(__filename)(playwrightPath).chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1440,height:1100}});page.setDefaultTimeout(5000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(time=>{Date.now=()=>time;},NOW);
 let loggedIn=false,currentSession=sessionId,running=false,failNextStart=false,hold=false,pending,entered;const calls=[],drafts=new Map();
 const ruleId='88888888-8888-4888-8888-888888888888';let version=7;
 const ready=extra=>({status:'ready',actorId,sessionId:currentSession,...extra});
 const state=()=>({ruleId,ruleVersion:3,controlVersion:version,running,stopReason:running?null:'admin_stopped',startAllowed:false,blockReason:running?'already_running':'approval_required',settingsFingerprint:'a'.repeat(64),date:'2026-12-02',spendWon:1100,observedAtMs:NOW-60000,dailyBudgetWon:5000,inFlight:false,settings:{minBid:50,maxBid:1000,maxChange:50,singleWriterAgreement:true,windows:[{day:2,startMinute:540,endMinute:1080,pcRank:1,mobileRank:1,maxBid:1000}]}});
 await page.exposeFunction('fixtureCall',async(channel,input)=>{
  if(channel==='session:status')return loggedIn?{status:'authenticated',actorId,sessionId:currentSession}:{status:'signed_out'};
  if(channel==='session:login'){loggedIn=true;currentSession=sessionId;return {status:'authenticated',actorId,sessionId};}if(channel==='session:logout'){loggedIn=false;return {status:'signed_out',revocation:'confirmed'};}
  if(channel==='admin-accounts:list')return ready({items:[{scopeId:accountA,name:'합성 광고계정 A',adAccountId:'111',customerId:'333'},{scopeId:accountB,name:'합성 광고계정 B',adAccountId:'222',customerId:'444'}]});
  if(channel==='managed-connections:request'){
   const base=ready({ok:true});
   if(input.action==='discover')return {...base,items:[{adAccountId:'111',customerId:'333',name:'합성 광고계정 A',role:'MASTER'},{adAccountId:'222',customerId:'444',name:'합성 광고계정 B',role:'MASTER'}]};
   if(input.action==='review')return {...base,review:{version:1,mode:input.mode,connectionId:input.connectionId,adAccountId:input.adAccountId,customerId:input.customerId,expiresAtMs:NOW+60000}};
   if(input.action==='apply')return {...base,mode:input.review.mode,connectionId:input.review.connectionId,revision:2};
  }
  if(channel==='advertiser-request:read')return ready({scopeId:input.scopeId,preferences:null});if(channel==='product-drafts:read'){const d=drafts.get(input.connectionId+input.productId);return ready({connectionId:input.connectionId,productId:input.productId,loadId:'55555555-5555-4555-8555-555555555555',revision:d?.revision??0,settings:d?.settings??null});}
  if(channel==='product-drafts:save'){calls.push({channel,input});const d={revision:input.expectedRevision+1,settings:input.settings};drafts.set(input.connectionId+input.productId,d);return {status:'saved',revision:d.revision};}
  if(channel==='admin-catalog:read')return ready({connectionId:input.connectionId,items:input.action==='campaigns'?[{id:'cmp-shopping',name:'합성 캠페인',type:'SHOPPING'}]:input.action==='groups'?[{id:'grp-shopping',name:'합성 그룹',type:'SHOPPING'}]:[{id:'nad-a',name:'합성 상품 A',type:'SHOPPING_PRODUCT_AD'},{id:'nad-b',name:'합성 상품 B',type:'SHOPPING_PRODUCT_AD'}]});
  if(channel.startsWith('execution-control:')){
   calls.push({channel,input});if(channel==='execution-control:start_saved'){if(failNextStart){failNextStart=false;return {status:'unavailable',reason:'individual_bid_setup_unconfirmed'};}assert.deepEqual(Object.keys(input).sort(),['connectionId','expectedRevision','operationId','productId','settings']);assert.equal(input.expectedRevision,1);assert.deepEqual(input.settings,drafts.get(input.connectionId+input.productId).settings);running=true;version++;}
   if(channel==='execution-control:stop'){assert.equal(input.ruleId,ruleId);running=false;version++;}
   const captured=ready({connectionId:input.connectionId,productId:input.productId,state:state()});if(hold){entered?.();return new Promise(resolve=>{pending=()=>resolve(captured);});}return captured;
  }
  throw Error('unexpected fixture channel');
 });
 const origin=`http://127.0.0.1:${server.address().port}`;await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());await page.goto(origin);
 await page.getByLabel('프로그램 아이디',{exact:true}).fill('fixture@example.invalid');await page.getByLabel('프로그램 비밀번호',{exact:true}).fill('synthetic-only');await page.getByRole('button',{name:'로그인',exact:true}).click();await page.getByRole('button',{name:'로그아웃',exact:true}).waitFor();await page.getByRole('button',{name:'자동입찰 설정',exact:true}).click();
 const select=async(account=accountA,product='nad-a')=>{await page.getByLabel('설정 광고계정').selectOption(account);await page.getByLabel('쇼핑 캠페인').selectOption('cmp-shopping');await page.getByLabel('쇼핑 광고그룹').selectOption('grp-shopping');await page.getByLabel('쇼핑 상품').selectOption(product);await page.getByRole('heading',{name:'자동입찰',exact:true}).waitFor();};
 await select();const card=page.locator('.connected-execution-control'),start=card.getByRole('button',{name:'자동입찰 시작',exact:true}),stop=card.getByRole('button',{name:'자동입찰 중지',exact:true});
 await card.getByRole('heading',{name:'자동입찰',exact:true}).waitFor();assert.equal(await start.isDisabled(),true);
 assert.equal(await page.getByRole('heading',{name:'실행 규칙 준비·승인',exact:true}).count(),0);assert.equal(await page.getByLabel('광고주 합의 근거 식별자').count(),0);assert.equal(await card.getByRole('checkbox').count(),0);
 await page.getByLabel('입찰 조정 중지 기준 (원)',{exact:true}).fill('5000');await page.getByRole('button',{name:'평일',exact:true}).click();await page.getByRole('button',{name:'설정 저장',exact:true}).click();
 await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='자동입찰 시작')?.disabled);assert.equal(calls.filter(x=>x.channel==='product-drafts:save').length,1);assert.equal(calls.find(x=>x.channel==='product-drafts:save').input.settings.windows.length,5);
 await fs.mkdir(path.join(root,'dist/verified'),{recursive:true});await page.screenshot({path:path.join(root,'dist/verified/simple-autobid-settings.png')});
 await start.click();await card.getByText('서버에서 시작 상태를 확인했습니다.',{exact:true}).waitFor();assert.equal(await start.isDisabled(),true);assert.equal(calls.filter(x=>x.channel==='execution-control:start_saved').length,1);
 await stop.click();await card.getByText('서버에서 중지 상태를 확인했습니다.',{exact:true}).waitFor();assert.equal(await start.isEnabled(),true);
 failNextStart=true;await start.click();const failure='개별 입찰 전환 결과를 확인하지 못했습니다. 자동으로 다시 전송하지 않습니다. 상태를 다시 조회해 주세요.';await card.getByText(failure,{exact:true}).waitFor();const statuses=calls.filter(x=>x.channel==='execution-control:status').length;
 await page.waitForTimeout(15500);assert.ok(calls.filter(x=>x.channel==='execution-control:status').length>statuses);await card.getByText(failure,{exact:true}).waitFor();await card.getByRole('button',{name:'상태 새로고침',exact:true}).click();await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='자동입찰 시작')?.disabled);
 await page.getByLabel('최대 입찰가 (원)',{exact:true}).fill('1500');assert.equal(await start.isDisabled(),true);await card.getByText('변경한 설정을 먼저 저장해 주세요.',{exact:true}).waitFor();
 await page.getByLabel('쇼핑 상품').selectOption('nad-b');await page.getByRole('button',{name:'설정 저장',exact:true}).waitFor();assert.equal(await start.isDisabled(),true);await page.getByLabel('쇼핑 상품').selectOption('nad-a');await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='자동입찰 시작')?.disabled);
 hold=true;const begun=new Promise(r=>entered=r);await start.click();await begun;const delayed=pending;hold=false;await select(accountB);delayed();await page.getByRole('heading',{name:'합성 상품 A · 입찰 설정',exact:true}).waitFor();assert.equal(await start.isDisabled(),true);assert.equal(calls.filter(x=>x.channel==='execution-control:start_saved').length,3);
 await page.getByRole('button',{name:'로그아웃',exact:true}).click();await page.getByRole('button',{name:'로그인',exact:true}).waitFor();assert.equal(await card.count(),0);assert.deepEqual(errors,[]);
});
