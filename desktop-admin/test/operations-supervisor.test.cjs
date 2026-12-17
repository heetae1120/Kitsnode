'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {createOperationsSupervisor}=require('../operations-supervisor.cjs');
const {createExposureObservationLedger}=require('../exposure-observation-ledger.cjs');

function fixture(root,overrides={}){
 let current={actorId:randomUUID(),sessionId:randomUUID(),token:'synthetic.session.secret',expiresAtMs:Date.UTC(2026,11,4,3)},listener=null,unavailable=false;const time=Date.UTC(2026,11,4,1),connectionId=randomUUID(),timers=new Map(),notifications=[];let nextTimer=0;
 const bound=()=>({status:'ready',actorId:current.actorId,sessionId:current.sessionId,connectionId});
 const item={id:randomUUID(),campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',revision:1,name:'../악성 폴더명',selected:true,representativeKeyword:'리큐엠',searchSurface:'shopping',device:'both',settings:{minBid:50,maxBid:500,maxChange:50,dailyBudget:10000,windows:[{day:4,startMinute:600,endMinute:1020,pcRank:2,mobileRank:3,maxBid:500}],apiKey:'DO_NOT_EXPORT'},schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'bid_only'},token:'DO_NOT_EXPORT'};
 const options={enabled:true,getSession:()=>current,subscribeSession:fn=>{listener=fn;return()=>{listener=null;}},listAccounts:async()=>({...bound(),items:[{scopeId:connectionId,name:'../../업체명',token:'DO_NOT_EXPORT'}]}),readProfiles:async()=>({...bound(),items:[item]}),readPortfolio:async()=>({...bound(),items:[{productId:'nad-one',name:'QP1000C',campaignName:'캠페인',groupName:'그룹',currentBid:200,providerStatus:'ELIGIBLE',token:'DO_NOT_EXPORT',state:{running:true,inFlight:false,blockReason:null,stopReason:null,spendWon:100,dailyBudgetWon:10000,observedAtMs:time,secretKey:'DO_NOT_EXPORT'}}],unavailableProducts:unavailable?['nad-one']:[],coverage:'unverified',observedAtMs:time}),reportRoot:root,now:()=>time,timers:{setTimer:(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,ms});return id;},clearTimer:id=>timers.delete(id)},notify:n=>notifications.push(n),...overrides};
 return {options,connectionId,item,timers,notifications,getSession:()=>current,setSession:s=>{current=s;listener?.();},setUnavailable:v=>{unavailable=v;},base:()=>path.join(root,current.actorId,'업체-'+connectionId)};
}
async function temp(t){const directory=await fs.mkdtemp(path.join(os.tmpdir(),'kits-supervisor-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));return directory;}
async function files(directory){const result=[];for(const entry of await fs.readdir(directory,{withFileTypes:true})){const full=path.join(directory,entry.name);if(entry.isDirectory())result.push(...await files(full));else result.push(full);}return result;}

function advertisingScheduleRecord(f){const s=f.getSession(),t=f.options.now();return {schemaVersion:1,armId:randomUUID(),actorId:s.actorId,sessionId:s.sessionId,scope:{connectionId:f.connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'},profileId:f.item.id,profileRevision:1,profileFingerprint:'b'.repeat(64),ruleId:randomUUID(),ruleVersion:1,controlVersion:1,settingsFingerprint:'a'.repeat(64),windows:[{day:4,startMinute:1080,endMinute:1380}],schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'stop_ad'},phase:'off_confirmed',reason:null,armedAtMs:t-1000,updatedAtMs:t,lastBoundaryAtMs:t-500,pendingOperationId:null};}

test('advertising schedule report scopes and redacts records, retaining phase changes but ignoring updated time alone',async t=>{
 const root=path.join(await temp(t),'reports'),f=fixture(root);let time=f.options.now(),rows;const own=advertisingScheduleRecord(f),foreignCompany={...own,armId:randomUUID(),scope:{...own.scope,connectionId:randomUUID()}},foreignActor={...own,armId:randomUUID(),actorId:randomUUID()};rows=[foreignActor,own,foreignCompany];const host=createOperationsSupervisor({...f.options,now:()=>time,readAdvertisingSchedules:()=>rows});t.after(()=>host.stop());host.start();assert.equal((await host.runNow()).state,'ready');const read=async(folder,extension='json')=>{const text=await fs.readFile(path.join(f.base(),folder,'2026-12-04.'+extension),'utf8');return extension==='json'?JSON.parse(text):text;};
 const r=await read('보고서');assert.equal(r.schemaVersion,1);assert.equal(r.advertisingSchedulesStatus,'snapshot');assert.deepEqual(r.advertisingSchedules,[{campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',profileId:own.profileId,profileRevision:1,phase:'off_confirmed',reason:null,updatedAtMs:time,lastBoundaryAtMs:time-500}]);const section=JSON.stringify(r.advertisingSchedules);for(const value of [own.armId,own.actorId,own.sessionId,own.ruleId,own.profileFingerprint,own.settingsFingerprint])assert.equal(section.includes(value),false);assert.equal(r.products[0].currentBid,200);assert.equal(r.firstExposureObservedAtMs,null);assert.ok(r.rankCollection);assert.match(await read('보고서','md'),/광고 일정 제어/);assert.match(await read('보고서','md'),/현재 실제 광고 스위치나 노출 상태와 동일하지 않습니다/);
 time+=1000;own.updatedAtMs=time;rows=[foreignCompany,own,foreignActor];await host.runNow();assert.equal((await read('실행기록')).events.length,1);own.phase='hold';own.reason='write_result_unknown';await host.runNow();let h=await read('실행기록');assert.equal(h.events.length,2);assert.equal(h.events[1].advertisingSchedules[0].phase,'hold');own.lastBoundaryAtMs=time;await host.runNow();h=await read('실행기록');assert.equal(h.events.length,3);
});

test('schedule callback throw, timeout or malformed own record is unverified without breaking existing report and exposure persistence',async t=>{
 for(const mode of ['throw','timeout','malformed']){const root=path.join(await temp(t),'reports'),f=fixture(root);let own=advertisingScheduleRecord(f);const host=createOperationsSupervisor({...f.options,readAdvertisingSchedules:()=>{if(mode==='throw')throw Error('PRIVATE token');if(mode==='timeout')return new Promise(()=>{});return [{...own,token:'PRIVATE'}];},timers:{setTimer:(fn,ms)=>ms===1000?setTimeout(fn,1):null,clearTimer:id=>{if(id!==null)clearTimeout(id);}}});t.after(()=>host.stop());host.start();assert.equal((await host.runNow()).state,'ready',mode);const report=JSON.parse(await fs.readFile(path.join(f.base(),'보고서','2026-12-04.json'),'utf8'));assert.equal(report.advertisingSchedulesStatus,'unverified');assert.deepEqual(report.advertisingSchedules,[]);assert.equal(report.products[0].currentBid,200);assert.deepEqual(report.exposureObservations,[]);assert.ok(report.rankCollection);assert.doesNotMatch(JSON.stringify(report),/PRIVATE|token/);assert.match(await fs.readFile(path.join(f.base(),'보고서','2026-12-04.md'),'utf8'),/광고 일정 제어: 미확인/);assert.deepEqual(host.status().diagnostics,[]);}
});

test('verified first-observation episodes persist immediately and restore as historical company records',async t=>{
 const root=path.join(await temp(t),'운영자료'),f=fixture(root),session=f.getSession(),time=f.options.now(),profileId=randomUUID(),operationId=randomUUID();
 const ledger=createExposureObservationLedger({enabled:true,ownsSnapshot:()=>false,getSession:f.getSession,subscribeSession:()=>()=>{},now:()=>time});t.after(()=>ledger.dispose());
 const input={connectionId:f.connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',profileId,expectedProfileRevision:1,operationId};
 const state={ruleId:randomUUID(),ruleVersion:1,controlVersion:1,running:true,stopReason:null,startAllowed:false,blockReason:'already_running',settingsFingerprint:'a'.repeat(64),date:'2026-12-04',spendWon:0,observedAtMs:time,dailyBudgetWon:10000,inFlight:false,settings:{minBid:50,maxBid:500,maxChange:50,singleWriterAgreement:true,windows:f.item.settings.windows}};
 assert.equal(ledger.start({session,input,response:{status:'ready',actorId:session.actorId,sessionId:session.sessionId,connectionId:f.connectionId,productId:'nad-one',profileId,profileRevision:1,state,automationState:'awaiting_observations',advertisingChanged:false}}).ok,true);
 const host=createOperationsSupervisor({...f.options,readExposureRecords:x=>ledger.snapshotForCompany(x)});t.after(()=>host.stop());assert.equal(await host.persistExposure({connectionId:f.connectionId,episodeId:operationId}),true);
 const filename=path.join(f.base(),'실행기록','노출관측','2026-12-04-'+operationId+'.json'),bytes=await fs.readFile(filename,'utf8');assert.doesNotMatch(bytes,/synthetic.session.secret|DO_NOT_EXPORT|nonce|signature/);assert.equal(JSON.parse(bytes).actualFirstImpressionAtMs,null);
 const restored=await host.readExposureHistory({session,connectionId:f.connectionId});assert.equal(restored.length,1);assert.equal(restored[0].episodeId,operationId);
 const foreign=await host.readExposureHistory({session:{...session,sessionId:randomUUID()},connectionId:f.connectionId});assert.deepEqual(foreign,[]);
 assert.equal(await host.persistExposure({connectionId:f.connectionId,episodeId:'../escape'}),false);
});

test('runtime-style exposure restore callbacks preserve a live awaiting episode and allow main reports',async t=>{
 const root=path.join(await temp(t),'reports'),f=fixture(root),session=f.getSession(),time=f.options.now(),profileId=f.item.id,operationId=randomUUID();f.item.device='pc';
 const ledger=createExposureObservationLedger({enabled:true,ownsSnapshot:()=>false,getSession:f.getSession,subscribeSession:()=>()=>{},now:()=>time});t.after(()=>ledger.dispose());
 const host=createOperationsSupervisor({...f.options,readExposureRecords:x=>ledger.snapshotForCompany(x),restoreExposureRecords:x=>ledger.restoreHistory(x)});t.after(()=>host.stop());
 assert.deepEqual(await host.readExposureHistory({session,connectionId:f.connectionId}),[],'startup may cache empty history before automation starts');
 const input={connectionId:f.connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',profileId,expectedProfileRevision:2,operationId},state={ruleId:randomUUID(),ruleVersion:1,controlVersion:2,running:true,stopReason:null,startAllowed:false,blockReason:'already_running',settingsFingerprint:'a'.repeat(64),date:'2026-12-04',spendWon:0,observedAtMs:time,dailyBudgetWon:10000,inFlight:false,settings:{minBid:50,maxBid:500,maxChange:50,singleWriterAgreement:true,windows:f.item.settings.windows}};
 assert.equal(ledger.start({session,input,response:{status:'ready',actorId:session.actorId,sessionId:session.sessionId,connectionId:f.connectionId,productId:'nad-one',profileId,profileRevision:2,state,automationState:'awaiting_observations',advertisingChanged:false}}).ok,true);assert.equal(await host.persistExposure({connectionId:f.connectionId,episodeId:operationId}),true);
 host.start();assert.equal((await host.runNow()).state,'ready');const report=JSON.parse(await fs.readFile(path.join(f.base(),'보고서','2026-12-04.json'),'utf8'));assert.equal(report.exposureObservations.length,1);assert.equal(report.exposureObservations[0].episodeState,'active');assert.equal(report.exposureObservations[0].observationState,'awaiting_observation');assert.deepEqual(host.status().diagnostics,[]);
});
test('optional scheduled elapsed metadata exports and reloads without inventing values on old records',async t=>{
 const root=path.join(await temp(t),'reports'),f=fixture(root),session=f.getSession(),time=f.options.now(),episodeId=randomUUID();
 const record={schemaVersion:1,label:'자동입찰 ON 확인 후 첫 광고 노출 관측',measurement:'first_observed_ad_after_verified_automation_on_confirmation',episodeId,actorId:session.actorId,connectionId:f.connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',profileId:f.item.id,profileRevision:1,ruleId:randomUUID(),ruleVersion:1,controlVersion:1,automationOnConfirmedAtMs:time-1800000,startTimeBasis:'host_received_verified_on_response',groupOnConfirmedAtMs:null,groupServingEligibleAtConfirmation:null,actualAdvertisingActivatedAtMs:null,actualFirstImpressionAtMs:null,firstObservedAtMs:time,elapsedMs:1800000,elapsedFromGroupOnConfirmationMs:null,keyword:'리큐엠',rank:1,device:'PC',surface:'SHOPPING_SEARCH',sourceContract:'naver_shopping_dom_shp_v1',observationState:'observed',episodeState:'active',endedAtMs:null,scheduledWindowStartsAtMs:time-60000,elapsedFromScheduledWindowMs:60000};
 const host=createOperationsSupervisor({...f.options,readExposureRecords:()=>[record]});t.after(()=>host.stop());assert.equal(await host.persistExposure({connectionId:f.connectionId,episodeId}),true);const restored=await host.readExposureHistory({session,connectionId:f.connectionId});assert.equal(restored[0].scheduledWindowStartsAtMs,time-60000);assert.equal(restored[0].elapsedFromScheduledWindowMs,60000);host.start();await host.runNow();const report=JSON.parse(await fs.readFile(path.join(f.base(),'보고서','2026-12-04.json'),'utf8'));assert.equal(report.exposureObservations[0].elapsedFromScheduledWindowMs,60000);assert.equal(report.exposureObservations[0].actualFirstImpressionAtMs,null);
});
test('exports scoped company settings/schedules/reports with no credentials and only meaningful history',async t=>{
 const root=path.join(await temp(t),'운영자료'),f=fixture(root),host=createOperationsSupervisor(f.options);t.after(()=>host.stop());assert.equal(host.start(),true);
 assert.equal((await host.runNow()).state,'ready');const base=f.base(),report=JSON.parse(await fs.readFile(path.join(base,'보고서','2026-12-04.json'),'utf8'));
 assert.equal(report.mode,'rule_based_supervision');assert.equal(report.profiles.length,1);assert.equal(report.firstExposureObservedAtMs,null);assert.equal(report.coverage,'unverified');
 const exported=await files(root);assert.equal(exported.filter(name=>!name.includes('광고회차')).length,7);assert.ok(exported.some(name=>name.includes('광고회차')));for(const filename of exported){assert.ok(filename.startsWith(base));const value=await fs.readFile(filename,'utf8');assert.equal(value.includes('DO_NOT_EXPORT'),false);assert.equal(value.includes(f.getSession().token),false);}
 await host.runNow();let history=JSON.parse(await fs.readFile(path.join(base,'실행기록','2026-12-04.json'),'utf8'));assert.equal(history.events.length,1);
 f.setUnavailable(true);await host.runNow();await host.runNow();assert.equal(f.notifications.filter(x=>x.type==='alert').length,1);
 f.setUnavailable(false);await host.runNow();assert.equal(f.notifications.filter(x=>x.type==='resolved').length,1);
 history=JSON.parse(await fs.readFile(path.join(base,'실행기록','2026-12-04.json'),'utf8'));assert.equal(history.events.length,3);
 assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].ms,60000);
});
test('changed identity and denied account responses never publish reports',async t=>{
 const root=path.join(await temp(t),'reports'),f=fixture(root);let host;
 f.options.readPortfolio=async()=>{f.setSession({...f.getSession(),sessionId:randomUUID()});return {status:'unavailable'};};host=createOperationsSupervisor(f.options);t.after(()=>host.stop());host.start();await host.runNow();await assert.rejects(fs.stat(path.join(f.base(),'보고서','2026-12-04.json')),{code:'ENOENT'});
 const other=fixture(root,{listAccounts:async()=>({status:'unavailable'})}),denied=createOperationsSupervisor(other.options);t.after(()=>denied.stop());denied.start();assert.equal((await denied.runNow()).state,'attention');await assert.rejects(fs.stat(path.join(f.base(),'보고서','2026-12-04.json')),{code:'ENOENT'});
});
test('symlink/junction report roots are rejected without writing outside root',async t=>{
 const directory=await temp(t),outside=path.join(directory,'outside'),root=path.join(directory,'link');await fs.mkdir(outside);
 try{await fs.symlink(outside,root,process.platform==='win32'?'junction':'dir');}catch(e){if(['EPERM','EACCES','ENOTSUP'].includes(e.code)){t.skip('symlinks unavailable');return;}throw e;}
 const f=fixture(root),host=createOperationsSupervisor(f.options);t.after(()=>host.stop());host.start();assert.equal((await host.runNow()).state,'attention');assert.deepEqual(await fs.readdir(outside),[]);
});
test('one observation at a time; stopping suppresses late results',async t=>{
 const root=path.join(await temp(t),'reports'),f=fixture(root);let release,entered;
 const enteredPromise=new Promise(resolve=>{entered=resolve;});f.options.readProfiles=async()=>{entered();return new Promise(resolve=>{release=()=>resolve({status:'ready',actorId:f.getSession().actorId,sessionId:f.getSession().sessionId,connectionId:f.connectionId,items:[f.item]});});};
 const host=createOperationsSupervisor(f.options);host.start();const pending=host.runNow();await enteredPromise;assert.equal((await host.runNow()).state,'busy');host.stop();release();await pending;await assert.rejects(fs.stat(path.join(f.base(),'보고서','2026-12-04.json')),{code:'ENOENT'});assert.equal(f.timers.size,0);
});
test('disabled mode creates no timers, files or session access',async()=>{
 const host=createOperationsSupervisor({getSession:()=>{throw Error('unexpected');}});assert.equal(host.start(),false);assert.equal((await host.runNow()).state,'disabled');
});

test('linked advertiser gets a folder even while product data is unavailable',async t=>{
 const root=path.join(await temp(t),'reports'),f=fixture(root,{readProfiles:async()=>({status:'unavailable'})});
 const host=createOperationsSupervisor(f.options);host.start();t.after(()=>host.stop());
 assert.equal((await host.runNow()).state,'attention');
 const info=JSON.parse(await fs.readFile(path.join(f.base(),'업체정보.json'),'utf8'));
 assert.equal(info.connectionId,f.connectionId);assert.equal(info.name,'../../업체명');
 await assert.rejects(fs.stat(path.join(f.base(),'보고서','2026-12-04.json')),{code:'ENOENT'});
});

test('dated end publishes an immutable original and hash only after verified OFF, surviving restart',async t=>{
 const root=path.join(await temp(t),'reports'),f=fixture(root);let at=Date.UTC(2026,11,4,9),off=false;
 f.item.schedule={mode:'dated',startDate:'2026-12-04',endDate:'2026-12-04',endAction:'stop_ad'};
 f.item.settings.windows=[{...f.item.settings.windows[0],day:5}];
 f.options.now=()=>at;f.setSession({...f.getSession(),expiresAtMs:at+86400000});
 const portfolio=f.options.readPortfolio;f.options.readPortfolio=async()=>{const p=await portfolio();p.items[0].advertising={state:off?'OFF_AIR':'ON_AIR',reason:'ELIGIBLE',observedAtMs:at};return p;};
 let host=createOperationsSupervisor(f.options);host.start();t.after(()=>host.stop());await host.runNow();
 const indexPath=path.join(f.base(),'보고서','인계목록.json');assert.equal(JSON.parse(await fs.readFile(indexPath)).events.length,0);
 off=true;await host.runNow();const entry=JSON.parse(await fs.readFile(indexPath)).events[0];assert.equal(entry.kind,'schedule_ended');
 const file=path.join(f.base(),'보고서',entry.month,entry.id,'운영보고서.md'),original=await fs.readFile(file);
 assert.equal(require('node:crypto').createHash('sha256').update(original).digest('hex'),entry.sha256);
 at+=60000;host.stop();host=createOperationsSupervisor(f.options);host.start();await host.runNow();
 assert.equal(JSON.parse(await fs.readFile(indexPath)).events.length,1);assert.deepEqual(await fs.readFile(file),original);
 assert.match(original.toString(),/기간 전체 성과 확정 보고서가 아닙니다/);
});

test('manual running-to-stopped transition is archived once and never inferred from unavailable state',async t=>{
 const root=path.join(await temp(t),'reports'),f=fixture(root),read=f.options.readPortfolio;let mode='running';
 f.options.readPortfolio=async()=>{const p=await read();if(mode==='unknown')p.items[0].state=null;else p.items[0].state.running=mode==='running';return p;};
 const host=createOperationsSupervisor(f.options);host.start();t.after(()=>host.stop());await host.runNow();
 mode='unknown';await host.runNow();let index=JSON.parse(await fs.readFile(path.join(f.base(),'보고서','인계목록.json')));assert.equal(index.events.length,0);
 mode='running';await host.runNow();mode='stopped';await host.runNow();await host.runNow();
 index=JSON.parse(await fs.readFile(path.join(f.base(),'보고서','인계목록.json')));assert.equal(index.events.length,1);assert.equal(index.events[0].kind,'operation_stopped');
});

test('real portfolio timeout metadata is distinguished from unknown failures without exporting upstream secrets',async t=>{
 for(const mode of ['timeout','unknown','throw']){
  const root=path.join(await temp(t),'reports'),f=fixture(root);f.options.readPortfolio=async()=>{if(mode==='throw')throw Error('portfolio_timeout PRIVATE postgresql://password');return {status:'unavailable',reason:mode==='timeout'?'timeout':'PRIVATE postgresql://password',response:'DO_NOT_EXPORT'};};
  const host=createOperationsSupervisor(f.options);t.after(()=>host.stop());host.start();assert.equal((await host.runNow()).state,'attention');
  const status=host.status();assert.deepEqual(status.diagnostics,[{stage:'portfolio',reason:mode==='timeout'?'portfolio_timeout':'portfolio_unavailable',connectionId:f.connectionId,observedAtMs:f.options.now()}]);assert.doesNotMatch(JSON.stringify(status),/PRIVATE|postgresql|password|DO_NOT_EXPORT/);await assert.rejects(fs.stat(path.join(f.base(),'보고서','2026-12-04.json')),{code:'ENOENT'});
 }
});
test('successful retry clears per-account diagnostics while unavailable product alerts are separate',async t=>{
 const root=path.join(await temp(t),'reports'),f=fixture(root),healthy=f.options.readPortfolio;let fail=true;f.options.readPortfolio=async()=>fail?{status:'unavailable',reason:'timeout'}:healthy();
 const host=createOperationsSupervisor(f.options);t.after(()=>host.stop());host.start();await host.runNow();assert.equal(host.status().diagnostics.length,1);fail=false;f.setUnavailable(true);assert.equal((await host.runNow()).state,'ready');assert.deepEqual(host.status().diagnostics,[]);assert.equal(f.notifications.some(x=>x.code==='status_unavailable'),true);
});
test('profile response validation identifies its stage and changing identity clears diagnostics',async t=>{
 const root=path.join(await temp(t),'reports'),f=fixture(root);f.item.settings.minBid=1;const host=createOperationsSupervisor(f.options);t.after(()=>host.stop());host.start();await host.runNow();assert.equal(host.status().diagnostics[0].stage,'profiles_validation');assert.equal(host.status().diagnostics[0].reason,'response_invalid');f.setSession({...f.getSession(),sessionId:randomUUID()});assert.deepEqual(host.status().diagnostics,[]);
});
test('supervisor deadline records the actual stalled stage and suppresses late results',async t=>{
 const root=path.join(await temp(t),'reports'),f=fixture(root);let release,entered;const ready=new Promise(resolve=>{entered=resolve;});f.options.readProfiles=()=>{entered();return new Promise(resolve=>{release=resolve;});};
 const host=createOperationsSupervisor(f.options);t.after(()=>host.stop());host.start();const pending=host.runNow();await ready;const timeout=[...f.timers.values()].find(x=>x.ms===45000);assert.ok(timeout);timeout.fn();assert.equal((await pending).state,'attention');assert.deepEqual(host.status().diagnostics,[{stage:'profiles',reason:'observation_timeout',connectionId:f.connectionId,observedAtMs:f.options.now()}]);
 release({status:'ready',actorId:f.getSession().actorId,sessionId:f.getSession().sessionId,connectionId:f.connectionId,items:[f.item]});await new Promise(resolve=>setImmediate(resolve));await assert.rejects(fs.stat(path.join(f.base(),'보고서','2026-12-04.json')),{code:'ENOENT'});assert.equal(f.timers.size,1);
});
test('a timeout followed by an identity change cannot expose the prior company diagnostic',async t=>{
 const root=path.join(await temp(t),'reports'),f=fixture(root);let entered;const ready=new Promise(resolve=>{entered=resolve;});f.options.readProfiles=()=>{entered();return new Promise(()=>{});};const host=createOperationsSupervisor(f.options);t.after(()=>host.stop());host.start();const pending=host.runNow();await ready;[...f.timers.values()].find(x=>x.ms===45000).fn();f.setSession({...f.getSession(),sessionId:randomUUID()});await pending;assert.deepEqual(host.status().diagnostics,[]);
});


test('cloud reports never import previous PC history and show upload failures',async t=>{
 const root=path.join(await temp(t),'reports'),f=fixture(root);let at=f.options.now();
 const old=createOperationsSupervisor(f.options);old.start();await old.runNow();old.stop();
 const batches=[],cutoff=at+1;at+=10;let fail=false;
 const cloudStorage={startedAtMs:cutoff,status:()=>({state:fail?'failed':'saved'}),sync:async x=>{batches.push(x.documents);return !fail;}};
 const host=createOperationsSupervisor({...f.options,now:()=>at,cloudStorage});host.start();t.after(()=>host.stop());
 assert.equal((await host.runNow()).state,'ready');assert.ok(batches.length);
 for(const d of batches.flat()){assert.doesNotMatch(d.content,/DO_NOT_EXPORT/);if(d.key.startsWith('실행기록/'))assert.ok(JSON.parse(d.content).events.every(e=>e.observedAtMs>=cutoff));}
 fail=true;assert.equal((await host.runNow()).state,'attention');assert.equal(host.status().cloud.state,'failed');
});
