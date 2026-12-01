import test from 'node:test';
import assert from 'node:assert/strict';
import {parseAdvertiserRequest, type AdvertiserRequestInput} from '../src/lib/advertiser-request';
const input: AdvertiserRequestInput = {days:[4,0], start:'09:00', end:'18:00', minBid:'100', maxBid:'500', dailyBudget:'10000', notes:' 요청 '};
test('preserves distinct requested CPC bounds, daily budget and weekday', () => {
 assert.deepEqual(parseAdvertiserRequest(input),{days:[0,4],startMinute:540,endMinute:1080,minBid:100,maxBid:500,dailyBudget:10000,notes:'요청'});
 assert.deepEqual(parseAdvertiserRequest({...input, minBid:'', maxBid:'', dailyBudget:'0', end:'24:00'})?.dailyBudget,0);
 assert.equal(parseAdvertiserRequest({...input,minBid:''})?.minBid,null);
});
test('rejects invalid days, times, inverted bounds and malformed amounts', () => {
 for(const data of [{days:[]},{days:[0,0]},{start:'24:00'},{start:'19:00'},{minBid:'600'},{maxBid:'1e3'},{dailyBudget:'-1'},{dailyBudget:'1000000001'},{notes:'a\u0000b'}]) assert.equal(parseAdvertiserRequest({...input,...data}),null);
});

test('loaded data must be validated before it becomes an editable draft', async () => {
 const {loadedAdvertiserRequest} = await import('../src/lib/advertiser-request');
 const saved={days:[0],startMinute:540,endMinute:1440,minBid:null,maxBid:500,dailyBudget:0,notes:'저장됨'};
 assert.deepEqual(loadedAdvertiserRequest(saved),{days:[0],start:'09:00',end:'24:00',minBid:'',maxBid:'500',dailyBudget:'0',notes:'저장됨'});
 for(const row of [{...saved,days:[]},{...saved,minBid:501},{...saved,dailyBudget:'0'},{...saved,endMinute:1441},{...saved,unknown:'x'}])assert.equal(loadedAdvertiserRequest(row),null);
});
