import test from 'node:test';
import assert from 'node:assert/strict';
import {concerns, prompts, emptyAmounts, itemIsSafe, storeLink, readAmount, surveyTotals} from '../src/lib/quick-survey';

test('each stage offers four distinct concerns and actionable follow-ups', () => {
  for (const group of Object.values(concerns)) {
    assert.equal(new Set(group.map(row=>row[3])).size, 4);
    for (const [,title,,key] of group) {
      assert.ok(title);
      if (key==='ads' || key==='profit') continue;
      assert.ok(prompts[key][1].length>=3);
      for (const [label,point,action] of prompts[key][1]) assert.ok(label && point && action);
    }
  }
});

test('unknown amounts never silently become zero or yield assumed orders', () => {
  const blank = surveyTotals(emptyAmounts, true);
  assert.equal(blank.margin, null);
  assert.equal(blank.net, null);
  const sample = {...emptyAmounts, price:'12,500', cost:'8200', budget:'100,000'};
  assert.equal(surveyTotals(sample, true).net, null);
  assert.equal(surveyTotals({...sample, orders:'0'}, true).net, -100000);
  assert.equal(surveyTotals({...sample, cost:'0'}, true).margin, 12500);
  assert.equal(surveyTotals({...sample, orders:'4'}, false).target, null);
});

test('ad recovery rounds up, and correctly covers profit, loss and break even', () => {
  const data = {price:'12,500',cost:'8,200',budget:'100,000',orders:'23'};
  const loss = surveyTotals(data,true);
  assert.equal(loss.target,24);
  assert.equal(loss.net,-1100);
  assert.equal(surveyTotals({...data,orders:'24'},true).net,3200);
  assert.equal(surveyTotals({...data,budget:'98,900'},true).net,0);
  for (const cost of ['12500','13000']) assert.equal(surveyTotals({...data,cost},true).target,null);
});

test('reject malformed numbers, impossible prices, unsafe names and credentials', () => {
  for (const input of ['0','-50','1,00','2.5','3e4','1000000000']) assert.equal(readAmount('price', input),'invalid');
  assert.equal(readAmount('orders','1000000'),'invalid');
  assert.equal(storeLink('smartstore.naver.com/shop?utm_source=ad#ref'),'https://smartstore.naver.com/shop');
  assert.equal(storeLink(''), '');
  for (const input of ['server', 'https://a:b@shop.example.net','file:///a.com','127.0.0.1','javascript:alert(1)']) assert.equal(storeLink(input), null);
  for (const item of ['a@example.com','010-1234-5678','https://example.org']) assert.equal(itemIsSafe(item), false);
  assert.ok(itemIsSafe('유리컵 350ml'));
});
