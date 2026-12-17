const test=require('node:test'),assert=require('node:assert/strict');
test('two-group reservation reuses preview list and overlaps checks while starts stay sequential',{skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:30000},async t=>{
 const fixture=require('./fixture-browser-server.cjs');let page;const events=[],checks=[],errors=[];let release,both,lists=0,inStart=false;
 const gate=new Promise(r=>release=r),entered=new Promise(r=>both=r);
 const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'},connectionId='33333333-3333-4333-8333-333333333333',planId='66666666-6666-4666-8666-666666666666';
 const day=new Date(Date.now()+86400000+32400000).toISOString().slice(0,10),common={status:'ready',...identity,connectionId,campaignId:'cmp-one'};
 const targets=['one','two'].map((name,i)=>({connectionId,campaignId:'cmp-one',groupId:'grp-'+name,productId:'nad-'+name,id:i?'55555555-5555-4555-8555-555555555555':'44444444-4444-4444-8444-444444444444',revision:2,selected:true,name:'그룹 '+name,representativeKeyword:'키워드 '+name,device:'pc',searchSurface:'shopping',updatedAt:'2026-12-17T00:00:00Z',settings:{minBid:50,maxBid:1000,maxChange:50,dailyBudget:10000,windows:Array.from({length:7},(_,day)=>({day,startMinute:0,endMinute:1440,pcRank:1,mobileRank:1,maxBid:1000}))},schedule:{mode:'dated',startDate:day,endDate:day,endAction:'stop_ad'}}));
 const groups=targets.map(p=>({groupId:p.groupId,productId:p.productId,profileId:p.id,profileRevision:p.revision,profileName:p.name,representativeKeyword:p.representativeKeyword,groupEnabled:false,add:[],remove:[],preserve:[]}));
 page=await fixture(t,'saved-advertising-profiles-fixture.tsx',{beforeGoto:async page=>{
  page.on('pageerror',e=>errors.push(e.message));
  await page.exposeFunction('profileFixtureRequest',async input=>{assert.ok(['list','overview'].includes(input.action));if(input.action==='overview')lists++;return {...common,...(input.action==='list'?{groupId:'grp-one',productId:'nad-one'}:{}),items:input.action==='list'?[targets[0]]:targets};});
  await page.exposeFunction('profileFixtureCross',async input=>{events.push(input.action);if(input.action==='preview')return {...common,preview:{expiresAtMs:Date.now()+60000,groups}};if(input.action==='prepare'||input.action==='confirm')return {...common,plan:{id:planId,version:1,expiresAtMs:Date.now()+60000,status:input.action==='confirm'?'confirmed':'review_required',groups}};assert.equal(input.action,'apply');return {...common,applied:true};});
  await page.exposeFunction('profileFixtureGroup',async input=>{assert.equal(input.action,'read','synthetic groups are already OFF');return {...common,...input,groupEnabled:false,automationRunning:false,inFlight:false,writeEnabled:true};});
  await page.exposeFunction('profileFixturePreflight',async input=>{checks.push(input.groupId);if(checks.length===2)both();await gate;return {status:'ready',...identity,...input,profileRevision:2,mode:'read_only',checkedAtMs:Date.now()};});
  await page.exposeFunction('profileFixtureStart',async input=>{assert.equal(inStart,false);inStart=true;events.push('start:'+input.groupId);await new Promise(r=>setImmediate(r));inStart=false;return {...common,productId:input.productId,profileId:input.profileId,profileRevision:2,advertisingScheduleArmed:true,advertisingSchedulePhase:'off_confirmed'};});
 }});
 const panel=page.getByRole('region',{name:'그룹별 저장 광고 설정'});await panel.getByRole('button',{name:'운영 시작',exact:true}).filter({visible:true}).click();
 const popup=page.getByRole('dialog',{name:'운영 시작 최종 확인'});await popup.getByRole('checkbox').nth(1).check();assert.equal(lists,1,'preview and target selection share one read');
 await popup.getByRole('button',{name:'확인 후 2개 그룹 시작·예약',exact:true}).click();await entered;assert.deepEqual(checks,['grp-one','grp-two']);assert.deepEqual(events,['preview']);release();
 await panel.getByText(/그룹 처리 완료: 시작 0 · 예약 2/).waitFor();assert.deepEqual(events,['preview','prepare','confirm','apply','start:grp-one','start:grp-two']);assert.ok(lists>=4,'confirmation and start fetch current settings again');assert.deepEqual(errors,[]);
});
