import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const require=createRequire(import.meta.url),pw=process.env.KITS_PLAYWRIGHT_PATH,chrome=process.env.KITS_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
test('new privacy notice is acknowledged separately without fabricating terms or collection consent',{skip:!pw,timeout:30000},async t=>{
 const built=await build({entryPoints:[fileURLToPath(new URL('./fixtures/member-privacy-notice-candidate-browser.tsx',import.meta.url))],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',logLevel:'silent'});
 const server=createServer((req,res)=>{if(req.url==='/app.js'){res.writeHead(200,{'content-type':'text/javascript'});return res.end(built.outputFiles[0].text)}res.writeHead(200,{'content-type':'text/html'});res.end('<div id="root"></div><script src="/app.js"></script>')});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const origin=`http://127.0.0.1:${server.address().port}`,browser=await require(pw).chromium.launch({headless:true,executablePath:chrome});t.after(()=>browser.close());const page=await browser.newPage();await page.goto(origin);
 await page.getByRole('heading',{name:'개인정보 처리방침 변경 안내'}).waitFor();assert.equal(await page.getByRole('button',{name:'확인',exact:true}).isDisabled(),true);await page.getByRole('checkbox').check();await page.getByRole('button',{name:'확인',exact:true}).click();await page.getByRole('heading',{name:'개인정보 처리방침 변경 안내'}).waitFor({state:'detached'});
 assert.deepEqual(await page.evaluate(()=>window.privacyCalls),[{name:'kitsnode_privacy_notice_followup_pending_candidate',args:undefined},{name:'kitsnode_acknowledge_privacy_notice_candidate',args:{p_expected_user:'member',p_acknowledged:true}}]);
});
