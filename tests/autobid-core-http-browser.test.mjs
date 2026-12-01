import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {createAutobidCoreHttp} from '../keyword-api/src/autobid-core-http.mjs';
const require=createRequire(import.meta.url),playwrightPath=process.env.KITS_PLAYWRIGHT_PATH;
const path=name=>fileURLToPath(new URL(name,import.meta.url));
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',sid='44444444-4444-4444-8444-444444444444',productId='33333333-3333-4333-8333-333333333333',operationId='55555555-5555-4555-8555-555555555555',proxyOrigin='https://fixture.invalid';
async function setup(t,{holdView,failView=false,stopFlight=false,malformedStop=false,isolated=false}={}){
 const built=await build({entryPoints:[path('./fixtures/autobid-core-http-browser.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',logLevel:'silent'});
 let rule={revision:1,minBid:50,maxBid:1000,maxChange:100,windows:[{day:0,startMinute:540,endMinute:1080,pcRank:2,mobileRank:3,maxBid:900}]};
 const product={id:productId,account:'계정 A',campaign:'캠페인 A',group:'그룹 A',product:'상품 A'},calls=[];
 let running=false,controlVersion=7;const ok={ok:true,mode:'review',execution:'disabled'};
 const authorized=a=>a.actor.id===owner&&a.actor.sessionId===sid&&a.productId===productId;
 const store={
  view:async a=>{calls.push(['view',a]);if(holdView)await holdView();if(failView||!authorized(a))return null;return {...ok,product,rule,controlVersion,status:running?'running':'stopped',running,inFlight:false,canStart:isolated&&!running,result:{at:1800000000000,currentBid:600,proposedBid:700,outcome:'calculated',reason:'모의 판단',afterStop:false,attemptRuleRevision:4,attemptControlVersion:7,attemptProduct:'시험 상품',matchesCurrentRule:true}}},
  save:async a=>{calls.push(['save',a]);if(!authorized(a)||a.expectedRevision!==rule.revision)return null;rule={...a.rule,revision:rule.revision+1};return ok},
  start:async a=>{calls.push(['start',a]);if(!isolated||!authorized(a)||running||a.expectedRevision!==rule.revision||a.expectedControlVersion!==controlVersion)return null;running=true;controlVersion++;return ok},
  stop:async a=>{calls.push(['stop',a]);if(!authorized(a))return null;running=false;controlVersion++;return {...ok,...(malformedStop?{}:{inFlight:stopFlight})}}
 };
 const handler=createAutobidCoreHttp({enabled:true,origin:proxyOrigin,verifySession:async token=>token==='token-owner'||token==='token-new'?{id:owner,sessionId:sid}:token==='token-other'?{id:other,sessionId:sid}:null,allowRequest:async()=>true,store,allowIsolatedControl:isolated});
 const server=createServer(async(req,res)=>{
  if(req.url==='/app.js'){res.writeHead(200,{'content-type':'application/javascript'});return res.end(built.outputFiles[0].text)}
  if(req.url==='/api'){
   const chunks=[];for await(const c of req)chunks.push(c);
   try{const response=await handler(new Request('https://fixture.invalid/api',{method:'POST',headers:{origin:proxyOrigin,authorization:req.headers.authorization||'','content-type':'application/json'},body:Buffer.concat(chunks)}));res.writeHead(response.status,{'content-type':'application/json'});return res.end(await response.text())}catch{res.writeHead(500);return res.end()}
  }
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end('<!doctype html><div id="root"></div><script src="/app.js"></script>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)}));
 const origin=`http://127.0.0.1:${server.address().port}`,browser=await require(playwrightPath).chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});t.after(()=>browser.close());
 const page=await browser.newPage();page.on('pageerror',e=>process.stderr.write(`browser error: ${e.message}\n`));page.setDefaultTimeout(5000);const blocked=[];await page.route('**/*',route=>{if(new URL(route.request().url()).origin===origin)return route.continue();blocked.push(route.request().url());return route.abort()});
 await page.goto(origin);return {page,origin,calls,blocked};
}
async function load(page){await page.locator('select').first().selectOption(productId);await page.getByRole('button',{name:'설정과 결과 확인'}).click();await page.getByText('최신 설정과 결과를 불러왔습니다.').waitFor()}
test('review UI and actual HTTP boundary save settings and stop without enabling execution',{skip:!playwrightPath,timeout:30000},async t=>{
 const {page,calls,blocked}=await setup(t);await load(page);
 assert.equal(await page.getByRole('button',{name:'시작',exact:true}).isDisabled(),true);await page.getByText('모의 판단').waitFor();
 await page.getByLabel('전체 최대 입찰가').fill('1200');await page.getByRole('button',{name:'설정 저장'}).click();await page.getByText('설정 요청을 처리했습니다. 최신 설정을 다시 확인해 주세요.').waitFor();
 assert.equal(calls.find(x=>x[0]==='save')[1].rule.maxBid,1200);assert.equal(calls.find(x=>x[0]==='save')[1].expectedRevision,1);
 await page.getByRole('button',{name:'설정과 결과 확인'}).click();await page.getByText('최신 설정과 결과를 불러왔습니다.').waitFor();assert.equal(await page.getByLabel('전체 최대 입찰가').inputValue(),'1200');
 await page.getByRole('button',{name:'중지 요청'}).click();await page.getByText('중지 요청을 처리했습니다. 현재 확인된 전송 중인 요청은 없습니다. 상태를 다시 확인해 주세요.').waitFor();assert.equal(Object.hasOwn(calls.find(x=>x[0]==='stop')[1],'observedRevision'),false);
 const status=await page.evaluate(async({productId,operationId})=>(await fetch('/api',{method:'POST',headers:{authorization:'Bearer token-owner','content-type':'application/json'},body:JSON.stringify({action:'start',productId,operationId,expectedRevision:2,expectedControlVersion:7})})).status,{productId,operationId});assert.equal(status,409);
 assert.deepEqual(calls.map(x=>x[0]),['view','save','view','stop']);assert.deepEqual(blocked,[]);
});
test('stop works during pending view and reports that an in-flight request may finish',{skip:!playwrightPath,timeout:30000},async t=>{
 let release,arrived;const held=new Promise(r=>{release=r}),seen=new Promise(r=>{arrived=r});
 const {page,calls,blocked}=await setup(t,{holdView:async()=>{arrived();await held},stopFlight:true});
 await page.locator('select').first().selectOption(productId);await page.getByRole('button',{name:'설정과 결과 확인'}).click();await seen;
 await page.getByRole('button',{name:'중지 요청'}).click();await page.getByText('중지 요청을 처리했습니다. 전송 중인 요청이 완료될 수 있으니 결과를 다시 확인해 주세요.').waitFor();release();
 assert.deepEqual(calls.map(x=>x[0]),['view','stop']);assert.equal(await page.getByText('시간대와 입찰 한도').count(),0);assert.deepEqual(blocked,[]);
});
test('stop remains available after a failed view and an unverified result stays unknown',{skip:!playwrightPath,timeout:30000},async t=>{
 const {page,calls}=await setup(t,{failView:true,malformedStop:true});await page.locator('select').first().selectOption(productId);
 await page.getByRole('button',{name:'설정과 결과 확인'}).click();await page.getByText('설정과 결과를 확인하지 못했습니다. 다시 조회해 주세요.').waitFor();
 await page.getByRole('button',{name:'중지 요청'}).click();await page.getByText('중지 여부와 전송 중인 요청을 확인하지 못했습니다. 현재 상태를 다시 확인해 주세요.').waitFor();
 assert.deepEqual(calls.map(x=>x[0]),['view','stop']);
});
test('another member is refused and a changed session cannot expose a pending view',{skip:!playwrightPath,timeout:30000},async t=>{
 let release,arrived;const held=new Promise(r=>{release=r}),seen=new Promise(r=>{arrived=r});
 const {page,calls,blocked}=await setup(t,{holdView:async()=>{arrived();await held}});await page.locator('select').first().selectOption(productId);await page.getByRole('button',{name:'설정과 결과 확인'}).click();await seen;await page.evaluate(()=>window.changeCoreMember());release();
 await page.getByText('설정과 결과를 확인하지 못했습니다. 다시 조회해 주세요.').waitFor();assert.equal(await page.getByText('시간대와 입찰 한도').count(),0);
 const status=await page.evaluate(async productId=>(await fetch('/api',{method:'POST',headers:{authorization:'Bearer token-other','content-type':'application/json'},body:JSON.stringify({action:'view',productId})})).status,productId);assert.equal(status,409);assert.equal(calls.filter(x=>x[0]==='save').length,0);assert.deepEqual(blocked,[]);
});

test('isolated injected server supports save, start, state, stop and result without external requests',{skip:!playwrightPath,timeout:30000},async t=>{
 const {page,calls,blocked}=await setup(t,{isolated:true});await load(page);await page.getByLabel('전체 최대 입찰가').fill('1200');await page.getByRole('button',{name:'설정 저장'}).click();await page.getByText('설정 요청을 처리했습니다. 최신 설정을 다시 확인해 주세요.').waitFor();await page.getByRole('button',{name:'설정과 결과 확인'}).click();await page.getByText('최신 설정과 결과를 불러왔습니다.').waitFor();await page.getByRole('button',{name:'시작',exact:true}).click();await page.getByText('시작 요청을 처리했습니다. 현재 상태를 다시 확인해 주세요.').waitFor();await page.getByRole('button',{name:'설정과 결과 확인'}).click();await page.getByText('실행 중',{exact:true}).waitFor();await page.getByText('모의 판단').waitFor();await page.getByRole('button',{name:'중지 요청'}).click();await page.getByText('중지 요청을 처리했습니다. 현재 확인된 전송 중인 요청은 없습니다. 상태를 다시 확인해 주세요.').waitFor();await page.getByRole('button',{name:'설정과 결과 확인'}).click();await page.getByText('중지됨',{exact:true}).waitFor();assert.deepEqual(calls.map(c=>c[0]),['view','save','view','start','view','stop','view']);assert.equal(calls.find(c=>c[0]==='start')[1].expectedRevision,2);assert.equal(calls.find(c=>c[0]==='start')[1].expectedControlVersion,7);assert.deepEqual(blocked,[]);
});
