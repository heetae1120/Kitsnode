import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const require=createRequire(import.meta.url),playwrightPath=process.env.KITS_PLAYWRIGHT_PATH;
const path=name=>fileURLToPath(new URL(name,import.meta.url));
const scope='11111111-1111-4111-8111-111111111111';
const terms={scopeId:scope,revision:3,account:'계정 A',campaign:'캠페인 A',group:'그룹 A',product:'상품 A',minBid:50,maxBid:1000,maxChange:10,windows:[{day:0,startMinute:540,endMinute:1080,pcRank:2,mobileRank:3,maxBid:900}]};
const policy={version:'draft-v1',hash:'a'.repeat(64),text:'테스트용 실제 자동입찰 동의 문안'};
const envelope={ok:true,mode:'draft_only',execution:'disabled'};
async function setup(t){
 const built=await build({entryPoints:[path('./fixtures/autobid-member-consent-browser.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',logLevel:'silent',alias:{'@/lib/member-browser-client':path('./fixtures/autobid-member-auth-browser.ts'),'next/link':path('./fixtures/ad-connection-link-stub.tsx')}});
 const server=createServer((req,res)=>{if(req.url==='/app.js'){res.writeHead(200,{'content-type':'application/javascript'});return res.end(built.outputFiles[0].text)}res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end('<!doctype html><div id="root"></div><script src="/app.js"></script>')});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)}));
 const origin=`http://127.0.0.1:${server.address().port}`;
 const browser=await require(playwrightPath).chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});t.after(()=>browser.close());
 const page=await browser.newPage();page.setDefaultTimeout(5000);return {page,origin};
}
async function mockNetwork(page,origin,{holdView}={}){
 const calls=[],blocked=[];
 await page.route('**/*',async route=>{
  const request=route.request(),url=request.url();if(new URL(url).origin===origin)return route.continue();
  if(url!=='https://bjpguxwqxlsteektkhwf.supabase.co/functions/v1/kitsnode-autobid-live-consent'){blocked.push(url);return route.abort()}
  const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'authorization, content-type'};
  if(request.method()==='OPTIONS')return route.fulfill({status:204,headers});
  const body=request.postDataJSON(),authorization=request.headers().authorization;calls.push({body,authorization});
  if(body.action==='view'&&holdView)await holdView();
  const data=body.action==='list'?{...envelope,scopes:authorization==='Bearer token-a'?[{scopeId:scope,account:terms.account,campaign:terms.campaign,group:terms.group,product:terms.product}]:[]}:
   body.action==='view'?{...envelope,terms,policy}:{...envelope,replayed:false};
  return route.fulfill({status:200,headers,contentType:'application/json',body:JSON.stringify(data)});
 });
 return {calls,blocked};
}
async function selectTarget(page){await page.getByRole('button',{name:'동의 대상 확인'}).click();await page.getByLabel('상품 선택').selectOption(scope)}
test('member explicitly reviews and accepts exact terms, then revokes',{skip:!playwrightPath,timeout:30000},async t=>{
 const {page,origin}=await setup(t),{calls,blocked}=await mockNetwork(page,origin);await page.goto(origin);await selectTarget(page);
 await page.getByRole('button',{name:'조건 불러오기'}).click();await page.getByText('테스트용 실제 자동입찰 동의 문안').waitFor();
 for(const text of ['계정 A','상품 A','PC 2위','모바일 3위','900원'])assert.ok(await page.getByText(text,{exact:false}).count(),text);
 const accept=page.getByRole('button',{name:'동의하기'});assert.equal(await accept.isDisabled(),true);await page.getByLabel('위 조건과 동의 내용을 확인했습니다.').check();await accept.click();
 await page.getByText('요청을 처리했습니다. 현재 상태는 다시 확인해 주세요.').waitFor();
 const revoked=page.waitForResponse(response=>response.url().endsWith('/kitsnode-autobid-live-consent')&&response.request().method()==='POST'&&response.request().postDataJSON()?.action==='revoke');
 await page.getByRole('button',{name:'동의 철회 요청'}).click();assert.equal((await revoked).status(),200);
 assert.deepEqual(calls.map(x=>x.body.action),['list','view','accept','revoke']);
 assert.deepEqual(calls[2].body.terms,terms);assert.equal(calls[2].body.accepted,true);assert.equal(calls[2].body.hash,policy.hash);
 assert.deepEqual(Object.keys(calls[3].body).sort(),['accepted','action','operationId','scopeId']);assert.equal(calls[3].body.accepted,false);assert.ok(calls.every(x=>x.authorization==='Bearer token-a'));assert.deepEqual(blocked,[]);
});
test('session changes discard a pending view and prevent stale acceptance',{skip:!playwrightPath,timeout:30000},async t=>{
 const {page,origin}=await setup(t);let releaseView;const held=new Promise(resolve=>{releaseView=resolve});let received;const arrived=new Promise(resolve=>{received=resolve});
 const {calls,blocked}=await mockNetwork(page,origin,{holdView:async()=>{received();await held}});await page.goto(origin);await selectTarget(page);
 await page.getByRole('button',{name:'조건 불러오기'}).click();await arrived;await page.evaluate(()=>window.switchAutobidMember());releaseView();
 await page.getByRole('button',{name:'동의 대상 확인'}).click();await page.getByText('동의할 수 있는 자동입찰 설정이 없습니다.').waitFor();
 assert.equal(await page.getByText('테스트용 실제 자동입찰 동의 문안').count(),0);assert.equal(await page.getByRole('button',{name:'동의하기'}).count(),0);assert.equal(calls.filter(x=>x.body.action==='accept').length,0);assert.equal(calls.at(-1).authorization,'Bearer token-b');assert.deepEqual(blocked,[]);
});
test('same user with a changed token cannot accept previously viewed conditions',{skip:!playwrightPath,timeout:30000},async t=>{
 const {page,origin}=await setup(t),{calls}=await mockNetwork(page,origin);await page.goto(origin);await selectTarget(page);await page.getByRole('button',{name:'조건 불러오기'}).click();await page.getByLabel('위 조건과 동의 내용을 확인했습니다.').check();
 await page.evaluate(()=>window.refreshAutobidTokenSilently());await page.getByRole('button',{name:'동의하기'}).click();await page.getByText('요청 결과를 확인하지 못했습니다. 조건과 상태를 다시 확인해 주세요.').waitFor();
 assert.equal(calls.filter(x=>x.body.action==='accept').length,0);
});
