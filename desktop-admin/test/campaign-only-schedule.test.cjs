'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {createAdvertisingScheduleHost}=require('../advertising-schedule-host.cjs');
const actorId=randomUUID(),sessionId=randomUUID(),connectionId=randomUUID(),at=s=>Date.parse('2026-12-'+s+'+09:00');
async function fixture(count=2,extra={}){let t=at(extra.initialAt??'11T18:30:00'),enabled=extra.reserving!==true;const calls=[],saved=new Map(),states=new Map(),profiles=new Map(),scopes=[],groupFlags=new Map(),adFlags=new Map();
const session=()=>({actorId,sessionId,token:'SYNTHETIC',expiresAtMs:at('19T00:00:00')});
for(let n=1;n<=count;n++){const scope={connectionId,campaignId:'cmp-one',groupId:'grp-'+n,productId:'nad-'+n},settings={minBid:50,maxBid:1000,maxChange:50,dailyBudget:10000,windows:Array.from({length:7},(_,day)=>({day,startMinute:1080,endMinute:1380,pcRank:1,mobileRank:1,maxBid:1000}))};scopes.push(scope);groupFlags.set(scope.productId,!extra.reserving);adFlags.set(scope.productId,!extra.reserving);profiles.set(scope.productId,{id:randomUUID(),revision:1,selected:true,representativeKeyword:'합성 '+n,device:'pc',searchSurface:'shopping',settings,schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'stop_ad'}});states.set(scope.productId,{ruleId:randomUUID(),ruleVersion:1,controlVersion:2,running:!extra.reserving,stopReason:extra.reserving?'admin_stopped':null,startAllowed:false,blockReason:extra.reserving?'approval_required':'already_running',settingsFingerprint:'a'.repeat(64),spendWon:0,dailyBudgetWon:10000,inFlight:false,settings:{minBid:50,maxBid:1000,maxChange:50,singleWriterAgreement:true,windows:settings.windows}});}
const state=id=>({...structuredClone(states.get(id)),date:new Date(t+32400000).toISOString().slice(0,10),observedAtMs:t});const campaign=()=>({status:'ready',actorId,sessionId,connectionId,campaignId:'cmp-one',campaignEnabled:enabled,enabledGroups:extra.enabledGroups??[],automationRunning:[...states.values()].some(s=>s.running),inFlight:[...states.values()].some(s=>s.inFlight),writeEnabled:true});
const options={enabled:true,campaignOnly:true,getSession:async()=>session(),subscribeSession:()=>()=>{},now:()=>t,timers:{setTimer:()=>1,clearTimer:()=>{}},journal:{load:async()=>[],save:async r=>{saved.set(r.armId,structuredClone(r));return {ok:true};}},readProfile:async x=>({status:'ready',actorId,sessionId,...x.scope,item:profiles.get(x.scope.productId)}),readControl:async x=>state(x.productId),stopBid:async x=>{calls.push('STOP:'+x.scope.productId);const s=states.get(x.scope.productId);assert.equal(s.controlVersion,x.expectedControlVersion);s.running=false;s.controlVersion++;s.stopReason='admin_stopped';s.blockReason='approval_required';return state(x.scope.productId);},readGroup:async scope=>({status:'ready',actorId,sessionId,...scope,groupEnabled:groupFlags.get(scope.productId),adEnabled:adFlags.get(scope.productId),campaignEnabled:enabled,automationRunning:states.get(scope.productId).running,inFlight:states.get(scope.productId).inFlight,writeEnabled:true}),updateGroup:async x=>{const target=x.target==='ad'?'AD':'GROUP';calls.push(target+'_'+(x.enabled?'ON:':'OFF:')+x.productId);const row=[...saved.values()].find(r=>r.scope.productId===x.productId);assert.equal(row.phase,x.enabled?'on_sending':'off_sending');assert.equal(row.pendingOperationId,x.operationId);assert.equal(states.get(x.productId).running,false);if(target==='AD'&&!x.enabled)assert.equal(row.creativeOffOwned,true);if(extra.failSwitch?.(x))return {status:'unavailable'};(target==='AD'?adFlags:groupFlags).set(x.productId,x.enabled);return {status:'ready',actorId,sessionId,...Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,x[k]])),groupEnabled:groupFlags.get(x.productId),adEnabled:adFlags.get(x.productId),campaignEnabled:enabled,automationRunning:false,inFlight:false,writeEnabled:true,applied:true};},readCampaign:async()=>campaign(),updateCampaign:async x=>{calls.push(x.enabled?'CAMPAIGN_ON':'CAMPAIGN_OFF');assert.equal([...states.values()].some(s=>s.running||s.inFlight),false);enabled=x.enabled;return {...campaign(),applied:true};},resumeProfile:async x=>{calls.push('RESUME:'+x.productId);const s=states.get(x.productId);s.running=true;s.controlVersion++;s.stopReason=null;return {status:'ready',actorId,sessionId,connectionId,productId:x.productId,profileId:x.profileId,profileRevision:x.expectedProfileRevision,automationState:'awaiting_observations',advertisingChanged:false,state:state(x.productId)};},...extra};const host=createAdvertisingScheduleHost(options);host.start();
for(const scope of scopes){const p=profiles.get(scope.productId);assert.equal((await host.armAfterVerifiedUserStart({session:session(),input:{...scope,reservationOnly:extra.reserving===true,profileId:p.id,expectedProfileRevision:p.revision,operationId:randomUUID()},profile:p,response:{status:'ready',actorId,sessionId,connectionId,productId:scope.productId,profileId:p.id,profileRevision:p.revision,automationState:extra.reserving?'reserved':'awaiting_observations',advertisingChanged:false,state:state(scope.productId)}})).ok,!extra.failReservation);}
await host.runNow();return {host,options,calls,saved,states,profiles,scopes,groupFlags,adFlags,clock:v=>t=at(v)};}
test('same-campaign schedules stop registered bids, parent, groups and creatives and restore owned switches next window',async()=>{const f=await fixture();try{f.clock('11T23:00:00');await f.host.runNow();assert.deepEqual(f.calls,['STOP:nad-1','STOP:nad-2','CAMPAIGN_OFF','GROUP_OFF:nad-1','AD_OFF:nad-1','GROUP_OFF:nad-2','AD_OFF:nad-2']);assert.ok(f.host.status().records.every(r=>r.phase==='off_confirmed'));f.clock('12T18:00:00');await f.host.runNow();assert.deepEqual(f.calls,['STOP:nad-1','STOP:nad-2','CAMPAIGN_OFF','GROUP_OFF:nad-1','AD_OFF:nad-1','GROUP_OFF:nad-2','AD_OFF:nad-2','AD_ON:nad-1','CAMPAIGN_ON','GROUP_ON:nad-1','RESUME:nad-1','AD_ON:nad-2','GROUP_ON:nad-2','RESUME:nad-2']);assert.ok(f.host.status().records.every(r=>r.phase==='running'));}finally{f.host.stop();}});

test('a missing peer budget blocks shared campaign and every creative/group ON before the first write',async()=>{
 const reads=[];const f=await fixture(2,{checkStartBudget:async x=>{reads.push(x.scope.productId);return {ok:x.scope.productId!=='nad-2',reason:'budget_unavailable'};}});
 try{f.clock('11T23:00:00');await f.host.runNow();f.calls.length=0;f.clock('12T18:00:00');await f.host.runNow();assert.ok(reads.includes('nad-1'));assert.ok(reads.includes('nad-2'));assert.deepEqual(f.calls,[]);assert.ok(f.host.status().records.every(r=>r.phase==='hold'));}finally{f.host.stop();}
});

test('all peer budgets pass before parent ON and already resumed peers do not block the remaining starts',async()=>{
 let f;const checks=[];f=await fixture(2,{checkStartBudget:async x=>{assert.equal(f.states.get(x.scope.productId).running,false);checks.push(x.scope.productId);return {ok:true};}});
 try{f.clock('11T23:00:00');await f.host.runNow();f.calls.length=0;f.clock('12T18:00:00');await f.host.runNow();assert.ok(f.host.status().records.every(r=>r.phase==='running'));assert.deepEqual(checks.slice(0,2),['nad-1','nad-2']);assert.equal(f.calls.filter(x=>x==='CAMPAIGN_ON').length,1);}finally{f.host.stop();}
});

test('first future registration turns registered switches OFF and restores them exactly at its first start',async()=>{const f=await fixture(1,{initialAt:'11T17:55:00'});try{assert.deepEqual(f.calls,['STOP:nad-1','CAMPAIGN_OFF','GROUP_OFF:nad-1','AD_OFF:nad-1']);assert.equal(f.host.status().records[0].phase,'off_confirmed');assert.equal(f.host.status().records[0].creativeOffOwned,true);assert.equal(f.states.get('nad-1').running,false);const waiting=[...f.calls];f.clock('11T17:59:59');await f.host.runNow();assert.deepEqual(f.calls,waiting);f.clock('11T18:00:00');await f.host.runNow();assert.deepEqual(f.calls.slice(waiting.length),['AD_ON:nad-1','CAMPAIGN_ON','GROUP_ON:nad-1','RESUME:nad-1']);assert.equal(f.host.status().records[0].phase,'running');assert.equal(f.host.status().records[0].creativeOffOwned,false);assert.equal(f.states.get('nad-1').running,true);assert.equal(f.groupFlags.get('nad-1'),true);assert.equal(f.adFlags.get('nad-1'),true);}finally{f.host.stop();}});
test('manual campaign disarm cancels all future starts and does not touch group switches',async()=>{const f=await fixture();try{assert.equal((await f.host.disarmCampaign({actorId,connectionId,campaignId:'cmp-one'})).ok,true);f.clock('12T18:00:00');await f.host.runNow();assert.deepEqual(f.calls,[]);assert.ok(f.host.status().records.every(r=>r.phase==='disarmed'));}finally{f.host.stop();}});
test('unknown campaign OFF holds the whole campaign and never resends at later boundaries',async()=>{let writes=0;const f=await fixture(2,{updateCampaign:async()=>{writes++;return {status:'unavailable'};}});try{f.clock('11T23:00:00');await f.host.runNow();assert.equal(writes,1);assert.ok(f.host.status().records.every(r=>r.phase==='hold'&&r.reason==='write_result_unknown'));f.clock('12T18:00:00');await f.host.runNow();assert.equal(writes,1);}finally{f.host.stop();}});
test('a peer in flight must drain before the parent can switch OFF',async()=>{const f=await fixture();try{f.states.get('nad-2').inFlight=true;f.clock('11T23:00:00');await f.host.runNow();assert.equal(f.calls.includes('CAMPAIGN_OFF'),false);f.states.get('nad-2').inFlight=false;f.clock('11T23:00:02');await f.host.runNow();assert.equal(f.calls.filter(x=>x==='CAMPAIGN_OFF').length,1);assert.equal(f.calls.filter(x=>x==='STOP:nad-2').length,1);}finally{f.host.stop();}});

test('deleting one stopped profile cancels only its reservation and ignores a different revision',async()=>{const f=await fixture();try{f.clock('11T23:00:00');await f.host.runNow();const first=f.host.status().records.find(r=>r.scope.productId==='nad-1');await f.host.disarm({actorId,connectionId,productId:'nad-1',profileId:first.profileId,profileRevision:first.profileRevision+1});assert.equal(f.host.status().records.find(r=>r.armId===first.armId).phase,'off_confirmed');await f.host.disarm({actorId,connectionId,productId:'nad-1',profileId:first.profileId,profileRevision:first.profileRevision});assert.equal(f.host.status().records.find(r=>r.armId===first.armId).phase,'disarmed');assert.equal(f.host.status().records.find(r=>r.scope.productId==='nad-2').phase,'off_confirmed');f.clock('12T18:00:00');await f.host.runNow();assert.equal(f.calls.includes('RESUME:nad-1'),false);assert.equal(f.calls.includes('RESUME:nad-2'),true);}finally{f.host.stop();}});

test('unregistered groups and creatives receive no direct switch requests',async()=>{const f=await fixture();try{f.groupFlags.set('nad-unregistered',true);f.adFlags.set('nad-unregistered',true);f.clock('11T23:00:00');await f.host.runNow();assert.equal(f.groupFlags.get('nad-unregistered'),true);assert.equal(f.adFlags.get('nad-unregistered'),true);assert.equal(f.calls.some(x=>x.includes('unregistered')),false);assert.ok(f.host.status().records.every(r=>r.creativeOffOwned===true));}finally{f.host.stop();}});

test('an uncertain creative OFF holds every registered peer and never retries any provider switch',async()=>{const f=await fixture(2,{failSwitch:x=>x.target==='ad'});try{f.clock('11T23:00:00');await f.host.runNow();assert.deepEqual(f.calls,['STOP:nad-1','STOP:nad-2','CAMPAIGN_OFF','GROUP_OFF:nad-1','AD_OFF:nad-1']);assert.ok(f.host.status().records.every(r=>r.phase==='hold'&&r.reason==='write_result_unknown'));const before=[...f.calls];f.clock('12T18:00:00');await f.host.runNow();await f.host.runNow();assert.deepEqual(f.calls,before);}finally{f.host.stop();}});

test('confirmed creative ownership survives journal reload and restores only its exact registered target',async()=>{const f=await fixture(1);let recovered;try{f.clock('11T23:00:00');await f.host.runNow();assert.equal(f.host.status().records[0].creativeOffOwned,true);f.host.stop();f.calls.length=0;recovered=createAdvertisingScheduleHost({...f.options,journal:{...f.options.journal,load:async()=>[...f.saved.values()].map(r=>structuredClone(r))}});recovered.start();f.clock('12T18:00:00');await recovered.runNow();assert.deepEqual(f.calls,['AD_ON:nad-1','CAMPAIGN_ON','GROUP_ON:nad-1','RESUME:nad-1']);assert.equal(recovered.status().records[0].creativeOffOwned,false);assert.equal(recovered.status().records[0].phase,'running');}finally{recovered?.stop();f.host.stop();}});

test('a creative already OFF before the end is never claimed or automatically enabled next window',async()=>{const f=await fixture(1);try{f.adFlags.set('nad-1',false);f.clock('11T23:00:00');await f.host.runNow();assert.equal(f.host.status().records[0].phase,'off_confirmed');assert.equal(f.host.status().records[0].creativeOffOwned,undefined);assert.equal(f.calls.includes('AD_OFF:nad-1'),false);f.clock('12T18:00:00');await f.host.runNow();assert.equal(f.calls.includes('AD_ON:nad-1'),false);assert.equal(f.calls.includes('RESUME:nad-1'),false);assert.equal(f.host.status().records[0].phase,'hold');}finally{f.host.stop();}});

test('legacy records without creative ownership remain valid while forged ownership is rejected',async()=>{const {validAdvertisingScheduleRecord}=require('../advertising-schedule-host.cjs'),f=await fixture(1);try{const r=f.host.status().records[0];assert.equal(validAdvertisingScheduleRecord(r),true);assert.equal(validAdvertisingScheduleRecord({...r,creativeOffOwned:true}),true);assert.equal(validAdvertisingScheduleRecord({...r,creativeOffOwned:false}),true);for(const value of ['true',null,1,{}])assert.equal(validAdvertisingScheduleRecord({...r,creativeOffOwned:value}),false);}finally{f.host.stop();}});

test('recovered session ownership preserves the original end and turns campaign, registered groups and creatives OFF',async()=>{
 const f=await fixture(2);f.host.stop();const before=[...f.saved.values()].map(r=>({...structuredClone(r),sessionId:randomUUID(),phase:'hold',reason:'session_changed'}));
 const host=createAdvertisingScheduleHost({...f.options,autoRecover:true,journal:{...f.options.journal,load:async()=>before}});
 try{host.start();await host.runNow();assert.ok(host.status().records.every(r=>r.phase==='running'));assert.deepEqual(f.calls,[]);f.clock('11T23:00:00');await host.runNow();assert.ok(host.status().records.every(r=>r.phase==='off_confirmed'));assert.equal((await f.options.readCampaign()).campaignEnabled,false);assert.ok([...f.groupFlags.values()].every(x=>x===false));assert.ok([...f.adFlags.values()].every(x=>x===false));assert.equal(f.calls.filter(x=>x==='CAMPAIGN_OFF').length,1);}finally{host.stop();}
});

test('daily budget shutdown stops the campaign, registered groups and creatives once without reopening', async () => {
 const f = await fixture();
 try {
  const state = f.states.get('nad-1');
  Object.assign(state, {running:false, controlVersion:3, stopReason:'daily_budget_reached', inFlight:true});
  f.clock('11T18:31:00');
  await f.host.runNow();
  assert.deepEqual(f.calls, []);
  state.inFlight = false;
  f.clock('11T18:31:05');
  await f.host.runNow();
  assert.deepEqual(f.calls, ['STOP:nad-2','CAMPAIGN_OFF','GROUP_OFF:nad-1','AD_OFF:nad-1','GROUP_OFF:nad-2','AD_OFF:nad-2']);
  assert.ok(f.host.status().records.every(r => r.phase === 'disarmed' && r.reason === 'daily_budget_reached'));
  assert.equal((await f.options.readCampaign()).campaignEnabled, false);
  assert.ok([...f.groupFlags.values(), ...f.adFlags.values()].every(enabled => enabled === false));
  f.clock('12T18:00:00');
  await f.host.runNow();
  assert.equal(f.calls.length, 6);
 } finally { f.host.stop(); }
});

test('the budget shutdown requires the exact stopped rule and control version', async () => {
 for (const stopped of [{stopReason:'admin_stopped',controlVersion:3},{stopReason:'daily_budget_reached',controlVersion:4}]) {
  const f = await fixture(1);
  try {
   Object.assign(f.states.get('nad-1'), {running:false,...stopped});
   f.clock('11T18:31:00');
   await f.host.runNow();
   assert.deepEqual(f.calls, []);
  } finally { f.host.stop(); }
 }
});


test('reviewed future registration stages only children; campaign waits for the boundary',async()=>{
 const f=await fixture(1,{initialAt:'11T16:00:00',reserving:true});
 try{
  assert.deepEqual(f.calls,['AD_ON:nad-1','GROUP_ON:nad-1']);
  assert.equal(f.host.status().records[0].phase,'off_confirmed');
  f.clock('11T17:59:59');await f.host.runNow();
  assert.equal(f.calls.length,2);
  f.clock('11T18:00:00');await f.host.runNow();
  assert.deepEqual(f.calls,['AD_ON:nad-1','GROUP_ON:nad-1','CAMPAIGN_ON','RESUME:nad-1']);
  f.clock('11T23:00:00');await f.host.runNow();
  assert.deepEqual(f.calls.slice(-4),['STOP:nad-1','CAMPAIGN_OFF','GROUP_OFF:nad-1','AD_OFF:nad-1']);
 }finally{f.host.stop();}
});
test('ambiguous creative preparation never starts the parent or retries automatically',async()=>{
 const f=await fixture(1,{initialAt:'11T16:00:00',reserving:true,failReservation:true,failSwitch:()=>true,autoRecover:true});
 try{
  f.clock('11T18:00:00');await f.host.runNow();
  assert.deepEqual(f.calls,['AD_ON:nad-1']);
  assert.equal(f.host.status().records[0].reason,'write_result_unknown');
 }finally{f.host.stop();}
});

test('a foreign group switched on while waiting blocks scheduled campaign exposure',async()=>{
 const f=await fixture(1,{initialAt:'11T16:00:00',reserving:true,enabledGroups:[{groupId:'grp-other'}]});
 try{
  f.clock('11T18:00:00');await f.host.runNow();
  assert.deepEqual(f.calls,['AD_ON:nad-1','GROUP_ON:nad-1']);
  assert.equal(f.host.status().records[0].reason,'campaign_busy');
 }finally{f.host.stop();}
});
test('active parent at confirmation cannot stage the creative or the group',async()=>{
 const f=await fixture(1,{initialAt:'11T16:00:00',reserving:true,failReservation:true,
  readCampaign:async x=>({status:'ready',actorId,sessionId,...x,campaignEnabled:true,writeEnabled:true,automationRunning:false,inFlight:false})});
 try{
  assert.deepEqual(f.calls,[]);
  assert.equal(f.host.status().records[0].phase,'hold');
 }finally{f.host.stop();}
});
