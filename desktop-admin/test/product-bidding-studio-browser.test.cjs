'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fixture=require('./fixture-browser-server.cjs');

test('new product and bid screens navigate without writes and save an overnight schedule without a wheel', {skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:30000}, async t=>{
 const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'};
 const scope={connectionId:'33333333-3333-4333-8333-333333333333',campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};
 const windows=[{day:0,startMinute:1020,endMinute:1200,pcRank:1,mobileRank:1,maxBid:1000}];
 const settings={minBid:50,maxBid:1000,maxChange:50,dailyBudget:10000,windows};
 let draftSettings=settings,draftRevision=1;
 const id='55555555-5555-4555-8555-555555555555';
 let profile={id,revision:1,name:'보조배터리 기본',settings,representativeKeyword:'보조배터리',searchSurface:'shopping',device:'pc',schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'stop_ad'},selected:true,updatedAt:'2026-12-22T00:00:00.000Z'};
 const actions=[];
 const page=await fixture(t,'product-bidding-studio-fixture.tsx',{viewport:{width:1440,height:1050},beforeGoto:page=>page.exposeFunction('studioRequest',async(channel,input)=>{
  const base={status:'ready',...identity,...scope};
  actions.push({channel,input});
  if(channel==='portfolio')return {...base,observedAtMs:Date.now(),unavailableProducts:[],items:[{...scope,name:'테스트 보조배터리',campaignName:'검증 캠페인',groupName:'첫 그룹',draft:settings,state:null,currentBid:100,providerStatus:null}]};
  if(channel==='profiles'&&['list','overview'].includes(input.action))return {...base,items:[{...profile,...scope}]};
  if(channel==='snapshot')return {...base,items:[profile]};
  if(channel==='draft')return {...base,loadId:id,revision:draftRevision,settings:draftSettings};
  if(channel==='draftSave'){draftSettings=input.settings;return {status:'saved',revision:++draftRevision};}
  if(channel==='profiles'&&input.action==='save'){assert.equal(input.expectedRevision,profile.revision);profile={...profile,...input,revision:2,selected:false};return {...base,item:profile};}
  if(channel==='profiles'&&input.action==='select'){profile={...profile,selected:true,revision:3};return {...base,item:profile};}
  if(channel==='requests')return {...base,preferences:null};
  throw Error('Unexpected request '+channel+'/'+input?.action);
 })});
 const products=page.getByRole('region',{name:'상품 목록',exact:true});
 await page.getByLabel('상품 검색',{exact:true}).fill('없는 상품');
 await products.getByText('검색 조건에 맞는 상품이 없습니다.').waitFor();
 await page.getByLabel('상품 검색',{exact:true}).fill('보조배터리');
 await products.getByRole('button',{name:/테스트 보조배터리/}).click();
 await page.getByRole('region',{name:'선택 상품 관리',exact:true}).getByRole('button',{name:'입찰 설정 열기',exact:true}).waitFor();
 assert.equal(await page.getByRole('region',{name:'캠페인별 저장 설정',exact:true}).count(),0);
 await page.screenshot({path:path.resolve(__dirname,'../../tmp/operation-console-redesign-20261222/products-studio.png'),fullPage:true});
 await page.getByRole('button',{name:'입찰 설정 열기',exact:true}).click();
 await page.getByRole('complementary',{name:'저장 설정과 입찰 미리보기'}).getByRole('button',{name:/보조배터리 기본/}).waitFor();
 const start=page.getByLabel('시작 시각 직접 입력',{exact:true}),end=page.getByLabel('종료 시각 직접 입력',{exact:true});
 await start.fill('17:40');
 await end.fill('10:00');
 assert.equal(await page.getByRole('button',{name:'설정만 저장',exact:true}).isDisabled(),true);
 await page.getByLabel('다음 날 종료',{exact:true}).check();
 await page.getByText(/17:40~다음 날 10:00/).waitFor();
 assert.equal(await page.locator('.wheel-time-pair').count(),0);
 assert.equal(actions.filter(a=>a.channel==='draftSave'||a.input?.action==='save').length,0);
 await page.screenshot({path:path.resolve(__dirname,'../../tmp/operation-console-redesign-20261222/bidding-studio.png'),fullPage:true});
 await page.getByRole('button',{name:'설정만 저장',exact:true}).click();
 await page.waitForFunction(()=>document.body.textContent.includes('설정 저장됨')).catch(error=>{
  t.diagnostic(JSON.stringify(actions.map(a=>[a.channel,a.input?.action])));
  return page.getByRole('status').allTextContents().then(status=>{t.diagnostic(JSON.stringify(status));throw error;});
 });
 assert.deepEqual(profile.settings.windows.map(({day,startMinute,endMinute})=>({day,startMinute,endMinute})),[{day:0,startMinute:1060,endMinute:1440},{day:1,startMinute:0,endMinute:600}]);
 assert.equal(actions.filter(a=>a.input?.action==='save').length,1);
 assert.equal(actions.filter(a=>['start','stop','delete'].includes(a.input?.action)).length,0);
});

test('supplied bid layout shows only three bid inputs, saves changes without scheduling, and confirms the selected creative separately', {skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:30000}, async t=>{
 const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'};
 const scope={connectionId:'33333333-3333-4333-8333-333333333333',campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};
 const settings={minBid:100,maxBid:1000,maxChange:50,dailyBudget:10000,windows:[
  {day:0,startMinute:1060,endMinute:1440,pcRank:1,mobileRank:2,maxBid:1000},
  {day:1,startMinute:0,endMinute:600,pcRank:2,mobileRank:2,maxBid:700}
 ]};
 const id='55555555-5555-4555-8555-555555555555',schedule={mode:'dated',startDate:'2026-12-21',endDate:'2026-12-22',endAction:'stop_ad'};
 let profile={id,revision:1,name:'저장한 조건',settings,representativeKeyword:'보조배터리',searchSurface:'shopping',device:'pc',schedule,selected:true,updatedAt:'2026-12-22T00:00:00.000Z'},draft=settings,revision=1,creative=false,campaignEnabled=false;
 const actions=[];
 const page=await fixture(t,'product-bidding-studio-fixture.tsx',{query:'/?compact',viewport:{width:1440,height:1050},beforeGoto:page=>page.exposeFunction('studioRequest',async(channel,input)=>{
  const base={status:'ready',...identity,...scope};
  actions.push({channel,input});
  if(channel==='portfolio')return {...base,observedAtMs:Date.now(),unavailableProducts:[],items:[{...scope,name:'검증 보조배터리',campaignName:'확인 캠페인',groupName:'첫 그룹',draft:settings,state:null,currentBid:100,providerStatus:null}]};
  if(channel==='profiles'&&['list','overview'].includes(input.action))return {...base,items:[{...profile,...scope}]};
  if(channel==='snapshot')return {...base,items:[profile]};
  if(channel==='draft')return {...base,loadId:id,revision,settings:draft};
  if(channel==='draftSave'){draft=input.settings;return {status:'saved',revision:++revision};}
  if(channel==='profiles'&&input.action==='save'){profile={...profile,...input,revision:2,selected:false};return {...base,item:profile};}
  if(channel==='profiles'&&input.action==='select'){profile={...profile,selected:true,revision:3};return {...base,item:profile};}
  if(channel==='group'){
   if(input.action==='update'){assert.equal(input.target,'ad');creative=input.enabled;}
   return {...base,applied:input.action==='update',campaignEnabled,groupEnabled:false,adEnabled:creative,automationRunning:false,inFlight:false,writeEnabled:true,servingEligible:false,groupStatus:null,campaignStatus:null,adStatus:null,fetchedAtMs:Date.now()};
  }
  if(channel==='keywords')return {...base,period:'last30days',observedAtMs:Date.now(),truncated:false,rows:Array.from({length:12},(_,n)=>({keyword:'검색어 '+n,impressions:80,clicks:n,cost:0,directConversionRate:null}))};
  if(channel==='requests')return {...base,preferences:null};
  throw Error('Unexpected request '+channel+'/'+input?.action);
 })});
 await page.getByRole('region',{name:'상품 목록',exact:true}).getByRole('button',{name:/검증 보조배터리/}).click();
 await page.getByRole('button',{name:'입찰 설정 열기',exact:true}).click();
 const bid=page.getByRole('region',{name:'상품 입찰 설정',exact:true});
 const form=bid.locator('form.attached-bid-form');
 await form.getByRole('heading',{name:'상품·입찰 설정'}).waitFor();
 assert.equal(await form.locator('input').count(),3);
 assert.equal(await bid.locator('input[type=time], .wheel-time-pair').count(),0);
 await bid.getByRole('region',{name:'상품 키워드',exact:true}).locator('tbody tr').nth(9).waitFor();
 assert.equal(await bid.getByRole('region',{name:'상품 키워드',exact:true}).locator('tbody tr').count(),10);
 await form.getByLabel('최대 입찰가 (원)',{exact:true}).fill('900');
 await form.getByLabel('프로그램 일일 광고비 한도 (원)',{exact:true}).fill('18000');
 assert.equal(actions.filter(a=>a.input?.action==='save').length,0);
 await form.getByRole('button',{name:'설정 저장',exact:true}).click();
 await form.getByText('설정을 저장했습니다.',{exact:true}).waitFor();
 assert.deepEqual(profile.schedule,schedule);
 assert.equal(profile.settings.minBid,100);
 assert.equal(profile.settings.maxChange,50);
 assert.equal(profile.settings.dailyBudget,18000);
 assert.deepEqual(profile.settings.windows.map(w=>w.maxBid),[900,700]);
 const toggle=bid.getByRole('checkbox',{name:'선택 소재 ON',exact:true});
 await toggle.click();
 assert.equal(actions.filter(a=>a.channel==='group'&&a.input.action==='update').length,0);
 campaignEnabled=true;
 await bid.getByRole('button',{name:'소재 ON 확정',exact:true}).click();
 await bid.getByRole('status').filter({hasText:'캠페인과 그룹이 모두 OFF인지 확인하세요.'}).waitFor();
 assert.equal(actions.filter(a=>a.channel==='group'&&a.input.action==='update').length,0);
 campaignEnabled=false;
 await bid.getByRole('complementary',{name:'선택 상품 광고 상태',exact:true}).getByRole('button',{name:'다시 조회',exact:true}).click();
 await toggle.click();
 await bid.getByRole('button',{name:'소재 ON 확정',exact:true}).click();
 await bid.getByRole('status').filter({hasText:'상품 소재 ON 반영을 확인했습니다.'}).waitFor();
 assert.equal(await toggle.isChecked(),true);
 assert.equal(actions.filter(a=>['start','stop','delete'].includes(a.input?.action)).length,0);
 await page.screenshot({path:path.resolve(__dirname,'../../tmp/operation-console-redesign-20261222/attached-bid-verified.png'),fullPage:true});
 await form.getByRole('button',{name:'시작·예약으로',exact:true}).click();
 await page.getByRole('region',{name:'요일별 운영 구간',exact:true}).waitFor();
});
