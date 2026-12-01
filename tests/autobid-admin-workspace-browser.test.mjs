import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const require=createRequire(import.meta.url), playwrightPath=process.env.KITS_PLAYWRIGHT_PATH;
test('account and section changes discard the previous injected panel state', {skip:!playwrightPath,timeout:30000}, async t=>{
  const built=await build({entryPoints:[fileURLToPath(new URL('./fixtures/autobid-admin-workspace-browser.tsx',import.meta.url))],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',logLevel:'silent'});
  const server=createServer((req,res)=>{if(req.url==='/app.js'){res.writeHead(200,{'content-type':'application/javascript'});return res.end(built.outputFiles[0].text)}res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end('<!doctype html><html lang="ko"><div id="root"></div><script src="/app.js"></script></html>')});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)}));
  const origin=`http://127.0.0.1:${server.address().port}`,browser=await require(playwrightPath).chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});t.after(()=>browser.close());
  const page=await browser.newPage();page.setDefaultTimeout(3000);await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());await page.goto(origin);
  await page.getByLabel('광고주와 광고계정').selectOption('first');await page.getByLabel('임시 메모').fill('first private draft');
  await page.getByLabel('광고주와 광고계정').selectOption('second');await page.getByText('격리 패널: second').waitFor();assert.equal(await page.getByLabel('임시 메모').inputValue(),'');
  await page.getByLabel('임시 메모').fill('second private draft');await page.getByRole('button',{name:'자동입찰'}).click();assert.equal(await page.getByLabel('임시 메모').inputValue(),'');
  await page.getByRole('button',{name:'보고서'}).click();await page.getByText('자동 발송은 연결되어 있지 않습니다.',{exact:false}).waitFor();
  await page.getByLabel('광고주와 광고계정').selectOption('first');assert.equal(await page.getByLabel('임시 메모').inputValue(),'');
});
