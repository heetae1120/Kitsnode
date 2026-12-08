'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createServer}=require('node:http'),path=require('node:path');
test('existing advertiser reconnects without memo or date fields and retains exact account and stale-session fences',{skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:30000},async t=>{
 const root=path.join(__dirname,'..'),compiled=await require('esbuild').build({entryPoints:[path.join(__dirname,'standing-connections-fixture.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',nodePaths:[path.join(root,'node_modules')],plugins:[require('../react-resolve.cjs')]});
 const server=createServer((req,res)=>{res.setHeader('content-type',req.url==='/fixture.js'?'text/javascript':'text/html;charset=utf-8');res.end(req.url==='/fixture.js'?compiled.outputFiles[0].text:'<html><body><div id="root"></div><script src="/fixture.js"></script></body></html>');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
 const browser=await require(process.env.KITS_PLAYWRIGHT_PATH).chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH});t.after(()=>browser.close());const page=await browser.newPage();page.setDefaultTimeout(5000);

 const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333',calls=[];let changed=0,live=true,invalid=false,hold=false,entered,release;
 const policy={reference:'program-managed:existing-kitsnode-advertiser',termsVersion:'managed-autobid-standing-v1',scope:'AUTOBID_CONFIGURE_WRITE',expiresAt:'9999-12-31T23:59:59.999Z'};
 await page.exposeFunction('fixtureStatus',()=>({status:'authenticated',actorId,sessionId:live?sessionId:connectionId}));await page.exposeFunction('fixtureChanged',()=>{changed++;});
 await page.exposeFunction('fixtureCall',async input=>{
  calls.push(input);if(hold){entered?.();await new Promise(r=>release=r);}const base={status:'ready',ok:true,actorId,sessionId};
  if(input.action==='discover')return {...base,items:[{adAccountId:'456',customerId:'123',name:'Synthetic advertiser',role:'MASTER'},{adAccountId:'789',customerId:'999',name:'Read only advertiser',role:'READ_ONLY'}],nextCursor:null};
  if(input.action==='review'){assert.equal(input.mode,'authorize');assert.equal('evidence' in input,false);return {...base,review:{version:1,mode:'authorize',connectionId,customerId:invalid?'999':'123',adAccountId:'456',evidence:policy,readAllowed:true,configureAllowed:true,writeAllowed:true,reviewedAtMs:Date.now(),expiresAtMs:Date.now()+60000}};}
  if(input.action==='apply')return {...base,mode:'authorize',connectionId,revision:2};throw Error('unexpected input');
 });
 await page.goto(`http://127.0.0.1:${server.address().port}`);
 assert.equal(await page.getByLabel('권한 설정 메모',{exact:true}).count(),0);assert.equal(await page.locator('input[type=datetime-local]').count(),0);assert.equal(await page.getByText('연결 권한 종료',{exact:false}).count(),0);assert.equal(await page.getByText('자동입찰 권한 설정',{exact:true}).count(),0);
 await page.getByRole('button',{name:'네이버 광고주 목록 조회',exact:true}).click();await page.getByLabel('연결할 광고주').selectOption('456');
 const connect=page.getByRole('button',{name:'선택 광고주 연결',exact:true});invalid=true;await connect.click();await page.getByRole('status').getByText('연결 결과를 확인하지 못했습니다.',{exact:false}).waitFor();assert.equal(calls.filter(x=>x.action==='apply').length,0);
 invalid=false;await connect.click();await page.getByText('광고주를 연결했습니다. 자동입찰 설정과 보고서를 사용할 수 있습니다. 입찰은 시작하지 않았습니다.',{exact:true}).waitFor();assert.equal(changed,1);assert.equal(calls.filter(x=>x.action==='apply').length,1);
 assert.deepEqual(calls.find(x=>x.action==='review'),{action:'review',mode:'authorize',connectionId,adAccountId:'456',customerId:'123'});assert.equal(calls.some(x=>['start','stop','save'].includes(x.action)),false);
 hold=true;const started=new Promise(r=>entered=r);await connect.click();await started;live=false;release();await page.getByRole('status').getByText('연결 결과를 확인하지 못했습니다.',{exact:false}).waitFor();assert.equal(calls.filter(x=>x.action==='apply').length,1);
});
