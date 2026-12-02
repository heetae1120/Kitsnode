'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createServer}=require('node:http'),path=require('node:path'),fs=require('node:fs/promises');
const playwrightPath=process.env.KITS_PLAYWRIGHT_PATH;
test('compact shell keeps login at the sidebar bottom and connection across all tabs while only workspace scrolls',{skip:!playwrightPath,timeout:30000},async t=>{
 const root=path.join(__dirname,'..','ui'),server=createServer(async(req,res)=>{
  const name=req.url==='/'?'index.html':req.url.slice(1);if(!['index.html','style.css','autobid-product-settings-panel.css','app.js'].includes(name)){res.writeHead(404);return res.end();}
  const raw=await fs.readFile(path.join(root,name),'utf8');res.writeHead(200,{'content-type':name.endsWith('.html')?'text/html; charset=utf-8':name.endsWith('.css')?'text/css':'text/javascript','content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'none'"});res.end(name==='index.html'?raw.replace('<script src="request.bundle.js" defer></script>',''):raw);
 });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
 const browser=await require(playwrightPath).chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH});t.after(()=>browser.close());const page=await browser.newPage();const origin=`http://127.0.0.1:${server.address().port}`;await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 await page.goto(origin);await page.evaluate(()=>{
  document.getElementById('admin-login').innerHTML='<section class="admin-login-compact" aria-label="관리자 로그인"><h2>관리자 로그인</h2><form><label>프로그램 아이디<input type="text"></label><label>프로그램 비밀번호<input type="password"></label><button type="submit">로그인</button></form></section><details class="system-diagnostics"><summary>시스템 상태</summary><p>격리된 시험 상태</p></details>';
  document.getElementById('advertiser-connection').innerHTML='<section class="managed-connection-card"><div class="connection-heading"><h2>광고주 연결</h2><button>불러오기</button></div><fieldset aria-label="광고주 선택"><label>연결할 광고주<select><option>시험 광고주 · 고객 ID 1234567</option></select></label><button>연결 내용 검토</button></fieldset><div class="connection-review"><h3>조회 전용 연결</h3><dl><dt>광고주</dt><dd>시험 광고주</dd></dl><button>조회 전용 연결 적용</button></div></section>';
  document.getElementById('advertiser-requests').innerHTML='<section>'+Array.from({length:60},()=>'<p>격리된 작업 데이터</p>').join('')+'</section>';
  document.getElementById('autobid-workspace').innerHTML='<section class="connected-product-workspace"><h2 class="product-selection-heading">상품 설정 초안</h2><p>설정 초안 안내</p><label>시험 캠페인<select><option value="cmp-selected">선택한 캠페인</option></select></label><div class="product-settings-only"><button>시험 초안 저장</button></div><section class="connected-performance-report"><h3>시험 성과 분석</h3></section>'+Array.from({length:60},()=>'<p>격리된 작업 데이터</p>').join('')+'</section>';
 });
 for(const viewport of [{width:1280,height:900},{width:800,height:600}]){
  await page.setViewportSize(viewport);await page.locator('[data-section="advertisers"]').click();
  const login=await page.locator('#admin-login').boundingBox(),nav=await page.locator('nav').boundingBox(),main=await page.locator('main').boundingBox(),header=await page.locator('.app-header').boundingBox();
  assert.ok(login.x<main.x);assert.ok(login.y>=nav.y);assert.ok(login.y+login.height<=viewport.height);assert.ok(viewport.height-(login.y+login.height)<24);assert.ok(header.height<=60);
  assert.equal(await page.getByRole('button',{name:'로그인',exact:true}).isVisible(),true);assert.equal(await page.locator('.system-diagnostics').getAttribute('open'),null);
  const before=await page.locator('#admin-login').boundingBox();await page.locator('main').evaluate(el=>{el.scrollTop=el.scrollHeight;});const after=await page.locator('#admin-login').boundingBox();assert.deepEqual(after,before);assert.equal(await page.evaluate(()=>window.scrollY),0);
  for(const section of ['analysis','bidding','results','reports','advertisers']){
   await page.locator(`[data-section="${section}"]`).click();await page.locator('main').evaluate(el=>{el.scrollTop=0;});assert.equal(await page.getByRole('heading',{name:'광고주 연결',exact:true}).isVisible(),true);assert.equal(await page.locator('#advertiser-connection').getAttribute('hidden'),null);assert.equal(await page.locator('#section-description').isVisible(),false);
   assert.equal(await page.locator('main').getAttribute('data-workspace-view'),section);
   assert.equal(await page.locator('#advertiser-requests').isVisible(),section==='advertisers');
   assert.equal(await page.locator('#autobid-workspace').isVisible(),['analysis','reports','bidding'].includes(section));
   if(['analysis','reports','bidding'].includes(section)){
    assert.equal(await page.getByLabel('시험 캠페인').inputValue(),'cmp-selected');
    assert.equal(await page.getByRole('heading',{name:'시험 성과 분석',exact:true}).isVisible(),true);
    assert.equal(await page.getByRole('button',{name:'시험 초안 저장',exact:true}).isVisible(),section==='bidding');
    assert.equal(await page.locator('.product-selection-heading').innerText(),{analysis:'분석할 상품 선택',reports:'보고서 상품 선택',bidding:'상품 설정 초안'}[section]);
   }
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  const fieldset=await page.locator('.managed-connection-card fieldset').boundingBox(),select=await page.locator('.managed-connection-card select').boundingBox(),reviewButton=await page.getByRole('button',{name:'연결 내용 검토',exact:true}).boundingBox();assert.ok(select.x+select.width<=fieldset.x+fieldset.width+1);assert.ok(reviewButton.x+reviewButton.width<=fieldset.x+fieldset.width+1);assert.ok(Math.abs(select.y-reviewButton.y)<4);assert.equal(await page.locator('.connection-review button').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(22, 92, 197)');assert.equal(await page.locator('.managed-connection-card fieldset').evaluate(el=>getComputedStyle(el).borderTopWidth),'0px');
 }
 assert.doesNotMatch(await page.locator('body').innerText(),/개발 검토용|준비하고 있습니다/);
});
