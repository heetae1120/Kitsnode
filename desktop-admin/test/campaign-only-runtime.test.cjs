'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createAdvertisingScheduleRuntime}=require('../advertising-schedule-runtime.cjs');
const {createExactTargetFreshener}=require('../product-data-bridge.cjs');
const {createAdvertisingScheduleJournal}=require('../advertising-schedule-journal.cjs');
const {validAdvertisingScheduleRecord}=require('../advertising-schedule-host.cjs');
const {installAdvertisingScheduleStatusBridge}=require('../advertising-schedule-status-bridge.cjs');
const actorId=randomUUID(),sessionId=randomUUID(),connectionId=randomUUID(),profileId=randomUUID(),ruleId=randomUUID(),generation=randomUUID();
const scope={connectionId,campaignId:'cmp-pilot',groupId:'grp-pilot',productId:'nad-pilot'},at=s=>Date.parse('2026-12-'+s+'+09:00');
for(const [bootstrapInside,reserving,cancel] of [[false,false],[true,false],[false,true],[false,true,true]])test('campaign-only private runtime '+(cancel?'cancel exact future registration, ':reserving?'future child preparation, ':bootstrapInside?'initial OFF inside bootstrap, ':'')+'executes OFF at end and ON/resume next day through real bridge contracts and durable company records',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'kits-schedule-runtime-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));let time=at(bootstrapInside?'04T18:00:00':'04T22:59:00'),running=!reserving,groupEnabled=!reserving&&!bootstrapInside,campaignEnabled=!reserving,adEnabled=!reserving,version=3;const calls=[],telemetry=[],listeners=new Set();
 const settings={minBid:50,maxBid:5000,maxChange:100,dailyBudget:10000,windows:Array.from({length:7},(_,day)=>({day,startMinute:1080,endMinute:1380,pcRank:1,mobileRank:1,maxBid:5000}))};
 const profile={id:profileId,revision:2,name:'합성 시범',settings,representativeKeyword:'합성 키워드',device:'pc',searchSurface:'shopping',schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'stop_ad'},selected:true,createdAt:'2026-12-04T00:00:00Z',updatedAt:'2026-12-04T00:00:00Z'};
 const state=()=>({ruleId,ruleVersion:8,controlVersion:version,running,stopReason:running?null:'admin_stopped',startAllowed:!running,blockReason:running?'already_running':'none',settingsFingerprint:'a'.repeat(64),date:new Date(time+32400000).toISOString().slice(0,10),spendWon:0,observedAtMs:time,dailyBudgetWon:10000,inFlight:false,settings:{minBid:50,maxBid:5000,maxChange:100,singleWriterAgreement:true,windows:settings.windows}});
 const session=()=>({actorId,sessionId,token:'SYNTHETIC_ONLY',expiresAtMs:at('08T00:00:00')});
 const frame={url:'kitsadmin://ui/index.html'},webContents={mainFrame:frame,isDestroyed:()=>false};
 let proofUntil=0;const transport=async(url,init)=>{assert.equal(init.method,'POST');const body=JSON.parse(init.body);calls.push({route:new URL(url).pathname,body});
  if(url.endsWith('/autobid-target-refresh')){proofUntil=time+300000;return Response.json({ok:true,...scope});}
  if(url.endsWith('/autobid-advertising-profiles')&&time>=proofUntil)return new Response(null,{status:409});
  if(url.endsWith('/autobid-advertising-profiles')&&body.action==='overview')return Response.json({ok:true,mode:'saved_profiles',execution:'disabled',generation,items:[{...profile,campaignId:scope.campaignId,groupId:scope.groupId,productId:scope.productId}]});
  if(url.endsWith('/autobid-advertising-profiles'))return Response.json({ok:true,mode:'saved_profiles',execution:'disabled',generation,item:profile,revision:2});
  if(url.endsWith('/admin/execution-control')){if(body.action==='stop'){assert.equal(body.expectedRuleVersion,8);assert.equal(body.expectedControlVersion,version);running=false;version++;}return Response.json({ok:true,state:state()});}
  if(url.endsWith('/autobid-campaign-advertising')){if(body.action==='update')campaignEnabled=body.enabled;return Response.json({ok:true,status:body.action==='update'?'observed_applied':'observed',connectionId,campaignId:scope.campaignId,campaignEnabled,campaignStatus:campaignEnabled?'ELIGIBLE':'PAUSED',automationRunning:running,inFlight:false,writeEnabled:true,fetchedAtMs:time,fingerprint:'c'.repeat(64),groupCount:1,enabledGroupCount:groupEnabled?1:0,enabledGroups:groupEnabled?[{groupId:scope.groupId,name:'pilot'}]:[],groupsFingerprint:'d'.repeat(64),...(body.action==='update'?{operationId:body.operationId,changed:true}:{})});}
  if(url.endsWith('/autobid-group-advertising')){if(body.action==='update'){assert.equal(running,false);assert.equal(body.expectedEnabled,body.target==='ad'?adEnabled:groupEnabled);assert.equal(body.expectedFingerprint,'b'.repeat(64));const lastRead=calls.slice(0,-1).filter(c=>c.route==='/api/autobid-group-advertising').at(-1);assert.equal(lastRead.body.action,'read');if(body.target==='ad')adEnabled=body.enabled;else groupEnabled=body.enabled;}return Response.json({ok:true,status:body.action==='update'?'observed_applied':'observed',...scope,groupEnabled,groupStatus:groupEnabled?'ELIGIBLE':'PAUSED',campaignEnabled,campaignStatus:campaignEnabled?'ELIGIBLE':'PAUSED',adEnabled,adStatus:adEnabled?'ELIGIBLE':'PAUSED',servingEligible:campaignEnabled&&groupEnabled&&adEnabled,automationRunning:running,inFlight:false,writeEnabled:true,fetchedAtMs:time,fingerprint:'b'.repeat(64),...(body.action==='update'?{operationId:body.operationId,changed:true}:{})});}
  if(url.endsWith('/autobid-profile-preflight'))return Response.json({ok:true,mode:'read_only',profileId:body.profileId,profileRevision:body.expectedProfileRevision,checkedAtMs:time,individualBidSetupRequired:false});
  if(url.endsWith('/autobid-profile-execution')){assert.equal(body.action,'resume');assert.equal(body.expectedRuleId,ruleId);assert.equal(body.expectedControlVersion,version);assert.equal(groupEnabled,true);running=true;version++;return Response.json({ok:true,profileId,profileRevision:2,state:state(),automationState:'awaiting_observations',advertisingChanged:false});}throw Error('unexpected route');
 };
 const runtime=createAdvertisingScheduleRuntime({campaignOnly:true,bridgeOptions:{enabled:true,webContents,getSession:session,subscribeSession:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},transport,ensureTargetFresh:createExactTargetFreshener({getSession:session,transport,now:()=>time})},reportRoot:root,now:()=>time,onStopped:value=>{assert.equal(value.state.running,false);telemetry.push({kind:'stop',controlVersion:value.state.controlVersion});},onApplied:value=>{assert.equal(value.response.groupEnabled,groupEnabled);telemetry.push({kind:groupEnabled?'group_on':'group_off'});},onStarted:value=>{assert.equal(groupEnabled,true);assert.equal(value.response.state.running,true);assert.equal(value.input.profileId,profileId);assert.equal(value.input.groupId,scope.groupId);telemetry.push({kind:'start',controlVersion:value.response.state.controlVersion});}});t.after(()=>runtime.dispose());
 const input={...scope,profileId,expectedProfileRevision:2,operationId:randomUUID(),manageAdvertising:true,...(reserving?{reservationOnly:true}:{})},response={status:'ready',actorId,sessionId,connectionId,productId:scope.productId,profileId,profileRevision:2,state:state(),automationState:reserving?'reserved':'awaiting_observations',advertisingChanged:false};
 if(reserving){
  profile.schedule={mode:'dated',startDate:'2026-12-05',endDate:'2026-12-05',endAction:'stop_ad'};
  settings.windows=settings.windows.filter(w=>w.day===5);
  assert.equal((await runtime.prepareStart({session:session(),input})).ok,true);
  assert.equal(calls.some(c=>c.body.action==='update'),false);
  const receipt=await runtime.arm({session:session(),input,response:{...response,state:state()}});
  assert.equal(receipt.phase,'off_confirmed',receipt.reason);
  assert.equal(receipt.ok,true);
  assert.deepEqual([campaignEnabled,groupEnabled,adEnabled,running],[false,true,true,false]);
  const cancellationHandlers=new Map(),senderEvent={sender:webContents,senderFrame:frame};
  const uninstall=installAdvertisingScheduleStatusBridge({
    ipcMain:{handle:(name,fn)=>cancellationHandlers.set(name,fn),removeHandler:name=>cancellationHandlers.delete(name)},
    webContents,getSession:session,now:()=>time,readStatus:()=>runtime.host.status(),cancelWaiting:runtime.cancelWaiting
  });
  t.after(uninstall);
  const reviewed={...scope,profileId},row=(await cancellationHandlers.get('advertising-schedule:status')(senderEvent,reviewed)).record;
  const removal={...reviewed,expectedProfileRevision:row.profileRevision,expectedUpdatedAtMs:row.updatedAtMs};
  const remove=cancellationHandlers.get('advertising-schedule:cancel');
  const before=calls.filter(c=>c.body.action==='update').length;
  assert.equal((await remove({...senderEvent,senderFrame:{}},removal)).status,'unavailable');
  assert.equal((await remove(senderEvent,{...removal,expectedUpdatedAtMs:row.updatedAtMs-1})).status,'unavailable');
  assert.equal((await remove(senderEvent,{...removal,actorId})).status,'unavailable');
  assert.equal(calls.filter(c=>c.body.action==='update').length,before);
  if(cancel){
   const result=await remove(senderEvent,removal);
   assert.equal(result.status,'ready',result.reason);
   assert.equal(result.record.phase,'disarmed');
   assert.deepEqual([campaignEnabled,groupEnabled,adEnabled,running],[false,false,false,false]);
   assert.equal((await remove(senderEvent,removal)).status,'unavailable');
   assert.equal((await createAdvertisingScheduleJournal({root,validate:validAdvertisingScheduleRecord}).load(actorId))[0].phase,'disarmed');
   time=at('05T18:00:00');await runtime.host.runNow();
   assert.deepEqual([campaignEnabled,groupEnabled,adEnabled,running],[false,false,false,false]);
   assert.equal(calls.filter(c=>c.body.action==='update').length,before+2);
   return;
  }
  time=at('05T18:00:00');await runtime.host.runNow();
  assert.equal((await remove(senderEvent,removal)).status,'unavailable');
  assert.deepEqual([campaignEnabled,groupEnabled,adEnabled,running],[true,true,true,true]);
  time=at('05T23:00:00');await runtime.host.runNow();
  assert.deepEqual([campaignEnabled,groupEnabled,adEnabled,running],[false,false,false,false]);
  return;
 }
 assert.equal((await runtime.arm({session:session(),input,response})).ok,true);if(bootstrapInside){assert.equal(groupEnabled,true,'arm waits for actual group ON and bid resume');await runtime.host.runNow();assert.equal(groupEnabled,true);assert.equal(running,true);assert.equal(version,5);assert.deepEqual(telemetry,[{kind:'stop',controlVersion:4},{kind:'group_on'},{kind:'start',controlVersion:5}]);assert.equal(runtime.host.status().records[0].phase,'running');assert.deepEqual(calls.filter(c=>c.body.action==='update').map(c=>c.body.enabled),[true]);assert.equal(calls.filter(c=>c.route==='/api/admin/execution-control'&&c.body.action==='stop').length,1);assert.equal(calls.filter(c=>c.route==='/api/autobid-profile-execution'&&c.body.action==='resume').length,1);}time=at('04T23:00:00');await runtime.host.runNow();assert.equal(groupEnabled,false);assert.equal(adEnabled,false);assert.equal(campaignEnabled,false);assert.equal(running,false);assert.equal(runtime.host.status().records[0].phase,'off_confirmed');
 const recordFile=path.join(root,actorId,'업체-'+connectionId,'실행기록','광고일정',input.operationId+'.json');const off=JSON.parse(await fs.readFile(recordFile,'utf8'));assert.equal(off.phase,'off_confirmed');assert.equal(off.creativeOffOwned,true);assert.doesNotMatch(JSON.stringify(off),/SYNTHETIC|token|expiresAt/);
 time=at('05T18:00:00');await runtime.host.runNow();assert.equal(groupEnabled,true);assert.equal(running,true);assert.equal(runtime.host.status().records[0].phase,'running');assert.deepEqual(calls.filter(c=>c.body.action==='update').map(c=>c.body.enabled),bootstrapInside?[true,false,false,false,true,true,true]:[false,false,false,true,true,true]);assert.equal(calls.filter(c=>c.route==='/api/autobid-target-refresh').length,3,'one initial refresh and one per boundary; expired overnight proof renewed before profile read');
 const deleteInput={...scope,profileId,expectedRevision:2};assert.equal((await runtime.prepareDelete({session:session(),input:deleteInput,guard:async()=>true})).reason,'group_running');
 const beforeAdCheck=calls.filter(c=>c.body.action==='update').length;adEnabled=false;for(const candidateTime of [time]){const savedTime=time;time=candidateTime;const rejected=await runtime.prepareStart({session:session(),input:{...input,operationId:randomUUID()}});assert.equal(rejected.reason,'ad_off');assert.equal(calls.filter(c=>c.body.action==='update').length,beforeAdCheck,'OFF creative blocks starts before parent switches');time=savedTime;}adEnabled=true;
 const delayedInput={...input,operationId:randomUUID()};assert.equal((await runtime.prepareStart({session:session(),input:delayedInput})).ok,true);
 const stoppedCampaign=await runtime.stopCampaign({connectionId,campaignId:scope.campaignId,operationId:randomUUID()});assert.equal(stoppedCampaign.campaignOffConfirmed,true);assert.equal(campaignEnabled,false);assert.equal(groupEnabled,true);assert.equal(running,false);
 running=true;version++;const delayedResponse={...response,state:state()};assert.equal((await runtime.arm({session:session(),input:delayedInput,response:delayedResponse})).reason,'campaign_stopped');assert.equal(running,false,'late start generation is stopped without rearming');assert.equal(campaignEnabled,false);
 const switches=calls.filter(c=>c.body.action==='update').length;assert.equal((await runtime.prepareDelete({session:session(),input:deleteInput,guard:async()=>true})).ok,true);assert.equal(calls.filter(c=>c.body.action==='update').length,switches);assert.equal((await runtime.prepareDelete({session:session(),input:{...deleteInput,expectedRevision:99},guard:async()=>true})).reason,'profile_changed');
 await runtime.disarm({actorId,connectionId,productId:scope.productId});time=at('05T23:00:00');const before=calls.length;await runtime.host.runNow();assert.equal(calls.length,before,'manual disarm prevents later automatic writes');runtime.dispose();assert.equal(listeners.size,0);
 const journal=createAdvertisingScheduleJournal({root,validate:validAdvertisingScheduleRecord});const records=await journal.load(actorId);assert.equal(records.length,1);assert.equal(records[0].phase,'disarmed');assert.deepEqual(await journal.load(randomUUID()),[]);
 const handlers=new Map(),event={sender:webContents,senderFrame:frame};const disposeStatus=installAdvertisingScheduleStatusBridge({ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents,getSession:session,readStatus:()=>({records}),now:()=>time});const query={...scope,profileId};const status=await handlers.get('advertising-schedule:status')(event,query);assert.equal(status.record.phase,'disarmed');assert.equal(Object.hasOwn(status.record,'sessionId'),false);assert.equal(Object.hasOwn(status.record,'armId'),false);assert.equal((await handlers.get('advertising-schedule:status')({},query)).status,'unavailable');assert.equal((await handlers.get('advertising-schedule:status')(event,{...query,connectionId:randomUUID()})).record,null);records[0].sessionId=randomUUID();assert.equal((await handlers.get('advertising-schedule:status')(event,query)).record.reason,'manual_disarmed');disposeStatus();assert.equal(handlers.size,0);
 await assert.rejects(journal.save({...records[0],updatedAtMs:records[0].armedAtMs-1}));await assert.rejects(journal.save({...records[0],sessionId:randomUUID()}));
});

test('journal refuses symlinked company folders and interrupted step writes',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'kits-schedule-path-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const journal=createAdvertisingScheduleJournal({root,validate:validAdvertisingScheduleRecord});await journal.load(actorId);const outside=await fs.mkdtemp(path.join(os.tmpdir(),'kits-schedule-outside-'));t.after(()=>fs.rm(outside,{recursive:true,force:true}));await fs.symlink(outside,path.join(root,actorId,'업체-'+connectionId),process.platform==='win32'?'junction':'dir');await assert.rejects(journal.load(actorId),/unsafe_schedule_path/);
});
