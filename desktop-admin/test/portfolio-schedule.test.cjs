'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {portfolioSchedules,nextProfileStart}=require('../portfolio-schedule.cjs');
const {advertisingScheduleProfileFingerprint}=require('../advertising-schedule-host.cjs');
function fixture(){const now=Date.parse('2026-12-05T13:00:00+09:00'),session={actorId:randomUUID(),sessionId:randomUUID()},connectionId=randomUUID(),profileId=randomUUID(),ruleId=randomUUID();const scope={connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};const p={id:profileId,revision:6,name:'매일 저녁',selected:true,...scope,settings:{minBid:50,maxBid:5000,maxChange:100,dailyBudget:10000,windows:Array.from({length:7},(_,day)=>({day,startMinute:1080,endMinute:1380,pcRank:1,mobileRank:1,maxBid:5000}))},schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'stop_ad'},device:'pc',searchSurface:'shopping',representativeKeyword:'대표검색어',updatedAt:new Date(now-60000).toISOString()};const r={schemaVersion:1,armId:randomUUID(),...session,scope,profileId,profileRevision:6,profileFingerprint:advertisingScheduleProfileFingerprint(p),ruleId,ruleVersion:11,controlVersion:35,settingsFingerprint:'a'.repeat(64),windows:p.settings.windows.map(({day,startMinute,endMinute})=>({day,startMinute,endMinute})),schedule:p.schedule,phase:'off_confirmed',reason:null,armedAtMs:now-30000,updatedAtMs:now-1000,lastBoundaryAtMs:now-20000,pendingOperationId:null};const input={profiles:{status:'ready',...session,connectionId,items:[p]},snapshot:{enabled:true,state:'ready',records:[r]},session,connectionId,items:[{...scope,state:{ruleId,ruleVersion:11,controlVersion:35,running:false}}],now};return {input,p,r,now};}
test('an armed paused evening schedule is shown as reservation ON with the KST next start',()=>{const f=fixture(),x=portfolioSchedules(f.input).get('nad-one');assert.equal(x.phase,'off_confirmed');assert.equal(x.profileRevision,6);assert.equal(x.nextStartAtMs,Date.parse('2026-12-05T18:00:00+09:00'));assert.equal(Object.hasOwn(x,'token'),false);});
test('unregistered, stale session, and manual control drift remain distinct',()=>{const f=fixture();f.input.snapshot.records=[];assert.equal(portfolioSchedules(f.input).get('nad-one').phase,'unregistered');f.input.snapshot.records=[f.r];f.r.sessionId=randomUUID();assert.equal(portfolioSchedules(f.input).get('nad-one').reason,'session_changed');f.r.sessionId=f.input.session.sessionId;f.input.items[0].state.controlVersion++;assert.equal(portfolioSchedules(f.input).get('nad-one').reason,'control_changed');});
test('foreign identities and an unloaded host cannot manufacture a stopped or armed status',()=>{const f=fixture();f.input.profiles.actorId=randomUUID();assert.equal(portfolioSchedules(f.input),null);f.input.profiles.actorId=f.input.session.actorId;f.input.snapshot.state='waiting_auth';assert.equal(portfolioSchedules(f.input),null);});
test('profile changes do not claim reservation OFF and unsupported profiles expose no quick-start',()=>{const f=fixture();f.p.revision++;const x=portfolioSchedules(f.input).get('nad-one');assert.equal(x.phase,'hold');assert.equal(x.reason,'profile_changed');assert.equal(x.profileRevision,7);f.p.device='mobile';assert.equal(portfolioSchedules(f.input).has('nad-one'),false);f.p.device='pc';f.p.schedule={...f.p.schedule,endAction:'bid_only'};assert.equal(portfolioSchedules(f.input).has('nad-one'),false);});

test('changed profile identity, revision or fingerprint retains active and held exact-scope uncertainty without mutating records',()=>{
 for(const phase of ['running','off_confirmed','hold'])for(const change of ['id','revision','fingerprint']){
  const f=fixture();f.r.phase=phase;f.r.reason=phase==='hold'?'write_result_unknown':null;const before=structuredClone(f.r);
  if(change==='id')f.p.id=randomUUID();else if(change==='revision')f.p.revision++;else f.p.representativeKeyword='다른 대표검색어';
  const x=portfolioSchedules(f.input).get('nad-one');assert.equal(x.phase,'hold',phase+':'+change);assert.equal(x.reason,'profile_changed');assert.equal(x.profileId,f.p.id);assert.deepEqual(f.r,before);
 }
});

test('only disarmed history or no history allows unregistered after profile changes',()=>{
 const f=fixture();f.r.phase='disarmed';f.r.reason='manual_disarmed';assert.equal(portfolioSchedules(f.input).get('nad-one').phase,'disarmed');f.p.revision++;
 assert.equal(portfolioSchedules(f.input).get('nad-one').phase,'unregistered');f.input.snapshot.records=[];assert.equal(portfolioSchedules(f.input).get('nad-one').phase,'unregistered');
});

test('foreign actor, company, campaign, group and product history cannot mark the current profile as held',()=>{
 for(const field of ['actorId','connectionId','campaignId','groupId','productId']){const f=fixture();f.p.revision++;if(field==='actorId')f.r.actorId=randomUUID();else f.r.scope[field]=field==='connectionId'?randomUUID():({campaignId:'cmp-foreign',groupId:'grp-foreign',productId:'nad-foreign'})[field];const x=portfolioSchedules(f.input).get('nad-one');assert.equal(x.phase,'unregistered',field);assert.equal(x.reason,null);}
});

test('session and control generation fences remain stronger than profile-change display fallback',()=>{
 const f=fixture();f.p.revision++;f.r.sessionId=randomUUID();assert.equal(portfolioSchedules(f.input).get('nad-one').reason,'session_changed');f.r.sessionId=f.input.session.sessionId;f.input.items[0].state.controlVersion++;const x=portfolioSchedules(f.input).get('nad-one');assert.equal(x.phase,'hold');assert.equal(x.reason,'control_changed');
});
test('dated future and expired schedules report honest next starts across weeks',()=>{const f=fixture();f.p.schedule={mode:'dated',startDate:'2026-12-20',endDate:'2026-12-20',endAction:'stop_ad'};assert.equal(nextProfileStart(f.p,f.now),Date.parse('2026-12-20T18:00:00+09:00'));f.p.schedule.endDate='2026-12-04';f.p.schedule.startDate='2026-12-04';assert.equal(nextProfileStart(f.p,f.now),null);});

test('latest cancelled registration supersedes older matching history across sessions',()=>{
 const f=fixture(),latest={...structuredClone(f.r),armId:randomUUID(),profileRevision:7,armedAtMs:f.now-100,updatedAtMs:f.now-50,phase:'disarmed',reason:'manual_disarmed',sessionId:randomUUID()};f.input.snapshot.records.push(latest);
 const x=portfolioSchedules(f.input).get('nad-one');assert.equal(x.phase,'unregistered');assert.equal(x.reason,null);assert.equal(x.nextStartAtMs,null);
});
test('confirmed explicit stop wins over stale hold, but never hides an unresolved write',()=>{
 const f=fixture();f.r.phase='hold';f.r.reason='session_changed';Object.assign(f.input.items[0].state,{running:false,inFlight:false,stopReason:'admin_stopped',blockReason:'none',controlVersion:f.r.controlVersion+1});
 assert.equal(portfolioSchedules(f.input).get('nad-one').phase,'disarmed');f.r.reason='write_result_unknown';assert.equal(portfolioSchedules(f.input).get('nad-one').phase,'hold');
});
test('the scheduler own boundary STOP is still an armed reservation',()=>{
 const f=fixture();Object.assign(f.input.items[0].state,{running:false,inFlight:false,stopReason:'admin_stopped',blockReason:'none'});
 assert.equal(portfolioSchedules(f.input).get('nad-one').phase,'off_confirmed');
});
test('expired inactive schedule is complete; unresolved requests remain actionable',()=>{
 const f=fixture();f.p.schedule={mode:'dated',startDate:'2026-12-04',endDate:'2026-12-04',endAction:'stop_ad'};assert.equal(portfolioSchedules(f.input).get('nad-one').phase,'completed');
 f.input.items[0].state.inFlight=true;assert.notEqual(portfolioSchedules(f.input).get('nad-one').phase,'completed');
});
