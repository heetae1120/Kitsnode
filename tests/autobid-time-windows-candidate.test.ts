import test from 'node:test';
import assert from 'node:assert/strict';
import {formatWindowTime,parseWindowTime,validTimeWindows,fullWeekWindows,weeklyCoverage} from '../src/lib/autobid-time-windows-candidate.mjs';

test('time windows keep independent targets and caps and reject overlaps',()=>{
 const morning={day:0,startMinute:540,endMinute:720,pcRank:1,mobileRank:2,maxBid:700};
 const afternoon={day:0,startMinute:720,endMinute:1080,pcRank:3,mobileRank:4,maxBid:1000};
 assert.equal(validTimeWindows([morning,afternoon],50,1000),true);
 assert.equal(validTimeWindows([morning,{...afternoon,startMinute:719}],50,1000),false);
 assert.equal(validTimeWindows([morning,{...afternoon,maxBid:1010}],50,1000),false);
 assert.equal(validTimeWindows([{...morning,maxBid:705}],50,1000),false);
 assert.equal(validTimeWindows([{...morning,pcRank:4}],50,1000),false);
});
test('full week is explicit; a missing minute never becomes covered',()=>{
 const full=fullWeekWindows({pcRank:1,mobileRank:2,maxBid:800});assert.ok(full);
 assert.deepEqual(weeklyCoverage(full,50,1000),{coveredMinutes:10080,uncoveredMinutes:0,fullWeek:true});
 const gap=full.map((w,i)=>i===3?{...w,endMinute:1439}:w);
 assert.deepEqual(weeklyCoverage(gap,50,1000),{coveredMinutes:10079,uncoveredMinutes:1,fullWeek:false});
 assert.equal(weeklyCoverage([...full,full[0]],50,1000),null);
 assert.equal(fullWeekWindows({pcRank:1,mobileRank:2,maxBid:805}),null);
});
test('time parsing permits 24:00 only as the end of a day',()=>{
 assert.equal(parseWindowTime('09:30'),570);
 assert.equal(parseWindowTime('24:00'),null);
 assert.equal(parseWindowTime('24:00',true),1440);
 assert.equal(parseWindowTime('9:30'),null);
 assert.equal(formatWindowTime(1440),'24:00');
});
