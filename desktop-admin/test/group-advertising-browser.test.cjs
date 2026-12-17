const test=require('node:test'),assert=require('node:assert/strict'),fixture=require('./fixture-browser-server.cjs');
const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'};
test('group and creative toggle once, reuse fresh proof and fence unknown and late results',{skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:45000},async t=>{
 const calls=[],enabled=new Map([['grp-one',false],['grp-two',false]]);let ad=true,running=false,inFlight=false,unknown=false,hold=false,release,entered,stale=false,blockFresh=false;
 t.after(()=>release?.());
 const page=await fixture(t,'group-advertising-fixture.tsx',{beforeGoto:async page=>{await page.exposeFunction('groupFixtureRequest',async x=>{
  calls.push(x);if(x.action==='update'){if(unknown)return {status:'unavailable',reason:'write_result_unknown'};if(x.target==='ad')ad=x.enabled;else enabled.set(x.groupId,x.enabled);}
  const value={status:'ready',...identity,...x,groupEnabled:enabled.get(x.groupId),groupStatus:'ELIGIBLE',campaignEnabled:false,campaignStatus:'PAUSED',adEnabled:ad,adStatus:ad?'ELIGIBLE':'PAUSED',servingEligible:false,automationRunning:running||(blockFresh&&x.action==='read'),inFlight,writeEnabled:true,fetchedAtMs:Date.now()-(stale?31000:0),applied:x.action==='update'};
  if(hold&&x.action==='update'){entered?.();return new Promise(r=>release=()=>r(value));}return value;
 });}});
 const panel=page.getByRole('region',{name:'그룹 광고 ON/OFF'}),refresh=panel.getByRole('button',{name:'광고 상태 새로고침',exact:true}),toggle=()=>panel.getByRole('button',{name:enabled.get('grp-one')?'그룹 광고 OFF로 변경':'그룹 광고 ON으로 변경',exact:true});
 await toggle().waitFor();await toggle().click();await panel.getByText('그룹 광고 ON 반영을 확인했습니다.',{exact:true}).waitFor();assert.equal(calls.filter(x=>x.action==='read').length,1);assert.equal(calls.filter(x=>x.action==='update').length,1);assert.equal(await panel.getByRole('group',{name:'그룹 광고 변경 확인'}).count(),0);
 await panel.getByRole('button',{name:'상품 소재 OFF로 변경',exact:true}).click();await panel.getByText('상품 소재 OFF 반영을 확인했습니다.',{exact:true}).waitFor();assert.equal(enabled.get('grp-one'),true);assert.equal(calls.filter(x=>x.action==='read').length,2,'consumed proof refreshed once');assert.equal(calls.filter(x=>x.action==='update').length,2);
 running=true;await refresh.click();await panel.getByText(/자동입찰 실행 중/).waitFor();assert.equal(await panel.getByRole('button',{name:'그룹 광고 OFF로 변경',exact:true}).isDisabled(),true);
 running=false;inFlight=true;await refresh.click();await panel.getByText(/변경 처리 중/).waitFor();assert.equal(await panel.getByRole('button',{name:'그룹 광고 OFF로 변경',exact:true}).isDisabled(),true);
 inFlight=false;stale=true;await refresh.click();await toggle().waitFor();blockFresh=true;const before=calls.filter(x=>x.action==='update').length;await toggle().click();await panel.getByText(/실행 상태 또는 광고 변경 권한이 바뀌었습니다/).waitFor();assert.equal(calls.filter(x=>x.action==='update').length,before,'fresh read changed to running blocks write');
 stale=false;blockFresh=false;await refresh.click();unknown=true;await toggle().click();await panel.getByText(/자동 재전송하지 않습니다/).waitFor();assert.equal(calls.filter(x=>x.action==='update').length,before+1);unknown=false;
 await refresh.click();await page.waitForFunction(()=>{const b=document.querySelector('button[aria-label="그룹 광고 OFF로 변경"]');return b&&!b.disabled;});hold=true;const began=new Promise(r=>entered=r);await page.evaluate(()=>{const b=document.querySelector('button[aria-label="그룹 광고 OFF로 변경"]');b.click();b.click();});await began;assert.equal(calls.filter(x=>x.action==='update').length,before+2,'rapid double click dispatches once');
 await page.getByRole('button',{name:'상품 전환',exact:true}).click();await page.getByRole('heading',{name:'그룹 B · 그룹 광고',exact:true}).waitFor();hold=false;release();await panel.getByRole('button',{name:'그룹 광고 ON으로 변경',exact:true}).waitFor();assert.equal(await panel.getByText(/반영을 확인했습니다/).count(),0);
 await panel.getByRole('button',{name:'상품 소재 ON으로 변경',exact:true}).click();await panel.getByText('상품 소재 ON 반영을 확인했습니다.',{exact:true}).waitFor();assert.equal(enabled.get('grp-two'),false);
});
