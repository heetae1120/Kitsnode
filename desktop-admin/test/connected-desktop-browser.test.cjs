'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createServer}=require('node:http'),{createRequire}=require('node:module'),path=require('node:path');
const {createSessionLifecycle}=require('../session-lifecycle.cjs'),{createCredentialBroker}=require('../credential-broker.cjs'),{installSessionIpc}=require('../session-ipc.cjs'),{installAdminDataBridge}=require('../admin-data-bridge.cjs'),{installAdvertiserBridge}=require('../advertiser-bridge.cjs');
const playwrightPath=process.env.KITS_PLAYWRIGHT_PATH;
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',scopeA='33333333-3333-4333-8333-333333333333',scopeB='44444444-4444-4444-8444-444444444444',generation='55555555-5555-4555-8555-555555555555';

test('request components use real main IPC for account reads, saving and immediate logout with stale-list fencing',{skip:!playwrightPath,timeout:30000},async t=>{
 const root=path.join(__dirname,'..'),compiled=await require('esbuild').build({entryPoints:[path.join(__dirname,'connected-desktop-fixture.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',nodePaths:[path.join(root,'node_modules')],plugins:[require('../react-resolve.cjs')],alias:{'@':path.join(root,'..','src')}});
 const server=createServer((request,response)=>{
  if(request.url==='/fixture.js'){response.writeHead(200,{'content-type':'text/javascript'});response.end(compiled.outputFiles[0].text);return;}
  if(request.url!=='/'){response.writeHead(404);response.end();return;}
  response.writeHead(200,{'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'none'; script-src 'self'; connect-src 'none'"});response.end('<!doctype html><html lang="ko"><meta charset="utf-8"><title>격리 관리자 연결 시험</title><body><p class="notice">연결되지 않음</p><div id="admin-login"></div><div id="advertiser-requests"></div><script src="/fixture.js"></script></body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)}));
 const browser=await createRequire(__filename)(playwrightPath).chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});t.after(()=>browser.close());const page=await browser.newPage();page.setDefaultTimeout(3000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
 const mainFrame={url:'kitsadmin://ui/index.html'},webContents={mainFrame,isDestroyed:()=>false},event={sender:webContents,senderFrame:mainFrame},handlers=new Map();
 const ipcMain={handle:(channel,fn)=>handlers.set(channel,fn),removeHandler:channel=>handlers.delete(channel)},broker=createCredentialBroker({loginIdentity:{id:'kitsnode',email:'fixture@example.invalid'}});let holdLogout=false,releaseLogout,holdList=false,releaseList,listEntered,scope=scopeA,saves=0;
 const provider={signIn:async({signal})=>{const credentials=await broker.consume({signal});if(credentials?.email!=='fixture@example.invalid'||credentials.password!=='synthetic-only')return {status:'rejected'};return {actorId,sessionId,token:'MAIN-ONLY-SYNTHETIC-TOKEN',expiresAtMs:Date.now()+60000}},renew:async()=>{throw Error('not required')},revoke:async()=>{if(holdLogout)await new Promise(resolve=>releaseLogout=resolve);return true}};
 const lifecycle=createSessionLifecycle({enabled:true,provider}),rows=new Map([[scopeA,{revision:1,preferences:{days:[0],startMinute:540,endMinute:1080,minBid:100,maxBid:500,dailyBudget:30000,notes:'첫 광고주 요청'}}],[scopeB,{revision:0,preferences:null}]]),transportCalls=[];
 const transport=async(url,init)=>{
  assert.equal(new URL(url).origin,'https://api.example.invalid');assert.equal(init.headers.authorization,'Bearer MAIN-ONLY-SYNTHETIC-TOKEN');transportCalls.push(url);const input=JSON.parse(init.body);
  if(url.endsWith('/api/advertiser-accounts')){const response=Response.json({ok:true,items:[{connectionId:scope,accountSuffix:scope===scopeA?'1234':'5678'}],nextCursor:null});if(holdList){holdList=false;listEntered?.();await new Promise(resolve=>releaseList=resolve);}return response;}
  assert.equal(new URL(url).pathname,'/api/advertiser-requests');const row=rows.get(input.scopeId);assert.ok(row);
  if(input.action==='read')return Response.json({ok:true,revision:row.revision,generation,preferences:row.preferences});
  assert.equal(input.action,'save');assert.equal(input.generation,generation);assert.equal(input.expectedRevision,row.revision);saves++;rows.set(input.scopeId,{revision:row.revision+1,preferences:input.preferences});return Response.json({ok:true,revision:row.revision+1,replayed:false});
 };
 const common={enabled:true,ipcMain,webContents,getSession:lifecycle.getSession,subscribeSession:lifecycle.subscribe,transport,serverOrigin:'https://api.example.invalid',requestOrigin:'https://admin.example.invalid'};
 const disposers=[installSessionIpc({enabled:true,ipcMain,webContents,lifecycle,loginWithCredentials:input=>broker.run(input,lifecycle.login)}),installAdminDataBridge(common),installAdvertiserBridge(common)];t.after(()=>disposers.forEach(dispose=>dispose()));
 const pending=new Set();await page.exposeFunction('fixtureCall',(channel,...args)=>{assert.ok(handlers.has(channel));const task=Promise.resolve(handlers.get(channel)(event,...args));pending.add(task);task.finally(()=>pending.delete(task));return task;});
 const origin=`http://127.0.0.1:${server.address().port}`;await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());await page.goto(origin);
 const login=async()=>{await page.getByLabel('프로그램 아이디',{exact:true}).fill('kitsnode');await page.getByLabel('프로그램 비밀번호',{exact:true}).fill('synthetic-only');await page.getByRole('button',{name:'로그인',exact:true}).click();};
 await page.getByText('로그인 후 광고주를 연결하세요.').waitFor();assert.equal(transportCalls.length,0);await login();
 await page.getByLabel('광고주 선택').selectOption(scopeA);await page.getByLabel('추가 요청사항').waitFor();assert.equal(await page.getByLabel('추가 요청사항').inputValue(),'첫 광고주 요청');
 await page.getByLabel('추가 요청사항').fill('저장한 첫 광고주 요청');await page.getByRole('button',{name:'요청사항 저장'}).click();await page.getByText('요청사항을 저장했습니다. 최신 내용을 다시 불러와 주세요.').waitFor();assert.equal(saves,1);
 await page.getByRole('button',{name:'요청사항 다시 불러오기'}).click();await page.waitForFunction(()=>document.querySelector('section[aria-label="광고주 요청사항"] textarea')?.value==='저장한 첫 광고주 요청');await page.getByLabel('추가 요청사항').fill('남기면 안 되는 초안');
 holdList=true;holdLogout=true;const entered=new Promise(resolve=>listEntered=resolve);await page.getByRole('button',{name:'새로고침',exact:true}).click();await entered;await page.getByRole('button',{name:'로그아웃',exact:true}).click();
 await page.getByText('로그인 후 광고주를 연결하세요.').waitFor();assert.equal(await page.locator('textarea').count(),0);assert.equal(await page.getByLabel('광고주 선택').count(),0);assert.equal(await page.getByText('남기면 안 되는 초안').count(),0);
 scope=scopeB;releaseList();releaseLogout();await Promise.allSettled([...pending]);await page.getByText('로그아웃했습니다.',{exact:true}).waitFor();assert.equal(await page.getByLabel('광고주 선택').count(),0);
 holdLogout=false;await login();await page.getByLabel('광고주 선택').selectOption(scopeB);await page.getByLabel('추가 요청사항').waitFor();assert.equal(await page.getByLabel('추가 요청사항').inputValue(),'');assert.equal(await page.locator('option', {hasText:'1234'}).count(),0);assert.equal(await page.getByText('남기면 안 되는 초안').count(),0);
 assert.equal(await page.evaluate(()=>JSON.stringify(document.body.innerText).includes('MAIN-ONLY-SYNTHETIC-TOKEN')),false);assert.equal(await page.evaluate(()=>document.body.innerText.includes('fixture@example.invalid')),false);assert.deepEqual(errors,[]);await lifecycle.shutdown();
});
