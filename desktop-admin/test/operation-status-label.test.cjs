'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
test('schedule labels keep bid STOP, armed waiting and missing evidence separate',async()=>{
 const {operationScheduleLabel,validScheduleDisplay}=await import('../renderer/automation-running-label.ts'),now=Date.parse('2026-12-05T17:00:00+09:00');
 const schedule={profileId:'11111111-1111-4111-8111-111111111111',profileRevision:6,profileName:'18~23',phase:'off_confirmed',reason:null,updatedAtMs:now,nextStartAtMs:now+3600000},state={running:false,inFlight:false};
 assert.match(operationScheduleLabel(schedule,state,now),/예약 켜짐.*18:00.*시작 예정/);
 assert.match(operationScheduleLabel(undefined,state,now),/중지 · 예약 상태 미확인/);
 assert.equal(operationScheduleLabel({...schedule,phase:'unregistered'},state,now),'예약 꺼짐');
 assert.equal(operationScheduleLabel({...schedule,phase:'hold',reason:'session_changed'},state,now),'예약 확인 필요');
 assert.equal(operationScheduleLabel(schedule,state,now+3600000),'예약 켜짐 · 시작 처리 확인 필요');
 assert.equal(validScheduleDisplay({...schedule,updatedAtMs:now+1},now),false);
 assert.equal(validScheduleDisplay({...schedule,profileRevision:0},now),false);for(const phase of ['initializing','bootstrap_stopped']){assert.equal(validScheduleDisplay({...schedule,phase},now),true);assert.equal(operationScheduleLabel({...schedule,phase},state,now),'예약 켜짐 · 전환 처리 중');}
});
