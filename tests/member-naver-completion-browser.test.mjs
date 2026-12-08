import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const require=createRequire(import.meta.url),pw=process.env.KITS_PLAYWRIGHT_PATH,chrome=process.env.KITS_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
for(const existing of [false,true]) test(`Naver ${existing?'existing':'new'} member completes profile and retries`,{skip:!pw,timeout:30000},async t=>{
 const built=await build({entryPoints:[fileURLToPath(new URL('./fixtures/member-naver-completion-browser.tsx',import.meta.url))],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',logLevel:'silent'});
 const server=createServer((req,res)=>{if(req.url==='/app.js'){res.writeHead(200,{'content-type':'text/javascript'});return res.end(built.outputFiles[0].text)}res.writeHead(200,{'content-type':'text/html'});res.end('<div id="root"></div><script src="/app.js"></script>')});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const origin=`http://127.0.0.1:${server.address().port}`,browser=await require(pw).chromium.launch({headless:true,executablePath:chrome});t.after(()=>browser.close());const page=await browser.newPage();await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());await page.goto(origin+(existing?'/?existing':''));
 await page.getByRole('heading',{name:'회원 정보를 완성해 주세요'}).waitFor();assert.equal(await page.getByLabel('아이디').count(),0);
 if(!existing){await page.getByLabel('이름',{exact:true}).fill('Test');await page.getByLabel('휴대폰 번호',{exact:true}).fill('01012345678')}else assert.equal(await page.getByLabel('이름',{exact:true}).count(),0);
 await page.getByLabel('연락 이메일',{exact:true}).fill('user@example.test');await page.getByLabel('만 14세 이상입니다.').check();assert.equal(await page.getByRole('button',{name:'회원 정보 저장'}).isDisabled(),true);await page.getByLabel('회원 정보 수집 및 이용에 동의합니다.').check();await page.getByRole('button',{name:'회원 정보 저장'}).click();await page.getByRole('alert').waitFor();assert.equal(await page.getByLabel('연락 이메일',{exact:true}).inputValue(),'user@example.test');await page.getByRole('button',{name:'회원 정보 저장'}).click();await page.getByText('저장 완료').waitFor();
});
