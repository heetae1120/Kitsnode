import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const require=createRequire(import.meta.url),pw=process.env.KITS_PLAYWRIGHT_PATH;
test('member account controls remain unique across logout and subsequent logins',{skip:!pw,timeout:30000},async t=>{
 const env={NODE_ENV:'development',NEXT_PUBLIC_MEMBER_AUTH_ENABLED:'true',NEXT_PUBLIC_MEMBER_AUTH_PROJECT_REF:'abcdefghijklmnopqrst',NEXT_PUBLIC_MEMBER_AUTH_URL:'https://abcdefghijklmnopqrst.supabase.co',NEXT_PUBLIC_MEMBER_AUTH_PUBLISHABLE_KEY:'sb_publishable_synthetic',NEXT_PUBLIC_MEMBER_AUTH_SIGNUP_ENABLED:'true',NEXT_PUBLIC_MEMBER_AUTH_NAVER_ENABLED:'true',NEXT_PUBLIC_MEMBER_AUTH_NAVER_LINK_ENABLED:'false',NEXT_PUBLIC_NAVER_SIGNUP_BOUNDARY:'false',NEXT_PUBLIC_NAVER_AGREEMENT_ENABLED:'false',NEXT_PUBLIC_MEMBER_EMAIL_PROFILE_ENABLED:'false',NEXT_PUBLIC_SELF_WITHDRAW_ENABLED:'true',NEXT_PUBLIC_MEMBER_USERNAME_ENABLED:'false',NEXT_PUBLIC_BASE_PATH:''};
 const fakeClient=`const listeners=new Set();let current=null;const user={id:'00000000-0000-4000-8000-000000000001',identities:[{provider:'custom:naver'}]};window.syntheticSignOut=()=>{current=null;for(const fn of listeners)fn('SIGNED_OUT',null)};window.syntheticSignIn=()=>{current={user,access_token:'synthetic'};for(const fn of listeners)fn('SIGNED_IN',current)};const auth={onAuthStateChange(fn){listeners.add(fn);return {data:{subscription:{unsubscribe(){listeners.delete(fn)}}}}},signOut:async()=>{current=null;for(const fn of listeners)fn('SIGNED_OUT',null);return {error:null}},getSession:async()=>({data:{session:current},error:null}),signInWithOAuth:async()=>({error:null})};const client={auth,from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:null,error:null})})})})};export const memberBrowserClient=()=>client;export const takeNaverProviderCallback=()=>null;`;
 const fakeConsent=`export const MEMBER_TERMS_VERSION='terms',MEMBER_PRIVACY_VERSION='privacy';export const bindConsentToUser=(c)=>c.accept;export const createMemberConsent=()=>({hasCurrent:async()=>({ok:true,accepted:true}),hasAny:async()=>({ok:true,accepted:true}),accept:async()=>({ok:true})});`;
 const mocks={client:fakeClient,consent:fakeConsent,withdraw:`export const selfWithdrawalAvailable=async()=>true;export const requestSelfWithdrawal=async()=>({ok:true});`,nextlink:`import React from 'react';export default function Link(props){return React.createElement('a',props)}`,style:'export default {}'};
 const bundle=await build({entryPoints:[fileURLToPath(new URL('./fixtures/member-menu-regression.tsx',import.meta.url))],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',logLevel:'silent',define:{'process.env':'{}',...Object.fromEntries(Object.entries(env).map(([k,v])=>['process.env.'+k,JSON.stringify(v)]))},plugins:[{name:'fixture',setup(b){b.onResolve({filter:/\.css$/},()=>({path:'style',namespace:'mock'}));b.onResolve({filter:/^next\/link$/},()=>({path:'nextlink',namespace:'mock'}));b.onResolve({filter:/^@\/lib\/member-browser-client$/},()=>({path:'client',namespace:'mock'}));b.onResolve({filter:/^@\/lib\/member-consent\.mjs$/},()=>({path:'consent',namespace:'mock'}));b.onResolve({filter:/^@\/lib\/member-self-withdraw\.mjs$/},()=>({path:'withdraw',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'js',resolveDir:fileURLToPath(new URL('.',import.meta.url))}))}}]});
 const browser=await require(pw).chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});t.after(()=>browser.close());const page=await browser.newPage();page.setDefaultTimeout(5000);const warnings=[];page.on('console',message=>{if(message.type()==='error'&&message.text().includes('same key'))warnings.push(message.text())});page.on('pageerror',e=>console.error('FIXTURE_ERROR',e.message));
 await page.route('https://example.test/**',r=>r.fulfill({status:200,contentType:r.request().url().includes('/app.js')?'text/javascript':'text/html',body:r.request().url().includes('/app.js')?bundle.outputFiles[0].text:'<div id="root"></div><script src="/app.js"></script>'}));
 await page.goto('https://example.test/');await page.waitForFunction(()=>typeof window.syntheticSignIn==='function');
 for(let i=0;i<4;i++){
  await page.evaluate(()=>window.syntheticSignIn());
  await page.getByRole('button',{name:'계정 정보 수정',exact:true}).first().waitFor();
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.member-menu[aria-labelledby="member-settings-title"] button').filter({hasText:'계정 정보 수정'}).count(),1);
  assert.equal(await page.locator('.member-menu[aria-labelledby="member-settings-title"] dialog.member-profile-dialog').count(),1);
  assert.equal(await page.getByRole('button',{name:'네이버 정보 다시 가져오기'}).count(),0);
  assert.equal(await page.locator('[aria-label="네이버 정보 확인"]').count(),0);
  const activity=page.getByRole('region',{name:'내 활동'});
  assert.equal(await activity.getByText('내 진단서',{exact:true}).count(),1);
  assert.equal(await activity.getByRole('link',{name:'광고 성과 분석'}).count(),0);
  assert.equal(await activity.getByRole('link',{name:'자동 입찰'}).count(),0);
  const settings=page.locator('.member-menu[aria-labelledby="member-settings-title"]');
  assert.equal(await settings.getByRole('button',{name:/광고주 계정/}).count(),1);
  assert.equal(await page.getByRole('button',{name:'로그아웃'}).count(),0);
  assert.equal(await settings.locator('[aria-label="회원 탈퇴"]').count(),0);
  assert.equal(await page.locator('.member-withdraw').count(),1);
  assert.equal(warnings.length,0, 'duplicate React keys detected');
  await page.evaluate(()=>window.syntheticSignOut());
  await page.getByRole('button',{name:'네이버로 시작하기'}).waitFor();
 }
});
