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

for(const mode of ['success','failure','cross-campaign'])test('two products keep one continuous overnight reservation and report '+mode, {skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:30000}, async t=>{
 const events=[];
 const page=await fixture(t,'reservation-batch-fixture.tsx',{clock,beforeGoto:page=>page.exposeFunction('reservationFixture',stub(mode,events))});
 await page.getByRole('checkbox',{name:'상품 1 선택',exact:true}).check();
 await page.getByRole('checkbox',{name:'상품 2 선택',exact:true}).check();
 await page.getByRole('button',{name:'선택 2개 예약',exact:true}).click();
 await page.getByLabel('시작 날짜',{exact:true}).fill('2026-12-22');
 await page.getByLabel('시작 시각',{exact:true}).fill('17:40');
 await page.getByRole('button',{name:'시작일 다음 날로 종료일 설정',exact:true}).click();
 await page.getByLabel('종료 시각',{exact:true}).fill('10:00');
 assert.deepEqual(await page.locator('.reservation-date-row input').evaluateAll(inputs=>inputs.map(input=>input.value)),['2026-12-22','17:40','2026-12-23','10:00']);
 await page.getByText('자정을 넘겨 이어지는 한 번의 예약입니다.').waitFor();
 await page.getByRole('button',{name:'예약 내용 확인',exact:true}).click();
 const confirm=page.getByRole('button',{name:'예약 2개 등록',exact:true});
 await confirm.waitFor();
 assert.equal(events.filter(e=>e.channel==='start'||['save','select','update'].includes(e.input.action)).length,0,'review is read-only');
 await confirm.click();
 const results=page.getByRole('region',{name:'상품별 예약 결과',exact:true});
 if(mode!=='failure')await results.getByText('2개 상품의 예약 등록을 확인했습니다.').waitFor();
 else {
  await results.getByRole('status').filter({hasText:'남은 요청을 중단했습니다.'}).waitFor();
  await results.getByText('결과 확인 필요',{exact:true}).waitFor();
 }
 const saves=events.filter(e=>e.channel==='profiles'&&e.input.action==='save');
 assert.equal(saves.length,2);
 for(const {input} of saves){
  assert.deepEqual(input.schedule,{mode:'dated',startDate:'2026-12-22',endDate:'2026-12-23',endAction:'stop_ad'});
  assert.deepEqual(input.settings.windows.map(({day,startMinute,endMinute})=>[day,startMinute,endMinute]),[[1,1060,1440],[2,0,600]]);
  assert.equal(input.settings.dailyBudget,10000);
 }
 assert.equal(events.filter(e=>e.channel==='start').length,2);
 assert.equal(events.filter(e=>e.channel==='schedule'&&saves.some(save=>save.input.profileId===e.input.profileId)).length,mode==='failure'?1:2);
 if(mode==='cross-campaign')assert.deepEqual(events.filter(e=>e.channel==='start').map(e=>e.input.campaignId),['cmp-one','cmp-two']);
});
