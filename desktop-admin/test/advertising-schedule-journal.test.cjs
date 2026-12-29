'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createAdvertisingScheduleJournal}=require('../advertising-schedule-journal.cjs');
const {createAdvertisingScheduleHost,validAdvertisingScheduleRecord,advertisingScheduleProfileFingerprint}=require('../advertising-schedule-host.cjs');
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'kits-session-rebind-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const at=Date.parse('2026-12-17T15:00:00+09:00'),scope={connectionId:randomUUID(),campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};
 const windows=[{day:3,startMinute:660,endMinute:960,pcRank:1,mobileRank:1,maxBid:1000}],profile={id:randomUUID(),revision:2,selected:true,representativeKeyword:'합성',device:'pc',searchSurface:'shopping',settings:{minBid:50,maxBid:1000,maxChange:50,dailyBudget:10000,windows},schedule:{mode:'dated',startDate:'2026-12-17',endDate:'2026-12-17',endAction:'stop_ad'}};
 const record={schemaVersion:1,armId:randomUUID(),actorId:randomUUID(),sessionId:randomUUID(),scope,profileId:profile.id,profileRevision:2,profileFingerprint:advertisingScheduleProfileFingerprint(profile),ruleId:randomUUID(),ruleVersion:1,controlVersion:2,settingsFingerprint:'a'.repeat(64),windows:windows.map(({day,startMinute,endMinute})=>({day,startMinute,endMinute})),schedule:profile.schedule,phase:'hold',reason:'session_changed',armedAtMs:at-1000,updatedAtMs:at,lastBoundaryAtMs:null,pendingOperationId:null};
 const journal=createAdvertisingScheduleJournal({root,validate:validAdvertisingScheduleRecord});await journal.save(record);return {journal,record,profile,at,root};
}
test('session replacement requires exact explicit previous-session CAS and unchanged saved intent',async t=>{
 const f=await fixture(t),next={...f.record,sessionId:randomUUID(),phase:'running',reason:null,updatedAtMs:f.at+1};
 await assert.rejects(f.journal.save(next),/schedule_record_conflict/);
 await assert.rejects(f.journal.save(next,{expectedPreviousSessionId:randomUUID()}),/schedule_record_conflict/);
 for(const patch of [{controlVersion:3},{profileRevision:3},{windows:[{day:3,startMinute:660,endMinute:1000}]},{phase:'off_sending',pendingOperationId:randomUUID()}])await assert.rejects(f.journal.save({...next,...patch},{expectedPreviousSessionId:f.record.sessionId}),/schedule_record_conflict/);
 assert.equal((await f.journal.save(next,{expectedPreviousSessionId:f.record.sessionId})).ok,true);assert.equal((await f.journal.load(f.record.actorId))[0].sessionId,next.sessionId);
});
test('real durable journal and host recover the same registration without remote mutations',async t=>{
 const f=await fixture(t),session={actorId:f.record.actorId,sessionId:randomUUID(),token:'SYNTHETIC',expiresAtMs:f.at+3600000};let writes=0;
 const state={ruleId:f.record.ruleId,ruleVersion:1,controlVersion:2,running:true,stopReason:null,startAllowed:false,blockReason:'already_running',settingsFingerprint:f.record.settingsFingerprint,date:'2026-12-17',spendWon:0,observedAtMs:f.at,dailyBudgetWon:10000,inFlight:false,settings:{minBid:50,maxBid:1000,maxChange:50,singleWriterAgreement:true,windows:f.profile.settings.windows}};
 const mutation=async()=>{writes++;throw Error('unexpected_mutation')};
 const host=createAdvertisingScheduleHost({enabled:true,autoRecover:true,getSession:async()=>session,subscribeSession:()=>()=>{},now:()=>f.at+1,timers:{setTimer:()=>1,clearTimer(){}},journal:f.journal,readProfile:async()=>({status:'ready',actorId:session.actorId,sessionId:session.sessionId,...f.record.scope,item:f.profile}),readControl:async()=>state,readGroup:async()=>({status:'ready',actorId:session.actorId,sessionId:session.sessionId,...f.record.scope,groupEnabled:true,adEnabled:true,campaignEnabled:true,writeEnabled:true,automationRunning:true,inFlight:false}),readCampaign:async()=>null,stopBid:mutation,updateGroup:mutation,updateCampaign:mutation,resumeProfile:mutation});
 try{host.start();await host.runNow();const saved=(await f.journal.load(f.record.actorId))[0];assert.equal(saved.phase,'running');assert.equal(saved.sessionId,session.sessionId);assert.equal(saved.armId,f.record.armId);assert.equal(writes,0);}finally{host.stop();}
});

test('real journal permits only fresh immutable recovered OFF after the original dated deadline',async t=>{
 const f=await fixture(t),now=f.at+3600001,old={...f.record,phase:'disarmed',reason:'control_changed'};await f.journal.save(old);
 const journal=createAdvertisingScheduleJournal({root:f.root,validate:validAdvertisingScheduleRecord,now:()=>now}),next={...old,sessionId:randomUUID(),phase:'off_confirmed',reason:null,updatedAtMs:now};
 await assert.rejects(journal.save(next,{expectedPreviousSessionId:old.sessionId}),/schedule_record_conflict/);
 for(const patch of [{controlVersion:3},{phase:'running'},{updatedAtMs:now+1},{updatedAtMs:now-30001},{creativeOffOwned:true},{lastBoundaryAtMs:now},{scope:{...old.scope,groupId:'grp-foreign'}}])await assert.rejects(journal.save({...next,...patch},{expectedPreviousSessionId:old.sessionId,recoveredEnd:true}),/schedule_record_conflict/);
 await assert.rejects(journal.save(next,{expectedPreviousSessionId:randomUUID(),recoveredEnd:true}),/schedule_record_conflict/);
 const early=createAdvertisingScheduleJournal({root:f.root,validate:validAdvertisingScheduleRecord,now:()=>f.at+1});await assert.rejects(early.save({...next,updatedAtMs:f.at+1},{expectedPreviousSessionId:old.sessionId,recoveredEnd:true}),/schedule_record_conflict/);
 assert.equal((await journal.save(next,{expectedPreviousSessionId:old.sessionId,recoveredEnd:true})).ok,true);assert.equal((await journal.load(old.actorId))[0].phase,'off_confirmed');
});

test('real journal and host confirm original quarantined incident OFF with exact session CAS and zero remote writes',async t=>{
 const f=await fixture(t),old={...f.record,phase:'disarmed',reason:'control_changed'};await f.journal.save(old);const now=f.at+3600001,session={actorId:old.actorId,sessionId:randomUUID(),token:'SYNTHETIC',expiresAtMs:now+3600000};let writes=0,observed;
 const journal=createAdvertisingScheduleJournal({root:f.root,validate:validAdvertisingScheduleRecord,now:()=>now});
 const state={ruleId:old.ruleId,ruleVersion:old.ruleVersion,controlVersion:old.controlVersion+1,running:false,stopReason:'other',startAllowed:false,blockReason:'unresolved_attempt',settingsFingerprint:old.settingsFingerprint,date:'2026-12-17',spendWon:0,observedAtMs:now,dailyBudgetWon:10000,inFlight:true,settings:{minBid:50,maxBid:1000,maxChange:50,singleWriterAgreement:true,windows:f.profile.settings.windows}};
 const mutation=async()=>{writes++;throw Error('unexpected_mutation')};
 const host=createAdvertisingScheduleHost({enabled:true,autoRecover:true,getSession:async()=>session,subscribeSession:()=>()=>{},now:()=>now,timers:{setTimer:()=>1,clearTimer(){}},journal:{...journal,observe:async rows=>observed=rows},readProfile:async()=>({status:'ready',actorId:session.actorId,sessionId:session.sessionId,...old.scope,item:f.profile}),readControl:async()=>state,readGroup:async()=>({status:'ready',actorId:session.actorId,sessionId:session.sessionId,...old.scope,groupEnabled:false,adEnabled:false,campaignEnabled:false,writeEnabled:true,automationRunning:false,inFlight:true}),readCampaign:async()=>({status:'ready',actorId:session.actorId,sessionId:session.sessionId,connectionId:old.scope.connectionId,campaignId:old.scope.campaignId,campaignEnabled:false,automationRunning:false,inFlight:true}),stopBid:mutation,updateGroup:mutation,updateCampaign:mutation,resumeProfile:mutation});
 try{host.start();const result=await host.confirmRecoveredEnd({armId:old.armId});assert.equal(result.ok,true,JSON.stringify(result));const saved=(await journal.load(old.actorId))[0];assert.equal(saved.phase,'off_confirmed');assert.equal(saved.armId,old.armId);assert.equal(saved.controlVersion,old.controlVersion);assert.equal(saved.sessionId,session.sessionId);assert.equal(state.inFlight,true);assert.equal(writes,0);assert.equal(observed[0].armId,old.armId);}finally{host.stop();}
});
