import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const require=createRequire(import.meta.url),playwrightPath=process.env.KITS_PLAYWRIGHT_PATH;
const path=name=>fileURLToPath(new URL(name,import.meta.url));
test('review console shows settings and keeps start disabled while allowing stop', {skip:!playwrightPath,timeout:30000},async t=>{
 const {chromium}=require(playwrightPath);
 const built=await build({entryPoints:[path('./fixtures/autobid-core-browser.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',logLevel:'silent',alias:{'@/lib/autobid-time-windows-candidate.mjs':path('../src/lib/autobid-time-windows-candidate.mjs')}});
 const server=createServer((req,res)=>{if(req.url==='/app.js'){res.writeHead(200,{'content-type':'application/javascript'});return res.end(built.outputFiles[0].text)}res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end('<!doctype html><html lang="ko"><div id="root"></div><script src="/app.js"></script></html>')});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)}));
 const origin=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});t.after(()=>browser.close());
 const page=await browser.newPage();page.setDefaultTimeout(3000);page.on('pageerror',e=>process.stderr.write(String(e)+'\n'));await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());await page.goto(origin);
 await page.locator('select').first().selectOption('11111111-1111-4111-8111-111111111111');await page.getByRole('button',{name:'설정과 결과 확인'}).click();
 await page.getByText('기존 600원 → 제안 700원').waitFor();assert.equal(await page.getByLabel('PC 목표').inputValue(),'2');assert.equal(await page.getByLabel('모바일 목표').inputValue(),'3');
 assert.equal(await page.getByRole('button',{name:'시작',exact:true}).isDisabled(),true);await page.getByRole('button',{name:'중지 요청'}).click();
 await page.getByText('중지 요청을 처리했습니다. 전송 중인 요청이 완료될 수 있으니 결과를 다시 확인해 주세요.').waitFor();
 const calls=await page.evaluate(()=>window.coreFixture.calls);assert.deepEqual(calls.map(x=>x.action),['view','stop']);assert.deepEqual(Object.keys(calls[1]).sort(),['action','operationId','productId']);

});
