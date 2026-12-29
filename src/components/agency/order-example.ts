// A single illustrative order, independent of the user's diagnosis and account.
export const order = {
  price: 50_000,
  cost: 35_000,
  fees: 7_000,
  maximum: 14_000,
  initial: 10_000,
  target: 3_000,
} as const;

export const costs = order.cost + order.fees;
export const breakEven = order.price - costs;
const number = new Intl.NumberFormat('ko-KR');
export const won = (n: number) => number.format(n) + '원';

export function orderExample(spend: number) {
  const margin = breakEven - spend;
  const tone = margin > 0 ? 'good' : margin < 0 ? 'loss' : 'even';
  const roas = Math.round((order.price / spend) * 100);
  const outcome = margin > 0 ? '이익' : margin < 0 ? '손해' : '본전';
  return { roas, margin, tone, outcome };
}
