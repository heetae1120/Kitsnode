'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{createRequire}=require('node:module');
const playwrightPath=process.env.KITS_PLAYWRIGHT_PATH;
test('isolated Electron login sends credentials only to main and handles rejection, cancel, logout and re-login', {skip:!playwrightPath,timeout:30000},async t=>{
 const pw=createRequire(__filename)(playwrightPath),electron=require('electron');
 const app=await pw._electron.launch({executablePath:electron,args:[path.join(__dirname,'login-electron-fixture.cjs')]});t.after(()=>app.close().catch(()=>{}));const page=await app.firstWindow();page.setDefaultTimeout(4000);
 await page.getByLabel('프로그램 아이디').waitFor();assert.equal(await page.evaluate(()=>typeof process),'undefined');assert.equal(await page.evaluate(()=>typeof require),'undefined');
 await page.getByLabel('프로그램 아이디').fill('a@example.com');await page.getByLabel('프로그램 비밀번호').fill('wrong-fixture');await page.getByRole('button',{name:'로그인',exact:true}).click();await page.getByText('프로그램 아이디 또는 비밀번호를 확인해 주세요.').waitFor();assert.equal(await page.getByLabel('프로그램 비밀번호').inputValue(),'');
 await page.getByLabel('프로그램 비밀번호').fill('valid-fixture');await page.getByRole('button',{name:'로그인',exact:true}).click();await page.getByText('로그인했습니다. 광고계정 접근 권한은 조회 시 확인합니다.').waitFor();const status=await page.evaluate(()=>window.adminSession.status());assert.equal(status.status,'authenticated');assert.equal(JSON.stringify(status).includes('secret'),false);assert.equal(JSON.stringify(status).includes('valid-fixture'),false);
 await page.getByRole('button',{name:'로그아웃',exact:true}).click();await page.getByText('로그아웃했습니다.').waitFor();
 await page.getByLabel('프로그램 아이디').fill('slow@example.com');await page.getByLabel('프로그램 비밀번호').fill('valid-fixture');await page.getByRole('button',{name:'로그인',exact:true}).click();await page.getByRole('button',{name:'로그인 취소'}).click();await page.getByText('로그아웃했으나 세션 종료를 확인해야 합니다.').waitFor();await page.waitForTimeout(700);assert.equal(await page.getByText('로그인 완료 · 광고계정 접근 권한은 조회 시 확인합니다.',{exact:true}).count(),0);
 await page.getByLabel('프로그램 아이디').fill('b@example.com');await page.getByLabel('프로그램 비밀번호').fill('valid-fixture');await page.getByRole('button',{name:'로그인',exact:true}).click();await page.getByText('로그인했습니다. 광고계정 접근 권한은 조회 시 확인합니다.').waitFor();const after=await page.evaluate(()=>window.adminSession.status());assert.equal(after.actorId,'33333333-3333-4333-8333-333333333333');assert.notEqual(after.actorId,status.actorId);
});
