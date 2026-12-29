'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fixture=require('./fixture-browser-server.cjs');

const clock='2026-12-21T11:30:00+09:00';
const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222',connectionId:'33333333-3333-4333-8333-333333333333'};
const settings={minBid:100,maxBid:1000,maxChange:50,dailyBudget:10000,windows:[{day:1,startMinute:600,endMinute:720,pcRank:1,mobileRank:2,maxBid:900}]};
const items=[1,2].map(n=>({campaignId:'cmp-one',groupId:'grp-'+n,productId:'nad-'+n,name:'상품 '+n,campaignName:'검증 캠페인',groupName:'그룹 '+n,currentBid:100,draft:settings,state:null,providerStatus:'PAUSED'}));

function stub(mode,events){
 const catalog=items.map((item,i)=>mode==='cross-campaign'&&i===1?{...item,campaignId:'cmp-two',campaignName:'다른 캠페인'}:item);
 const profiles=catalog.map((item,i)=>({campaignId:item.campaignId,groupId:item.groupId,productId:item.productId,id:'55555555-5555-4555-8555-55555555555'+i,revision:1,name:'기존 설정 '+i,settings,representativeKeyword:'기존 키워드 '+i,searchSurface:'shopping',device:'pc',schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'stop_ad'},selected:true}));
 const started=new Set(),plans=new Map();
 return async(channel,input)=>{
  events.push({channel,input});
  const scope=Object.fromEntries(['campaignId','groupId','productId','profileId'].filter(k=>input[k]).map(k=>[k,input[k]]));
  const base={status:'ready',...identity,...scope};
  if(channel==='portfolio')return {...base,items:catalog,unavailableProducts:[],observedAtMs:Date.parse(clock)};
  if(channel==='profiles'&&input.action==='overview')return {...base,items:profiles};
  if(channel==='profiles'&&input.action==='save'){
   const p={...input,id:input.profileId,revision:1,selected:false};profiles.push(p);return {...base,item:p};
  }
  if(channel==='profiles'&&input.action==='select'){
   const p=profiles.find(p=>p.id===input.profileId);
   profiles.filter(q=>q.groupId===p.groupId).forEach(q=>q.selected=false);
   p.selected=true;p.revision++;return {...base,item:p};
  }
  if(channel==='campaign')return {...base,campaignEnabled:false,writeEnabled:true,inFlight:false,automationRunning:false,enabledGroups:[]};
  if(channel==='group')return {...base,campaignEnabled:false,groupEnabled:profiles.some(p=>p.groupId===input.groupId&&started.has(p.id)),adEnabled:profiles.some(p=>p.groupId===input.groupId&&started.has(p.id)),writeEnabled:true,automationRunning:false,inFlight:false};
  if(channel==='schedule')return {...base,record:started.has(input.profileId)?{phase:'off_confirmed',profileRevision:2,updatedAtMs:Date.parse(clock)}:null};
  if(channel==='preflight')return {...base,mode:'read_only',profileRevision:input.expectedProfileRevision,checkedAtMs:Date.parse(clock)};
  if(channel==='cross'&&['prepare','preview'].includes(input.action)){
   const p=profiles.find(p=>p.groupId===input.anchorGroupId&&p.selected);
   const groups=[{groupId:p.groupId,productId:p.productId,groupEnabled:false,profileId:p.id,profileRevision:p.revision,representativeKeyword:p.representativeKeyword,profileName:p.name,add:[],remove:[],preserve:[]}];
   const plan={id:p.id,version:1,expiresAtMs:Date.parse(clock)+60000,groups};
   plans.set(p.id,plan);return {...base,[input.action==='preview'?'preview':'plan']:plan};
  }
  if(channel==='cross'&&input.action==='confirm')return {...base,plan:{...plans.get(input.planId),status:'confirmed'}};
  if(channel==='cross'&&input.action==='apply')return {...base,applied:true};
  if(channel==='start'){
   assert.equal(input.reservationOnly,true);
   assert.equal(input.manageAdvertising,true);
   if(mode==='failure'&&input.productId==='nad-2')return {status:'unavailable'};
   started.add(input.profileId);
   return {...base,profileRevision:input.expectedProfileRevision,automationState:'reserved',advertisingScheduleArmed:true,advertisingSchedulePhase:'off_confirmed'};
  }
  throw Error('Unexpected request '+channel+'/'+input.action);
 };
}

test('inline keyword, fixed action bar, preview has zero writes', {skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:22000},async t=>{
 const mode='success';
 const events=[];
 const page=await fixture(t,'weekly-reservation-sample.tsx',{clock,beforeGoto:page=>page.exposeFunction('reservationFixture',stub(mode,events))});
 await page.getByRole('checkbox',{name:'상품 1 선택',exact:true}).check();
 await page.getByRole('checkbox',{name:'상품 2 선택',exact:true}).check();
 await page.getByRole('button',{name:'선택 2개 예약',exact:true}).click();

 await page.locator('.wc tbody tr').first().waitFor();
 assert.equal(await page.locator('.wc tbody tr').count(),2);
 await page.getByLabel('대표 키워드',{exact:true}).fill('직접 수정한 키워드');
 for(const width of [1380,940,720]){
  await page.setViewportSize({width,height:790});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));const dims=await page.evaluate(()=>{
   const main=document.querySelector('#main-workspace'),bar=document.querySelector('.wc-save-area');
   const top=bar.getBoundingClientRect().top;
   main.scrollTop=main.scrollHeight;
   return [Math.round(main.getBoundingClientRect().bottom),Math.round(top),Math.round(bar.getBoundingClientRect().top),Math.round(bar.getBoundingClientRect().bottom)];
  });
  assert.ok(dims[0]<=dims[1]+1&&dims[2]===dims[1]&&dims[3]===790,JSON.stringify(dims));
 }
 await page.setViewportSize({width:1366,height:800});
 await page.getByLabel('시작 날짜',{exact:true}).fill('2026-12-22');
 await page.getByLabel('시작 시각',{exact:true}).fill('17:40');
 await page.getByLabel('종료 날짜',{exact:true}).fill('2026-12-23');
 await page.getByLabel('종료 시각',{exact:true}).fill('10:00');
 await page.getByLabel('최대 입찰가 (원)',{exact:true}).fill('1100');
 await page.getByRole('button',{name:'변경 내용 저장'}).click();
 if(mode==='cross-campaign'){
  await page.getByRole('status').waitFor();
  assert.equal(await page.locator('dialog').count(),0);return;
 }
 await page.locator('dialog').waitFor();
 const text=await page.locator('dialog').textContent();
 assert.ok(text.includes('직접 수정한 키워드'));
 assert.equal(events.filter(x=>x.input.action==='save').length,0);
});
