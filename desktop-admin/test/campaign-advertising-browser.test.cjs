const test=require('node:test'),assert=require('node:assert/strict'),fixture=require('./fixture-browser-server.cjs');
const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'};
for(const simple of [false,true])test('campaign '+(simple?'compact':'detail')+' switch uses one click and fences duplicate, stale and unknown results',{skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:45000},async t=>{
 const calls=[],enabled=new Map([['cmp-one',false],['cmp-two',false]]);let running=false,inFlight=false,writeEnabled=true,unknown=false,hold=false,release,entered,failRead=false,flipOffOnRead=false;
 t.after(()=>release?.());
 const page=await fixture(t,'campaign-advertising-fixture.tsx',{query:simple?'?simple=1':'',beforeGoto:async page=>{await page.exposeFunction('campaignFixtureRequest',async x=>{
  calls.push(x);if(x.action==='read'&&failRead)return {status:'unavailable',reason:'campaign_switch_unresolved'};if(x.action==='read'&&flipOffOnRead){enabled.set(x.campaignId,false);flipOffOnRead=false;}
  if(x.action==='update'){if(unknown)return {status:'unavailable',reason:'write_result_unknown'};enabled.set(x.campaignId,x.enabled);}
  const value={status:'ready',...identity,...x,campaignEnabled:enabled.get(x.campaignId),campaignStatus:enabled.get(x.campaignId)?'ELIGIBLE':'PAUSED',automationRunning:running,inFlight,writeEnabled,fetchedAtMs:Date.now(),groupCount:2,enabledGroupCount:1,enabledGroups:[{groupId:'grp-one',name:'기존 ON 그룹'}],applied:x.action==='update'};
  if(hold&&x.action==='update'){entered?.();return new Promise(r=>release=()=>r(value));}return value;
 });}});
 const panel=page.getByRole('region',{name:simple?'캠페인 광고 제어':'캠페인 광고 ON/OFF',exact:true}),on=()=>panel.getByRole('button',{name:'캠페인 광고 ON으로 변경',exact:true}),off=()=>panel.getByRole('button',{name:'캠페인 광고 OFF로 변경',exact:true});
 await on().waitFor();await on().click();await panel.getByText(/캠페인 ON을 확인했습니다/).waitFor();assert.equal(calls.filter(x=>x.action==='read').length,1);assert.equal(calls.filter(x=>x.action==='update').length,1);assert.equal(await panel.getByRole('group',{name:'캠페인 광고 변경 확인'}).count(),0);assert.deepEqual(Object.keys(calls.find(x=>x.action==='update')).sort(),['action','campaignId','connectionId','enabled','operationId']);
 flipOffOnRead=true;await off().click();await panel.getByText(/광고 종료를 확인했습니다/).waitFor();assert.equal(calls.filter(x=>x.action==='read').length,2,'second intent refreshes consumed proof once');assert.equal(calls.filter(x=>x.action==='update'&&!x.enabled).length,1,'OFF intent still stops reservations after a fresh read reports OFF');
 if(simple){await panel.getByRole('button',{name:'예약·입찰 중지',exact:true}).click();await panel.getByText(/광고 종료를 확인했습니다/).waitFor();assert.equal(calls.filter(x=>x.action==='update'&&!x.enabled).length,2,'OFF campaign still supports explicit reservation stop');}
 unknown=true;await on().click();await panel.getByText(/자동 재전송하지 않습니다/).waitFor();const count=calls.filter(x=>x.action==='update').length;assert.equal(await panel.getByText('켜기 확인',{exact:true}).count(),0);unknown=false;
 if(simple)await panel.getByRole('button',{name:'상태 다시 확인',exact:true}).click();else await panel.getByRole('button',{name:'캠페인 상태 새로고침',exact:true}).click();
 await page.waitForFunction(()=>{const b=document.querySelector('button[aria-label="캠페인 광고 ON으로 변경"]');return b&&!b.disabled;});
 hold=true;const began=new Promise(r=>entered=r);await page.evaluate(()=>{const b=document.querySelector('button[aria-label="캠페인 광고 ON으로 변경"]');b.click();b.click();});await began;assert.equal(calls.filter(x=>x.action==='update').length,count+1);
 await page.getByRole('button',{name:'캠페인 전환',exact:true}).click();await on().waitFor();hold=false;release();assert.equal(await panel.getByText(/ON을 확인했습니다/).count(),0,'late completion cannot update another campaign');
 running=true;inFlight=true;if(!simple){await panel.getByRole('button',{name:'캠페인 상태 새로고침',exact:true}).click();await panel.getByText(/이 캠페인의 자동입찰을 먼저 중지/).waitFor();assert.equal(await on().isDisabled(),true);}
});
