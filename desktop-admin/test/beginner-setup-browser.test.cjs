'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises'),{createServer}=require('node:http');
const playwrightPath=process.env.KITS_PLAYWRIGHT_PATH;

test('settings popup validates amounts and dates, preserves overnight schedules, summarizes and requires explicit reviewed start and stop',{skip:!playwrightPath,timeout:60000},async t=>{
 const desktop=path.join(__dirname,'..');
 const built=await require('esbuild').build({entryPoints:[path.join(__dirname,'saved-advertising-profiles-fixture.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',nodePaths:[path.join(desktop,'node_modules')],plugins:[require('../react-resolve.cjs')],alias:{'@':path.join(desktop,'..','src')}});
 const styles=await Promise.all(['style.css','operations-flow.css','schedule-wheel.css'].map(name=>fs.readFile(path.join(desktop,'ui',name),'utf8')));
 const server=createServer((req,res)=>{const script=req.url==='/fixture.js';res.setHeader('content-type',script?'text/javascript':'text/html; charset=utf-8');res.end(script?built.outputFiles[0].text:`<!doctype html><html lang="ko"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${styles.join('\n')}body{display:block;height:auto;overflow:auto;padding:24px;max-width:1050px;margin:auto}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
 const browser=await require(playwrightPath).chromium.launch({headless:true,...(process.env.KITS_CHROME_PATH?{executablePath:process.env.KITS_CHROME_PATH}:{})});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1166,height:1000}});page.setDefaultTimeout(5000);
 const calls=[],errors=[],profiles=new Map(),identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'};
 let crossReady=false,foreignStop=false;
 page.on('pageerror',e=>errors.push(e.message));await page.addInitScript(()=>{window.profileFixtureEditor=true;});
 await page.exposeFunction('profileFixturePersist',async settings=>{calls.push({action:'draft',settings});return true;});
 await page.exposeFunction('profileFixtureRequest',async input=>{
  calls.push(input);const base={status:'ready',...identity,...Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,input[k]]))};
  if(input.action==='list')return {...base,items:[...profiles.values()]};
  let item=profiles.get(input.profileId);
  if(input.action==='save'){assert.equal(input.expectedRevision,item?.revision??0);item={id:input.profileId,revision:(item?.revision??0)+1,...Object.fromEntries(['name','settings','representativeKeyword','searchSurface','device','schedule'].map(k=>[k,input[k]])),selected:false,updatedAt:'2026-12-07T00:00:00Z'};}
  else if(input.action==='select'){assert.equal(input.expectedRevision,item.revision);item={...item,selected:true,revision:item.revision+1};}
  else throw Error('unexpected mutation');
  profiles.set(item.id,item);return {...base,item};
 });
 await page.exposeFunction('profileFixtureStart',async input=>{calls.push({action:'start',...input});const p=profiles.get(input.profileId);assert.equal(input.expectedProfileRevision,p.revision);assert.equal(p.selected,true);assert.equal(input.manageAdvertising,true);return crossReady?{status:'ready',...identity,connectionId:input.connectionId,productId:input.productId,profileId:p.id,profileRevision:p.revision,advertisingScheduleArmed:true}:{status:'blocked',reason:'cross_exclusion_not_ready'};});
 await page.exposeFunction('profileFixtureStop',async input=>{calls.push({action:'stop',...input});return {status:'ready',...identity,...input,profileRevision:input.expectedProfileRevision,advertisingScheduleArmed:false,groupOffConfirmed:true,...(foreignStop?{groupId:'grp-other'}:{})};});
 const origin=`http://127.0.0.1:${server.address().port}`;await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());await page.goto(origin);
 const panel=page.getByRole('region',{name:'그룹별 저장 광고 설정',exact:true}),dialog=page.getByRole('dialog',{name:'광고 운영 설정 추가'});
 await panel.getByRole('button',{name:'운영 설정 추가',exact:true}).click();
 await dialog.getByLabel('대표 키워드',{exact:true}).fill('보조배터리');await dialog.getByLabel('최대 입찰가 (원)',{exact:true}).fill('40');assert.equal(await dialog.getByRole('button',{name:'설정 완료',exact:true}).isDisabled(),true);
 await dialog.getByLabel('최대 입찰가 (원)',{exact:true}).fill('2200');await dialog.getByRole('combobox',{name:/^반복/}).selectOption('dated');await dialog.getByRole('button',{name:'설정 완료',exact:true}).click();await dialog.getByText('설정 이름과 입찰 금액·요일·시간·기간을 확인해 주세요.',{exact:true}).waitFor();
 await dialog.getByLabel('시작 날짜',{exact:true}).fill('2026-12-07');await dialog.getByLabel('종료 날짜',{exact:true}).fill('2026-12-31');await dialog.getByRole('button',{name:'평일',exact:true}).click();
 const start=dialog.getByRole('listbox',{name:'시작 시간 시',exact:true}),end=dialog.getByRole('listbox',{name:'종료 시간 시',exact:true});
 await start.press('End');await start.press('ArrowUp');await dialog.getByRole('checkbox',{name:'다음 날 종료',exact:true}).check();await end.press('Home');await end.press('ArrowDown');await end.press('ArrowDown');
 assert.equal(await dialog.getByLabel('최대 입찰가 (원)',{exact:true}).inputValue(),'2200');assert.equal(await dialog.getByLabel('시작 날짜',{exact:true}).inputValue(),'2026-12-07');assert.deepEqual(calls.filter(x=>x.action!=='list'),[],'validation and local schedule editing never write or start');
 await dialog.getByRole('button',{name:'설정 완료',exact:true}).click();await dialog.waitFor({state:'detached'});await panel.getByText('광고 설정을 저장했습니다. 아래 요약을 확인한 뒤 운영 시작을 눌러 주세요.',{exact:true}).waitFor();
 const summary=panel.getByRole('region',{name:'선택 설정 요약',exact:true});assert.match(await summary.innerText(),/2,200원/);assert.match(await summary.innerText(),/22:00~24:00/);assert.match(await summary.innerText(),/00:00~02:00/);
 await fs.mkdir(path.join(desktop,'dist/verified'),{recursive:true});for(const width of [1166,620]){await page.setViewportSize({width,height:1100});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);await panel.screenshot({path:path.join(desktop,`dist/verified/beginner-review-${width}.png`)});}
 assert.deepEqual(calls.filter(x=>x.action!=='list').map(x=>x.action),['draft','save','select']);const p=[...profiles.values()][0];assert.equal(p.settings.windows.length,10);assert.equal(p.settings.maxBid,2200);
 async function reviewedStart(){await panel.getByRole('button',{name:'운영 시작',exact:true}).click();const review=page.getByRole('dialog',{name:'운영 시작 최종 확인'});await review.getByRole('button',{name:/확인 후 (지금 시작|예약 등록)/}).click();}
 assert.equal(calls.filter(x=>x.action==='start').length,0);await reviewedStart();await panel.getByText('광고 준비가 바뀌어 시작을 보류했습니다. 운영 시작을 다시 눌러 최신 내용을 확인해 주세요.',{exact:true}).waitFor();assert.equal(calls.filter(x=>x.action==='start').length,1);await page.waitForTimeout(100);assert.equal(calls.filter(x=>x.action==='start').length,1,'a rejected start is never automatically retried');
 crossReady=true;await reviewedStart();await panel.getByText('예약 등록을 확인했습니다. 아래 실제 운영 상태를 확인하세요.',{exact:true}).waitFor();assert.equal(calls.filter(x=>x.action==='save').length,1,'reviewing an unchanged saved profile does not create a new revision');
 await page.evaluate(()=>{window.profileFixtureExecutionState={known:true,running:true};});await page.getByRole('button',{name:'실행 상태 전환',exact:true}).click();
 const stop=panel.getByRole('button',{name:'운영 중지',exact:true});await stop.click();assert.equal(calls.filter(x=>x.action==='stop').length,0);await panel.getByRole('button',{name:'취소',exact:true}).click();assert.equal(calls.filter(x=>x.action==='stop').length,0);
 foreignStop=true;await stop.click();await panel.getByRole('button',{name:'중지 확정',exact:true}).click();await panel.getByText('운영 OFF를 모두 확인하지 못했습니다. 자동 재전송하지 않습니다. 예약·입찰·광고 상태를 새로 확인하세요.',{exact:true}).waitFor();
 foreignStop=false;await stop.click();await panel.getByRole('button',{name:'중지 확정',exact:true}).click();await panel.getByText('운영 OFF를 확인했습니다. 예약을 해제하고 자동입찰 중지와 그룹 광고 OFF를 확인했습니다. 저장 설정은 보관됩니다.',{exact:true}).waitFor();assert.equal(calls.filter(x=>x.action==='stop').length,2);assert.deepEqual(errors,[]);
});
