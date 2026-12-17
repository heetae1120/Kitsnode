'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const {createAdvertisingScheduleHost,validAdvertisingScheduleRecord}=require('../advertising-schedule-host.cjs');
const actorId='11111111-1111-4111-8111-111111111111',oldSession='22222222-2222-4222-8222-222222222222';
const initial=Date.parse('2026-12-17T00:00:00+09:00');
function records(){
 return [['hold','session_changed',false],['hold','write_result_unknown',true],['disarmed','manual_disarmed',false]].map(([phase,reason,pending],i)=>({
  schemaVersion:1,armId:randomUUID(),actorId,sessionId:oldSession,
  scope:{connectionId:'33333333-3333-4333-8333-333333333333',campaignId:'cmp-synthetic',groupId:'grp-'+i,productId:'nad-'+i},
  profileId:randomUUID(),profileRevision:2,profileFingerprint:'a'.repeat(64),ruleId:randomUUID(),ruleVersion:3,controlVersion:15,settingsFingerprint:'b'.repeat(64),
  windows:[{day:3,startMinute:0,endMinute:1440}],schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'stop_ad'},
  phase,reason,armedAtMs:initial-86400000,updatedAtMs:initial,lastBoundaryAtMs:null,pendingOperationId:pending?randomUUID():null
 }));
}
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fixture(rows,session){
 let time=initial,loads=0,saves=0,observations=0,operations=0,timer=0;
 const unexpected=async()=>{operations++;throw Error('unexpected provider or control operation');};
 const host=createAdvertisingScheduleHost({enabled:true,campaignOnly:true,getSession:async()=>session?.(time)??null,subscribeSession:()=>()=>{},now:()=>time,
  readProfile:unexpected,readControl:unexpected,readGroup:unexpected,readCampaign:unexpected,stopBid:unexpected,updateGroup:unexpected,updateCampaign:unexpected,resumeProfile:unexpected,
  journal:{load:async()=>{loads++;return structuredClone(rows);},save:async()=>{saves++;throw Error('must preserve terminal journal');},observe:async observed=>{observations++;assert.ok(observed.every(r=>['hold','disarmed'].includes(r.phase)));}},
  timers:{setTimer:()=>++timer,clearTimer:()=>{}}
 });
 return {host,advance:()=>time+=86400000,counts:()=>({loads,saves,observations,operations})};
}
test('unauthenticated restart never loads or rewrites stored reservations and sends no advertising operation',async t=>{
 const rows=records(),before=digest(rows);rows.forEach(r=>assert.equal(validAdvertisingScheduleRecord(r),true));const f=fixture(rows);t.after(()=>f.host.stop());
 assert.equal(f.host.start(),true);await f.host.runNow();f.advance();await f.host.runNow();
 assert.equal(f.host.status().state,'waiting_auth');assert.deepEqual(f.host.status().records,[]);
 assert.deepEqual(f.counts(),{loads:0,saves:0,observations:2,operations:0});assert.equal(digest(rows),before);
});
test('new-session restart preserves held unknown operations and disarmed history without replay across boundaries',async()=>{
 const rows=records(),before=digest(rows);rows.forEach(r=>assert.equal(validAdvertisingScheduleRecord(r),true));
 for(let restart=0;restart<2;restart++){
  const sessionId=randomUUID(),f=fixture(rows,time=>({actorId,sessionId,token:'SYNTHETIC_ONLY',expiresAtMs:time+3600000}));
  try{assert.equal(f.host.start(),true);await f.host.runNow();f.advance();await f.host.runNow();
   assert.deepEqual(f.host.status().records,rows);assert.equal(f.host.status().records[1].pendingOperationId,rows[1].pendingOperationId);
   assert.deepEqual(f.counts(),{loads:1,saves:0,observations:2,operations:0});assert.equal(digest(rows),before);
  }finally{f.host.stop();}
 }
});
