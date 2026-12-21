// An illustrative single order, separate from the user's diagnosis and account.
export const order = {
  price: 50_000,
  cost: 35_000,
  fees: 7_000,
  minimum: 2_000,
  maximum: 14_000,
  step: 500,
  initial: 10_000,
  target: 3_000,
} as const;

export const costs = order.cost + order.fees;
export const breakEven = order.price - costs;
export const won = (n: number) => n.toLocaleString('ko-KR') + '원';

export function orderExample(spend: number) {
  const margin = breakEven - spend;
  const tone = margin > 0 ? 'good' : margin < 0 ? 'loss' : 'even';
  const roas = Math.round((order.price / spend) * 100);
  const result = margin === 0 ? '0원' : won(Math.abs(margin)) + (margin > 0 ? ' 이익' : ' 손해');
  const guidance =
    margin > 0
      ? '광고비를 뺀 뒤 ' + won(margin) + '이 남습니다.'
      : margin < 0
        ? '광고비를 ' + won(-margin) + ' 낮추면 본전입니다.'
        : won(breakEven) + '보다 적게 쓰면 이익이 남습니다.';

  return { roas, margin, result, tone, guidance };
}
