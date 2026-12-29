'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fixture=require('./fixture-browser-server.cjs');

const clock='2026-12-21T11:30:00+09:00';
const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222',connectionId:'33333333-3333-4333-8333-333333333333'};
const settings={minBid:100,maxBid:1000,maxChange:50,dailyBudget:10000,windows:[{day:1,startMinute:600,endMinute:720,pcRank:1,mobileRank:2,maxBid:900}]};
const items=Array.from({length:4},(_,n)=>n+1).map(n=>({campaignId:'cmp-one',groupId:'grp-'+n,productId:'nad-'+n,name:'상품 '+n,campaignName:'검증 캠페인',groupName:'그룹 '+n,currentBid:100,draft:settings,state:null,providerStatus:'PAUSED'}));

function stub(mode,events){
 const catalog=items.map((item,i)=>mode==='cross-campaign'&&i===1?{...item,campaignId:'cmp-two',campaignName:'다른 캠페인'}:item);
 const profiles=catalog.map((item,i)=>({campaignId:item.campaignId,groupId:item.groupId,productId:item.productId,id:'55555555-5555-4555-8555-'+String(100000000000+i),revision:1,name:'기존 설정 '+i,settings,representativeKeyword:'기존 키워드 '+i,searchSurface:'shopping',device:'pc',schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'stop_ad'},selected:true}));
 const started=new Set(),plans=new Map();
 return async(channel,input)=>{
  events.push({channel,input});
  const scope=Object.fromEntries(['campaignId','groupId','productId','profileId'].filter(k=>input[k]).map(k=>[k,input[k]]));
  const base={status:'ready',...identity,...scope};
  if(channel==='catalog'){
   await new Promise(r=>setTimeout(r,50));
   const rows=input.action==='campaigns'?[{id:'cmp-one',name:'캠페인',type:'SHOPPING'},{id:'cmp-one',name:'같은 캠페인',type:'SHOPPING'}]:input.action==='groups'?[1,2,3,4,5].map(n=>({id:'grp-'+n,name:'그룹 '+n,type:'SHOPPING'})):[{id:'nad-'+input.groupId.slice(-1),name:'원격 '+input.groupId.slice(-1)}];
   if(input.groupId==='grp-5')return {...base,sessionId:'stale',items:rows};
   return {...base,items:rows};
  }
  if(channel==='portfolio')return {...base,items:catalog.slice(0,2),unavailableProducts:[],observedAtMs:Date.parse(clock)};
  if(channel==='profiles'&&input.action==='overview')return {...base,items:profiles.slice(1,3)};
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
  if(channel==='cancel')return {...base,record:{phase:'disarmed',profileRevision:1,updatedAtMs:Date.parse(clock)}};
  if(channel==='schedule'&&input.groupId==='grp-18')return {...base,record:{phase:'off_confirmed',profileRevision:1,updatedAtMs:Date.parse(clock)}};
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



test('combined catalog avoids per-product requests and position changes',{skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:22000},async t=>{
 const events=[];
 const page=await fixture(t,'weekly-read-fixture.tsx',{clock,beforeGoto:page=>page.exposeFunction('reservationFixture',stub('success',events))});
 await page.getByRole('checkbox',{name:'상품 1 선택',exact:true}).check();
 await page.getByRole('button',{name:'선택 1개 예약',exact:true}).click();
 const rows=page.locator('.wc-scroll tbody tr');
 await rows.nth(2).waitFor();
 await rows.nth(0).locator('th button').click();
 await page.getByText(/일부 광고 상품/).waitFor();
 assert.equal(await rows.count(),4);
 const order=await rows.locator('th button').allTextContents();
 assert.ok(order[0].includes('상품 1'));
 assert.ok(order[1].includes('상품 2'));
 assert.ok(order[2].includes('원격 3'));
 assert.ok(order[3].includes('원격 4'));
 assert.ok(order[3].includes('설정 미등록'));
 await rows.nth(3).locator('th button').click();
 await rows.nth(2).locator('input').check();
 await page.getByRole('button',{name:'다음 주'}).click();
 await page.waitForTimeout(170);
 assert.deepEqual(await rows.locator('th button').allTextContents(),order);
 assert.equal(events.filter(x=>x.channel==='catalog').length,7);
 assert.equal(events.filter(x=>x.channel==='catalog'&&x.input.action==='campaigns').length,1);
 assert.equal(events.filter(x=>x.channel==='catalog'&&x.input.action==='groups').length,1);
 assert.equal(events.filter(x=>x.channel==='catalog'&&x.input.action==='products').length,5);
 assert.equal(events.filter(x=>x.input.action==='save').length,0);
 console.log('all catalog tests passed');
});
