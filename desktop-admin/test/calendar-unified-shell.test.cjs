'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createServer}=require('node:http'),path=require('node:path'),fs=require('node:fs/promises');
const playwrightPath=process.env.KITS_PLAYWRIGHT_PATH,actorA='11111111-1111-4111-8111-111111111111',actorB='99999999-9999-4999-8999-999999999999',sessionA='22222222-2222-4222-8222-222222222222',sessionB='88888888-8888-4888-8888-888888888888',A='33333333-3333-4333-8333-333333333333',B='44444444-4444-4444-8444-444444444444',pA1='55555555-5555-4555-8555-555555555555',pA2='66666666-6666-4666-8666-666666666666',pAlt='77777777-7777-4777-8777-777777777777',pB='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
test('calendar and reservation editor share a page and reset on account switch',{skip:!playwrightPath,timeout:60000},async t=>{
 const desktop=path.resolve(__dirname,'..'),compiled=await require('esbuild').build({nodePaths:[require('path').resolve(__dirname,'../../desktop-admin/node_modules')],entryPoints:[path.join(desktop,'test','operations-navigation-fixture.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',nodePaths:[path.join(desktop,'node_modules')],plugins:[require('../react-resolve.cjs')],alias:{'@':path.join(desktop,'..','src')}});
 const shell=await fs.readFile(path.join(desktop,'ui/index.html'),'utf8'),styles=['style.css','schedule-wheel.css','autobid-product-settings-panel.css','operations-calendar.css','operations-flow.css'];
 const server=createServer(async(req,res)=>{try{if(req.url==='/request.bundle.js'){res.writeHead(200,{'content-type':'text/javascript'});res.end(compiled.outputFiles[0].text);return;}if(req.url==='/app.js'||styles.includes(req.url?.slice(1))){res.writeHead(200,{'content-type':req.url.endsWith('.css')?'text/css':'text/javascript'});res.end(await fs.readFile(path.join(desktop,'ui',req.url.slice(1))));return;}if(req.url!=='/'){res.writeHead(404);res.end();return;}res.writeHead(200,{'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; img-src data:"});res.end(shell);}catch{res.writeHead(500);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
 const browser=await require(playwrightPath).chromium.launch({headless:true,...(process.env.KITS_CHROME_PATH?{executablePath:process.env.KITS_CHROME_PATH}:{})});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1366,height:1000}});page.setDefaultTimeout(5000);const errors=[],calls=[],mutations=[];page.on('pageerror',e=>errors.push(e.message));
 let catalogActive=0;
 let holdDiscovery=false,discoveryEntered,releaseDiscovery;
 let logged=false,nextActor=actorA,actorId=actorA,sessionId=sessionA,portfolioEpoch=0,holdPortfolio=false,entered,release,portfolioActive=0,portfolioMax=0,canceledPortfolio=0;
 const accounts=[{scopeId:A,name:'광고계정 · 7636',adAccountId:'2647636',customerId:'4563552'},{scopeId:B,name:'광고계정 · 2357',adAccountId:'2632357',customerId:'4544909'}],target=(connectionId,groupId)=>({connectionId,campaignId:connectionId===A?'cmp-a':'cmp-b',groupId,productId:groupId==='grp-a1'?'nad-a1':groupId==='grp-a2'?'nad-a2':'nad-b1'});
 const settings={minBid:70,maxBid:500,maxChange:70,dailyBudget:10000,windows:[{day:0,startMinute:1080,endMinute:1380,pcRank:1,mobileRank:1,maxBid:500}]};
 const make=(id,scope,name,selected)=>({id,revision:1,name,...scope,settings,representativeKeyword:name+' 검색',searchSurface:'shopping',device:'pc',schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'stop_ad'},selected,createdAt:'2026-12-05T00:00:00Z',updatedAt:'2026-12-05T00:00:00Z'});
 const profiles=[make(pA1,target(A,'grp-a1'),'가온 첫 설정',true),make(pA2,target(A,'grp-a2'),'가온 둘째 기본',true),make(pAlt,target(A,'grp-a2'),'가온 둘째 대안',false),make(pB,target(B,'grp-b1'),'나래 기본 설정',true)];
 const allowed=()=>actorId===actorA?[A,B]:[B],base=input=>({status:'ready',actorId,sessionId,...input}),groupName=g=>({'grp-a1':'가온 첫 그룹','grp-a2':'가온 둘째 그룹','grp-b1':'나래 첫 그룹'})[g];
 await page.exposeFunction('operationsNavigationCall',async(channel,input={})=>{calls.push({channel,input:structuredClone(input),actorId,sessionId});
  if(channel==='session.status')return logged?{status:'authenticated',actorId,sessionId}:{status:'signed_out'};
  if(channel==='session.login'){assert.equal(input.loginId,'synthetic');assert.equal(input.password,'synthetic-password');logged=true;actorId=nextActor;sessionId=actorId===actorA?sessionA:sessionB;return {status:'authenticated',actorId,sessionId};}
  if(channel==='session.logout'){logged=false;portfolioEpoch++;return {status:'signed_out',revocation:'confirmed'};}
  assert.equal(logged,true,'read cannot run after local logout');if(input.connectionId)assert.ok(allowed().includes(input.connectionId),'connection must belong to current actor');
  if(channel==='connections.request'){assert.equal(input.action,'discover');const response=base({ok:true,items:accounts.filter(a=>allowed().includes(a.scopeId)).map(a=>({adAccountId:a.adAccountId,customerId:a.customerId,name:a.scopeId===A?'유니킴':'미모',role:'MASTER'})),nextCursor:null});if(holdDiscovery){holdDiscovery=false;discoveryEntered?.();await new Promise(r=>releaseDiscovery=r);}return response;}
  if(channel==='accounts.list')return base({items:accounts.filter(a=>allowed().includes(a.scopeId))});
  if(channel==='catalog.read'){assert.equal(catalogActive,0,'catalog requests must remain sequential even with cached target IDs');catalogActive++;try{await new Promise(r=>setTimeout(r,30));const cmp=input.connectionId===A?'cmp-a':'cmp-b';if(input.action==='campaigns')return base({...input,items:[{id:cmp,name:input.connectionId===A?'가온 캠페인':'나래 캠페인',type:'SHOPPING',useGroupBid:false}]});assert.equal(input.campaignId,cmp);if(input.action==='groups')return base({...input,items:(input.connectionId===A?['grp-a1','grp-a2']:['grp-b1']).map(id=>({id,name:groupName(id),type:'SHOPPING',useGroupBid:false}))});assert.equal(input.action,'products');const s=target(input.connectionId,input.groupId);assert.ok(profiles.some(p=>p.connectionId===s.connectionId&&p.groupId===s.groupId));return base({...input,items:[{id:s.productId,name:groupName(s.groupId)+' 상품',type:null,useGroupBid:false}]});}finally{catalogActive--;}}
  if(channel==='drafts.read')return base({...input,loadId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',revision:1,settings});
  if(channel==='requests.read')return base({...input,preferences:null,revision:0});
  if(channel==='profiles.request'||channel==='profiles.snapshot'){if(!['overview','list'].includes(input.action)){mutations.push({channel,input});throw Error('navigation_must_not_mutate');}const own=profiles.filter(p=>p.connectionId===input.connectionId&&(input.action==='overview'||p.campaignId===input.campaignId&&p.groupId===input.groupId&&p.productId===input.productId));return base({...input,items:structuredClone(own)});}
  if(channel==='portfolio.list'){const response=base({...input,items:profiles.filter(p=>p.connectionId===input.connectionId&&p.selected).map(p=>({campaignId:p.campaignId,groupId:p.groupId,productId:p.productId,name:groupName(p.groupId)+' 상품',campaignName:p.connectionId===A?'가온 캠페인':'나래 캠페인',groupName:groupName(p.groupId),currentBid:100,providerStatus:'PAUSED',draft:settings,state:{running:true,inFlight:false,blockReason:'already_running',settings:{...settings,singleWriterAgreement:true},spendWon:0,dailyBudgetWon:10000},advertising:{state:'ON_AIR',reason:'ELIGIBLE',observedAtMs:Date.now()}})),unavailableProducts:[],observedAtMs:Date.now()}),ticket=++portfolioEpoch;portfolioActive++;portfolioMax=Math.max(portfolioMax,portfolioActive);try{if(holdPortfolio){holdPortfolio=false;entered?.();await new Promise(r=>release=r);}else await new Promise(r=>setTimeout(r,5));if(ticket!==portfolioEpoch){canceledPortfolio++;return {status:'unavailable'};}return response;}finally{portfolioActive--;}}
  if(channel==='group-advertising'){assert.equal(input.action,'read','navigation must not toggle advertising');assert.ok(profiles.some(p=>p.connectionId===input.connectionId&&p.campaignId===input.campaignId&&p.groupId===input.groupId&&p.productId===input.productId));return base({...input,groupEnabled:false,groupStatus:'PAUSED',campaignEnabled:false,campaignStatus:'PAUSED',adEnabled:true,adStatus:'ELIGIBLE',servingEligible:false,automationRunning:false,inFlight:false,writeEnabled:true,fetchedAtMs:Date.now()});}
  if(channel==='exposure.read')return base({...input,items:[]});
  mutations.push({channel,input});throw Error('unexpected_mutation_or_api');
 });
 const origin=`http://127.0.0.1:${server.address().port}`;await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());await page.goto(origin);
 const menu=page.getByRole('navigation',{name:'관리 메뉴'}),nav=async name=>{if(name==='운영 캘린더'){if(!await page.getByRole('button',{name:'달력',exact:true}).isVisible())await menu.getByRole('button',{name:'운영 현황',exact:true}).click();await page.getByRole('button',{name:'달력',exact:true}).click();}else await menu.getByRole('button',{name,exact:true}).click();await page.getByRole('heading',{level:2,name,exact:true}).waitFor();};
 const ready=()=>page.waitForFunction(()=>{const button=[...document.querySelectorAll('button')].find(x=>x.textContent==='설정 변경');return button&&!button.disabled;});
 const login=async()=>{await page.getByLabel('프로그램 아이디',{exact:true}).fill('synthetic');await page.getByLabel('프로그램 비밀번호',{exact:true}).fill('synthetic-password');await page.getByRole('button',{name:'로그인',exact:true}).click();};
 await login();await page.waitForFunction(()=>Array.from(document.querySelectorAll('select[aria-label="운영할 광고주"] option')).some(x=>x.textContent==='유니킴'));assert.equal(calls.filter(c=>c.channel==='catalog.read').length,0,'dashboard does not load hidden product settings');await page.getByLabel('운영할 광고주',{exact:true}).selectOption(A);

 await page.locator('.wc tbody tr').first().waitFor({timeout:5000});
 await page.locator('.wc tbody tr').last().locator('th button').click();
 const rows=()=>page.locator('.wc tbody th').allTextContents();
 await page.locator('.wc tbody tr').first().waitFor();
 await page.getByRole('button',{name:'월간 달력 · 운영 현황'}).click();
 await page.locator('.wc .production-board .board-month').waitFor({timeout:8000});
 assert.equal(await page.locator('.wc .wc-editor').count(),1);
 assert.equal(await page.locator('nav button[data-section=calendar]:visible').count(),0);
 await page.getByRole('button',{name:'주간 시간표',exact:true}).click();
 await page.locator('.wc tbody tr').first().waitFor();
 assert.equal(await page.locator('.wc .production-board').count(),0);
 const first=await rows();
 assert.ok(first.some(r=>r.includes('첫 그룹')));
 await page.getByLabel('운영할 광고주',{exact:true}).selectOption(B);
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('.wc tbody th')).some(th=>th.textContent.includes('나래')));
 assert.ok((await rows()).every(r=>!r.includes('가온')));
 await page.getByRole('button',{name:'로그아웃',exact:true}).click();
 await page.waitForFunction(()=>!document.querySelector('.wc'));
 assert.equal((await rows()).length,0);
 console.log('successful switch and sign-out');
});
