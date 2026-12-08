const test=require('node:test'),assert=require('node:assert/strict'),{createServer}=require('node:http'),path=require('node:path');
test('manager reads a shared report by advertiser and date, with readable settings and escaped contents',{skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:20000},async t=>{
 const desktop=path.join(__dirname,'..'),built=await require('esbuild').build({entryPoints:[path.join(__dirname,'operations-supervisor-panel-fixture.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',nodePaths:[path.join(desktop,'node_modules')],plugins:[require('../react-resolve.cjs')]});
 const server=createServer((req,res)=>{res.writeHead(200,{'content-type':req.url==='/fixture.js'?'text/javascript':'text/html; charset=utf-8'});res.end(req.url==='/fixture.js'?built.outputFiles[0].text:'<!doctype html><html lang="ko"><body><div id="root"></div><script src="/fixture.js"></script></body></html>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
 const browser=await require(process.env.KITS_PLAYWRIGHT_PATH).chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH});t.after(()=>browser.close());const page=await browser.newPage();page.setDefaultTimeout(4000);
 const connectionId='33333333-3333-4333-8333-333333333333',producerId='44444444-4444-4444-8444-444444444444';let starts=0;
 await page.exposeFunction('supervisorPanelRequest',async input=>{
  const common={status:'ready',actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'};
  if(input.action==='shared_start'){starts++;return {...common,shared:{started:true}};}
  if(input.action==='shared_accounts')return {...common,shared:{items:[{connectionId,name:'유니킴'}]}};
  if(input.action==='shared_list'){assert.equal(input.connectionId,connectionId);return {...common,shared:{items:[{producerId,key:'보고서/2026-12-08.json',updatedAt:'2026-12-08T01:00:00Z'}]}};}
  if(input.action==='shared_read')return {...common,shared:{content:JSON.stringify({schemaVersion:1,mode:'rule_based_supervision',connectionId,companyName:'유니킴',observedAtMs:Date.UTC(2026,11,8,1),profiles:[{name:'기본 설정',selected:true,representativeKeyword:'<script>window.PWNED=1</script>',device:'pc',settings:{minBid:50,maxBid:5000,windows:[{day:2,startMinute:1080,endMinute:1320}]}}],products:[{name:'테스트 상품',currentBid:600,advertising:{state:'OFF_AIR'},execution:{running:false}}],alerts:[]})}};
  return {...common,state:{state:'ready',busy:false,accountCount:1,lastRunAtMs:1},cloud:{state:'verification',lastSavedAtMs:null},reportRoot:'C:/backup'};
 });
 await page.goto('http://127.0.0.1:'+server.address().port);await page.getByText('저장소: Supabase 공유 저장소 · 소량 검증 모드 · 자동 공유 꺼짐').waitFor();assert.equal(starts,0);
 await page.getByRole('button',{name:'공유 기록 보기',exact:true}).click();await page.getByRole('combobox',{name:'공유 기록 광고주'}).selectOption(connectionId);
 await page.getByRole('list',{name:'공유 보고서 목록'}).getByRole('button').click();const report=page.getByRole('article',{name:'공유 운영 보고서'});await report.getByText('기본 설정 · 선택 설정',{exact:true}).waitFor();await report.getByText('화 18:00~22:00',{exact:true}).waitFor();await report.getByText('600원',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.PWNED),undefined);assert.equal(starts,0);
});
