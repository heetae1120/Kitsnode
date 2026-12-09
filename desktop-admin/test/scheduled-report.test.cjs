'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {scheduledReportSlots,summarizeScheduledSlots}=require('../scheduled-report.cjs');
const {validAdvertisingScheduleRecord}=require('../advertising-schedule-host.cjs');
const {actorId,sessionId,connectionId,other,report}=require('./performance-report-fixture.cjs');
const {scheduleRecord}=require('./scheduled-report-fixture.cjs');
const at=time=>Date.parse('2026-12-01T'+time+'+09:00');
const select=(records,r=report({mode:'observed'}),scope={})=>scheduledReportSlots({records,actorId,connectionId,productId:'nad-product',report:r,...scope});
test('KST Tuesday 12:45–18:00 includes six overlapping hours once and recalculates weighted ROAS',()=>{
 const r=scheduleRecord();assert.equal(validAdvertisingScheduleRecord(r),true);const slots=select([r,{...r,armId:sessionId}]);assert.deepEqual(slots.map(s=>s.hour),[12,13,14,15,16,17]);assert.deepEqual(summarizeScheduledSlots(slots),{expectedHours:6,observedHours:6,cost:600,purchaseRevenue:1200,roas:200});
});
test('current draft cannot backfill dates before registration or outside dated schedule and scope',()=>{
 assert.deepEqual(select([scheduleRecord({armedAtMs:at('19:00:00'),updatedAtMs:at('19:00:00')})]),[]);assert.deepEqual(select([scheduleRecord({actorId:other})]),[]);assert.deepEqual(select([scheduleRecord()],undefined,{connectionId:other}),[]);assert.deepEqual(select([scheduleRecord({schedule:{mode:'dated',startDate:'2026-12-02',endDate:'2026-12-03',endAction:'stop_ad'}})]),[]);
});
test('stopped/held registration and later group registration bound the original timetable',()=>{
 assert.deepEqual(select([scheduleRecord({phase:'disarmed',updatedAtMs:at('14:00:00')})]).map(s=>s.hour),[12,13]);assert.deepEqual(select([scheduleRecord({phase:'hold',updatedAtMs:at('14:00:00')})]).map(s=>s.hour),[12,13]);
 const next=scheduleRecord({armId:sessionId,scope:{connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-other'},armedAtMs:at('15:00:00')});assert.deepEqual(select([scheduleRecord(),next]).map(s=>s.hour),[12,13,14]);
});
test('unknown hours keep totals unknown; observed zeros and midnight endpoint are preserved',()=>{
 const rows=select([scheduleRecord()],report());assert.equal(rows.length,6);assert.equal(summarizeScheduledSlots(rows).cost,null);assert.equal(summarizeScheduledSlots([]).cost,null);
 const midnight=scheduleRecord({windows:[{day:1,startMinute:1380,endMinute:1440}]});assert.deepEqual(select([midnight]).map(s=>s.hour),[23]);
 assert.deepEqual(summarizeScheduledSlots([{observed:true,cost:0,purchaseRevenue:0}]),{expectedHours:1,observedHours:1,cost:0,purchaseRevenue:0,roas:null});
});
module.exports={scheduleRecord};
