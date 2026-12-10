import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const require=createRequire(import.meta.url), pw=process.env.KITS_PLAYWRIGHT_PATH, chrome=process.env.KITS_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
test('advertiser profile saves selected permission without claiming actual Naver access',{skip:!pw,timeout:30000},async t=>{
 const stub=fileURLToPath(new URL('./fixtures/member-advertiser-client-stub.ts',import.meta.url));
 const built=await build({entryPoints:[fileURLToPath(new URL('./fixtures/member-advertiser-profile-browser.tsx',import.meta.url))],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',logLevel:'silent',loader:{'.css':'empty'},plugins:[{name:'stub-member-client',setup(b){b.onResolve({filter:/^@\/lib\/member-browser-client$/},()=>({path:stub}));}}]});
 const server=createServer((req,res)=>{if(req.url==='/app.js'){res.writeHead(200,{'content-type':'text/javascript'});return res.end(built.outputFiles[0].text)}res.writeHead(200,{'content-type':'text/html'});res.end('<div id="root"></div><script src="/app.js"></script>')});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const origin=`http://127.0.0.1:${server.address().port}`,browser=await require(pw).chromium.launch({headless:true,executablePath:chrome});t.after(()=>browser.close());const page=await browser.newPage();await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());await page.goto(origin);
 await page.locator('details.member-advertiser > summary').click();await page.getByLabel('광고주명').fill('합성 광고주');await page.getByLabel('광고 계정 ID').fill('123456');await page.getByLabel(/운영 관리/).check();await page.getByRole('button',{name:'광고주 정보 저장'}).click();
 await page.getByText('광고주 정보를 저장했습니다. 네이버 권한은 별도로 확인해 주세요.').waitFor();assert.deepEqual(await page.evaluate(()=>window.advertiserFixture.row),{user_id:'11111111-1111-4111-8111-111111111111',advertiser_name:'합성 광고주',ad_account_id:'123456',desired_permission:'manage'});assert.match(await page.locator('details.member-advertiser > summary').innerText(),/합성 광고주 · 123456/);
 await page.locator('details.member-advertiser > summary').click();await page.locator('details.member-advertiser > summary').click();assert.equal(await page.getByLabel(/운영 관리/).isChecked(),true);
 await page.goto(`${origin}/?failread`);await page.getByText('불러오기 실패').waitFor();await page.locator('details.member-advertiser > summary').click();assert.equal(await page.getByRole('button',{name:'광고주 정보 저장'}).isDisabled(),true);await page.evaluate(()=>window.advertiserFixture.allowRead());await page.getByRole('button',{name:'다시 불러오기'}).click();await page.getByText('미등록').waitFor();assert.equal(await page.getByRole('button',{name:'광고주 정보 저장'}).isEnabled(),true);
});
