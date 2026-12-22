import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';
import { PartnerFaq } from '../src/components/agency/partner-faq';
import { breakEven, order, orderExample, won } from '../src/components/agency/order-example';

const html = renderToStaticMarkup(createElement(PartnerFaq));

test('the home FAQ renders all answers with one initial topic and uniquely linked groups', () => {
  const topics = [...html.matchAll(/aria-controls="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(topics.length, 4);
  assert.equal(new Set(topics).size, topics.length);
  assert.equal(html.match(/ checked=""/g)?.length, 1);
  for (const topic of topics) {
    const panel = html.split('id="' + topic + '">')[1].split('</div>')[0];
    assert.equal(panel.match(/<summary>/g)?.length, 5);
    assert.equal(panel.match(/<p>[^<]+<\/p>/g)?.length, 5);
  }
});

test('the FAQ uses the same loss and ad limit as the animated example and role comparison', () => {
  const { roas, margin } = orderExample(order.initial);
  assert.ok(html.includes('ROAS가 ' + roas + '%'));
  assert.ok(html.includes(won(Math.abs(margin)) + ' 손해'));
  assert.ok(html.includes('광고비 한도는 ' + won(breakEven - order.target)));
});
