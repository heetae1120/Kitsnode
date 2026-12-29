import { strict as assert } from 'node:assert';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';
import { order, orderExample } from '../src/components/agency/order-example';
import { OrderProfit } from '../src/components/agency/order-profit';
import { ServiceGallery } from '../src/components/agency/service-gallery';

test('FAQ calculations compare revenue and net contribution for the same sale', () => {
  for (let spend = 2000; spend <= order.maximum; spend += 10) {
    const result = orderExample(spend);
    assert.equal(result.roas, Math.round(5_000_000 / spend));
    assert.equal(result.margin, 50_000 - 35_000 - 7000 - spend);
    assert.equal(result.tone, spend === 8000 ? 'even' : spend > 8000 ? 'loss' : 'good');
  }
});

test('the ROAS scene shows just one message and no changing financial figures', () => {
  const html = renderToStaticMarkup(createElement(OrderProfit));
  assert.match(html, /id="technology"/);
  assert.match(html, /title="광고비 대비 매출"/);
  assert.doesNotMatch(html, /<meter|<input|<output|<figcaption/);
  assert.equal(html.replace(/<[^>]+>/g, '').replace(/\s/g, ''), 'ROAS만믿다간손해볼수있어요.');
});

test('case cards show just the category and carry their own short dialog details', () => {
  const html = renderToStaticMarkup(createElement(ServiceGallery));
  const cards = html.match(/<button\b[^]*?<\/button>/g) ?? [];
  assert.equal(cards.length, 3);
  for (const [index, [title, image, subject]] of [
    ['제품', 'product-packaging', '판매가'],
    ['브랜딩', 'brand-making', '팝업'],
    ['광고', 'brand-people', '입찰가'],
  ].entries()) {
    const card: string = cards[index];
    assert.equal(card.replace(/<[^>]+>/g, ''), title + ' 사례');
    assert.ok(card.includes('/' + image + '.webp'));
    assert.ok(card.includes('aria-haspopup="dialog"'));
    const detail = card.match(/data-case-detail="([^"]+)"/)?.[1] ?? '';
    assert.ok(detail.includes(subject));
    assert.match(detail, /^[^.]{1,48}\.$/);
  }
});
