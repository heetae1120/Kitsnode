import { strict as assert } from 'node:assert';
import test from 'node:test';
import { breakEven, order, orderExample } from '../src/components/agency/order-example';

test('the starter example compares one fixed order across all 25 slider positions', () => {
  const { minimum, maximum, step } = order;
  assert.deepEqual([minimum, maximum, step], [2000, 14000, 500]);
  for (let spend: number = minimum; spend <= maximum; spend += step) {
    const result = orderExample(spend);
    assert.equal(result.roas, Math.round(5_000_000 / spend));
    assert.equal(result.margin, 50_000 - 35_000 - 7000 - spend);
    assert.equal(result.tone, spend === 8000 ? 'even' : spend > 8000 ? 'loss' : 'good');
    assert.ok(
      result.guidance.includes(
        spend === 8000 ? '8,000원' : Math.abs(8000 - spend).toLocaleString('ko-KR') + '원',
      ),
    );
  }
});

test('the loss, break-even shortcut and target profit agree with the role comparison', () => {
  const example = (amount: number) => {
    const { roas, result } = orderExample(amount);
    return [roas, result];
  };
  assert.deepEqual(example(order.initial), [500, '2,000원 손해']);
  assert.deepEqual(example(breakEven), [625, '0원']);
  assert.equal(breakEven - order.target, 5000);
  assert.deepEqual(example(breakEven - order.target), [1000, '3,000원 이익']);
});
