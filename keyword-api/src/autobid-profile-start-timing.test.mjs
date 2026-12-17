import test from 'node:test';
import assert from 'node:assert/strict';
import {isFutureAdvertisingReservation} from './autobid-profile-start-timing.mjs';
const profile={schedule:{mode:'dated',startDate:'2026-12-18',endDate:'2026-12-18',endAction:'stop_ad'},settings:{windows:[{day:4,startMinute:600,endMinute:660}]}};
test('KST dates, exact boundaries, expired and bid-only schedules cannot bypass the actual start gate',()=>{
 for(const [at,expected] of [['2026-12-17T23:59:59+09:00',true],['2026-12-18T09:59:59+09:00',true],['2026-12-18T10:00:00+09:00',false],['2026-12-18T10:59:59+09:00',false],['2026-12-18T11:00:00+09:00',false]])assert.equal(isFutureAdvertisingReservation(profile,Date.parse(at)),expected,at);
 assert.equal(isFutureAdvertisingReservation({...profile,schedule:{...profile.schedule,endAction:'bid_only'}},Date.parse('2026-12-18T09:00:00+09:00')),false);
 assert.equal(isFutureAdvertisingReservation({...profile,schedule:{mode:'weekly',endAction:'stop_ad'}},Date.parse('2026-12-18T11:00:00+09:00')),true);
 assert.equal(isFutureAdvertisingReservation(profile,Date.parse('2026-11-01T09:00:00+09:00')),true);
});
