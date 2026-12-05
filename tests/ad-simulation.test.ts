import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateAds} from '../src/lib/ad-simulation';
const plan={price:39900,quantity:700,months:2,contribution:18256,profit:12779200};
test('700-unit plan funds 350 paid sales and keeps fixed costs in original profit',()=>{
 const r=simulateAds(plan,300,3,50,1)!;
 assert.equal(r.spend,3500000);
 assert.equal(r.totalProfit,9279200);
 assert.equal(r.daily,r.spend/60);
 assert.equal(r.roas,399);
 assert.equal(simulateAds(plan,300,3,100,2)?.spend,r.spend);
});
test('no ads, invalid conversion, paid losses, and unprofitable product',()=>{
 const organic=simulateAds(plan,0,0,0,1)!;
 assert.equal(organic.totalProfit,plan.profit);
 assert.equal(organic.roas,null);
 assert.equal(simulateAds(plan,300,0,100,1),null);
 assert.equal(simulateAds(plan,0,2,100,1),null);
 assert.ok(simulateAds(plan,300,1,100,1)!.totalProfit<0);
 assert.equal(simulateAds({...plan,contribution:-1},300,2,50,1)?.breakRoas,null);
});
