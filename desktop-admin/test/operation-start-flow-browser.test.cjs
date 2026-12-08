const test=require('node:test'),assert=require('node:assert/strict'),{createServer}=require('node:http'),path=require('node:path');
test('one start prepares a complete review, cancel writes no exclusions, confirmation applies then starts once',{skip:!process.env.KITS_PLAYWRIGHT_PATH,timeout:30000},async t=>{
 const desktop=path.join(__dirname,'..'),built=await require('esbuild').build({entryPoints:[path.join(__dirname,'saved-advertising-profiles-fixture.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',nodePaths:[path.join(desktop,'node_modules')],plugins:[require('../react-resolve.cjs')],alias:{'@':path.join(desktop,'..','src')}});
 const server=createServer((req,res)=>{res.writeHead(200,{'content-type':req.url==='/fixture.js'?'text/javascript':'text/html; charset=utf-8'});res.end(req.url==='/fixture.js'?built.outputFiles[0].text:'<!doctype html><html lang="ko"><body><div id="root"></div><script src="/fixture.js"></script></body></html>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
 const browser=await require(process.env.KITS_PLAYWRIGHT_PATH).chromium.launch({headless:true,executablePath:process.env.KITS_CHROME_PATH});t.after(()=>browser.close());const page=await browser.newPage();page.setDefaultTimeout(6000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'},connectionId='33333333-3333-4333-8333-333333333333',profileId='44444444-4444-4444-8444-444444444444',planId='55555555-5555-4555-8555-555555555555';
 const settings={minBid:50,maxBid:5000,maxChange:100,dailyBudget:10000,windows:Array.from({length:7},(_,day)=>({day,startMinute:0,endMinute:1440,pcRank:1,mobileRank:1,maxBid:5000}))},scope={connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'},profile={id:profileId,revision:2,selected:true,name:'기본 운영',settings,representativeKeyword:'대표 키워드',device:'pc',searchSurface:'shopping',schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'stop_ad'},updatedAt:'2026-12-08T00:00:00Z'},events=[];
 let holdPrepare=false,releasePrepare;
 const common={status:'ready',...identity,connectionId,campaignId:'cmp-one'},groups=[{groupId:'grp-one',profileName:'기본 운영',representativeKeyword:'대표 키워드',add:[{keyword:'다른 그룹 키워드',matchType:'EXACT'}],remove:[],preserve:[{keyword:'기존 수동 제외',matchType:'PHRASE'}]}];
 await page.exposeFunction('profileFixtureRequest',async x=>{assert.ok(['list','overview'].includes(x.action));return {...common,...scope,items:[{...profile,...scope}]};});
 await page.exposeFunction('profileFixtureCross',async x=>{events.push(x.action);if(x.action==='prepare'){if(holdPrepare)await new Promise(resolve=>{releasePrepare=resolve;});assert.equal(x.anchorGroupId,'grp-one');return {...common,plan:{id:planId,version:1,expiresAtMs:Date.now()+300000,status:'review_required',groups}};}if(x.action==='confirm')return {...common,plan:{id:planId,version:1,status:'confirmed',expiresAtMs:Date.now()+300000,groups}};assert.equal(x.action,'apply');return {...common,applied:true};});
 await page.exposeFunction('profileFixtureStart',async x=>{events.push('start');assert.equal(x.manageAdvertising,true);assert.equal(x.profileId,profileId);assert.equal(x.expectedProfileRevision,2);return {status:'ready',...identity,connectionId,productId:'nad-one',profileId,profileRevision:2,advertisingScheduleArmed:true,advertisingSchedulePhase:'running'};});
 await page.goto('http://127.0.0.1:'+server.address().port);const panel=page.getByRole('region',{name:'그룹별 저장 광고 설정'});await panel.getByRole('button',{name:'운영 시작',exact:true}).filter({visible:true}).click();let popup=page.getByRole('dialog',{name:'운영 시작 최종 확인'});await popup.getByText('지금 광고와 자동입찰을 시작합니다.',{exact:true}).waitFor();await popup.getByText(/다른 그룹 키워드/).waitFor();assert.deepEqual(events,['prepare']);await popup.getByRole('button',{name:'취소',exact:true}).click();assert.deepEqual(events,['prepare']);
 await panel.getByRole('button',{name:'운영 시작',exact:true}).filter({visible:true}).click();await popup.getByRole('button',{name:'확인 후 지금 시작'}).click();await panel.getByText('광고 ON과 자동입찰 시작을 확인했습니다.',{exact:true}).waitFor();assert.deepEqual(events,['prepare','prepare','confirm','apply','start']);assert.deepEqual(errors,[]);
 // A stopped execution state must leave Start available, rather than being
 // confused with the scheduler's transient 'stopped' phase.
 assert.equal(await panel.getByRole('button',{name:'운영 시작',exact:true}).filter({visible:true}).isEnabled(),true);
 holdPrepare=true;await panel.getByRole('button',{name:'운영 시작',exact:true}).filter({visible:true}).click();
 await page.waitForFunction(()=>document.body.textContent.includes('저장·적용·운영 상태 확인 중'));
 await page.getByRole('button',{name:'다른 화면 보기',exact:true}).click();holdPrepare=false;releasePrepare();await page.waitForTimeout(100);
 assert.equal(await page.evaluate(()=>document.querySelectorAll('dialog:modal').length),0,'late prepare cannot open an invisible modal after navigation');
 await page.getByRole('button',{name:'다른 화면 보기',exact:true}).click();
 await panel.getByRole('button',{name:'운영 시작',exact:true}).filter({visible:true}).click();await popup.waitFor();
 await page.locator('#test-workspace').evaluate(el=>{el.hidden=true;});
 assert.equal(await popup.isVisible(),true,'final confirmation is portaled outside the hidden workspace');
 await popup.getByRole('button',{name:'취소',exact:true}).click();assert.equal(await page.evaluate(()=>document.querySelectorAll('dialog:modal').length),0);
 await page.locator('#test-workspace').evaluate(el=>{el.hidden=false;});
 assert.equal(events.filter(x=>x==='start').length,1,'navigation and cancellation never start another ad');
 assert.equal(await panel.getByText('대표 키워드 순위 직접 확인',{exact:true}).count(),0);assert.equal(await panel.getByText('저장 설정 관리',{exact:true}).count(),0);
});
