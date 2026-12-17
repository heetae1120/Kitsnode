import {marketingBreakEvenUnits, sellingCosts, starterAmounts, type MarketingPlanInput} from './marketing-plan';
import {num, won} from './starter-document';

export const financeVersion = 'KITS-STARTER-3.0' as const;
export const financeGuide = {
  S: '수익과 자금에 충분한 여유가 있어요.',
  A: '안정적인 판매 구조를 갖추고 있어요.',
  B: '몇 가지 조건을 개선하면 수익성을 높일 수 있어요.',
  C: '판매를 시작하기 전에 비용 구조를 점검해 보세요.',
  D: '현재 조건에서는 손실이나 자금 부족 위험이 커요.',
};
export type FinanceGrade = keyof typeof financeGuide;
export function financeGrade(n: number): FinanceGrade {
  return n >= 90 ? 'S' : n >= 75 ? 'A' : n >= 60 ? 'B' : n >= 40 ? 'C' : 'D';
}

// Interpolate on unrounded ratios. For break-even the left end (less inventory) is better.
const positiveScale = [
  [0, 0],
  [10, 40],
  [20, 60],
  [30, 75],
  [40, 90],
  [100, 100],
];
const recoveryScale = [
  [0, 100],
  [20, 90],
  [40, 75],
  [60, 60],
  [80, 40],
  [100, 0],
];
function interpolate(rate: number | null, scale: number[][]) {
  if (rate === null) return 0;
  const x = Math.max(0, Math.min(100, rate));
  for (let i = 1; i < scale.length; i++) {
    const [a, lo] = scale[i - 1],
      [b, hi] = scale[i];
    if (x <= b) return lo + ((hi - lo) * (x - a)) / (b - a);
  }
  return 0;
}
function metric(label: string, weight: number, rate: number | null, recovery = false) {
  const score = interpolate(rate, recovery ? recoveryScale : positiveScale);
  return {label, weight, rate, recovery, score, grade: financeGrade(score), earned: (score * weight) / 100};
}
// Do not display a rounded value on the wrong side of an item grade threshold.
export function metricText(m: ReturnType<typeof metric>) {
  const {rate, recovery, score, grade} = m;
  const points = num(score) + (financeGrade(Math.round(score * 100) / 100) === grade ? '' : ' 미만');
  if (rate === null) return {points, ratio: recovery ? '도달 불가' : '산정 제외'};
  const displayedGrade = financeGrade(
    interpolate(Math.round(rate * 100) / 100, recovery ? recoveryScale : positiveScale),
  );
  const suffix = displayedGrade === grade ? '' : recovery ? ' 초과' : ' 미만';
  return {points, ratio: num(rate) + '%' + suffix};
}

export type Advice = {title: string; detail: string; after: number | null; delta: number | null; price?: number};

function recommendations(
  p: MarketingPlanInput,
  profit: number,
  contribution: number,
  minimum: number | null,
  capacity: number | null,
  shortfall: number,
) {
  const {quantity: q, price, cost, feePercent} = p;
  const fixed = p.fixed + p.certification;
  const priority: Advice[] = [];
  const ideas: Advice[] = [];
  function choice(title: string, detail: string, next: MarketingPlanInput): Advice {
    const after = starterAmounts(next).profit;
    return {title, detail, after, delta: after - profit, ...(next.price !== price ? {price: next.price} : {})};
  }
  if (shortfall > 0) {
    if (capacity !== null && capacity > 0) {
      priority.push(
        choice(
          '초도 수량을 ' + num(capacity) + '개 이하로 조정하세요',
          '고정비를 먼저 빼면 현재 예산으로 살 수 있는 최대 수량이에요. 운영자금을 남기려면 이보다 적게 매입하세요.',
          {...p, quantity: capacity},
        ),
      );
    } else {
      priority.push({
        title: '첫 매입에 필요한 자금부터 확인하세요',
        detail:
          '현재 계획에 ' +
          won(shortfall) +
          '이 부족해요. 고정비와 한 개 매입비를 합쳐 최소 ' +
          won(fixed + cost) +
          '이 필요해요.',
        after: null,
        delta: null,
      });
    }
  }
  const netRate = (100 * profit) / (price * q);
  // Aim for the next full-cost margin milestone. Never present the result as a market price.
  const target = [10, 20, 30, 40].find((v) => v > netRate + 1e-9);
  if (target !== undefined) {
    const expenses = price * (1 - feePercent / 100) - profit / q;
    const keep = 1 - (feePercent + target) / 100;
    const goal = (value: number) => starterAmounts({...p, price: value}).profit >= (value * q * target) / 100;
    if (keep > 0) {
      let next = Math.ceil(expenses / keep);
      if (next > 1 && goal(next - 1)) next--;
      if (!goal(next)) next++;
      if (next > price && next <= 999999999999)
        ideas.push(
          choice(
            '판매가 ' + won(next) + '을 검토하세요',
            '전량 판매 이익률 ' +
              target +
              '%를 위한 최소 가격이에요. 수수료 ' +
              num(feePercent) +
              '%를 다시 계산했어요. 이 가격에 판매할 수 있는지 먼저 확인하세요.',
            {...p, price: next},
          ),
        );
    }
    const maxCost = Math.floor(profit / q + cost - (price * target) / 100 + 1e-8);
    if (maxCost >= 0 && maxCost < cost)
      ideas.push(
        choice(
          '매입 단가를 ' + won(maxCost) + ' 이하로 협상하세요',
          '판매가를 유지하면서 이익률 ' +
            target +
            '%를 확보하려면 개당 ' +
            won(cost - maxCost) +
            '을 줄여야 해요.',
          {...p, cost: maxCost},
        ),
      );
    // A fee-heavy item may not reach the target through price changes alone.
    const maxFee = Math.floor((100 - (expenses / price) * 100 - target) * 100 + 1e-8) / 100;
    if (maxFee >= 0 && maxFee < feePercent)
      ideas.push(
        choice(
          '수수료 ' + num(maxFee) + '% 이하 조건을 확인하세요',
          '다른 비용이 같을 때 이익률 ' + target + '%를 위한 상한이에요. 실제 계약 요율과 비교하세요.',
          {...p, feePercent: maxFee},
        ),
      );
  }
  if (fixed > 0 && minimum !== null && contribution > 0) {
    const limit = [80, 60, 40, 20].find((rate) => minimum * 100 > rate * q);
    if (limit) {
      const units = Math.floor((q * limit) / 100);
      const ceiling = Math.max(0, Math.floor(contribution * units));
      if (ceiling < fixed)
        ideas.push(
          choice(
            '초기 고정비를 ' + won(ceiling) + ' 이하로 낮춰 보세요',
            '재고 ' +
              limit +
              '% 이내에 비용을 회수하려면 제작비와 인증비 합계를 ' +
              won(fixed - ceiling) +
              ' 줄여야 해요. 필수 인증은 유지하세요.',
            {
              ...p,
              fixed: Math.max(0, ceiling - p.certification),
              certification: Math.min(ceiling, p.certification),
            },
          ),
        );
    }
  }
  if (!ideas.length) {
    const costs = [
      ['logistics', '배송·물류비'],
      ['packaging', '포장비'],
      ['cost', '상품 원가'],
    ] as const;
    const [key, label] = [...costs].sort(([a], [b]) => p[b] - p[a])[0];
    if (p[key] > 0) {
      const saving = Math.min(p[key], Math.ceil(p[key] * 0.1));
      ideas.push(
        choice(
          label + ' 견적을 비교해 보세요',
          '가장 큰 직접 비용에서 개당 ' + won(saving) + '을 줄이는 가정이에요.',
          {...p, [key]: p[key] - saving},
        ),
      );
    } else if (feePercent > 0) {
      const rate = Math.max(0, feePercent - 1);
      ideas.push(
        choice(
          '판매 수수료 조건을 점검하세요',
          num(feePercent) + '%에서 ' + num(rate) + '%로 낮아지는 경우를 비교했어요.',
          {...p, feePercent: rate},
        ),
      );
    } else if (fixed > 0) {
      ideas.push(
        choice('제작비와 인증비 견적을 점검하세요', '필수 항목을 유지하면서 고정비를 10% 줄이는 경우예요.', {
          ...p,
          fixed: p.fixed * 0.9,
          certification: p.certification * 0.9,
        }),
      );
    } else if (p.returns > 0) {
      ideas.push(
        choice('반품 원인을 먼저 줄여 보세요', '같은 판매 수량에서 개당 반품 비용이 10% 낮아진 경우예요.', {
          ...p,
          returnRate: p.returnRate === undefined ? undefined : p.returnRate * 0.9,
          returns: p.returns * 0.9,
        }),
      );
    } else {
      ideas.push({
        title: '비용이 모두 0원인지 확인하세요',
        detail: '입력한 비용이 없어 매출과 이익이 같아요. 매입비와 배송비 누락을 확인하세요.',
        after: null,
        delta: null,
      });
    }
  }
  ideas.sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0));
  // Reducing stock cannot repair a loss on each unit. Show the margin fix first.
  if (profit <= 0 && priority.length) return [ideas[0], ...priority, ...ideas.slice(1)].slice(0, 3);
  return [...priority, ...ideas].slice(0, 3);
}

export function analyzeFinance(p: MarketingPlanInput) {
  const {quantity: q, price, cost, available} = p;
  if (
    ![price, cost, available, p.packaging, p.logistics, p.feePercent, p.returns, p.fixed, p.certification].every(
      (v) => Number.isFinite(v) && v >= 0,
    ) ||
    price <= 0 ||
    !Number.isSafeInteger(q) ||
    q < 1 ||
    p.feePercent > 100
  )
    throw Error('판매가, 수량, 예산과 비용을 확인하세요.');
  const {fee, variable} = sellingCosts(p);
  const {contribution, profit, firstProfit, fixed, selling, revenue, purchase, initial, remaining, capacity} =
    starterAmounts(p);
  const shortfall = Math.max(0, -remaining);
  const breakEven = marketingBreakEvenUnits(p, 0);
  const percent = (part: number, total: number) => Number(((100 * part) / total).toPrecision(15));
  const marginRate = percent(contribution, price);
  const breakRate = breakEven === null ? null : (100 * breakEven) / q;
  const reserveRate = available > 0 ? percent(remaining, available) : null;
  const metrics = [
    metric('상품 수익성', 40, marginRate),
    metric('손익분기 안정성', 30, breakRate, true),
    metric('초기 자금 안정성', 30, reserveRate),
  ];
  const score = Math.round(metrics.reduce((n, m) => n + m.earned, 0));
  const original = financeGrade(score);
  const grade = profit <= 0 ? 'D' : shortfall > 0 && score >= 60 ? 'C' : original;
  const risks: string[] = [];
  if (contribution <= 0) risks.push('한 개를 팔아도 판매 비용을 넘지 못해 손익분기에 도달할 수 없어요.');
  else if (profit < 0)
    risks.push('손익분기에 ' + num(breakEven!) + '개가 필요해 전량 판매해도 ' + won(-profit) + ' 손실이에요.');
  else if (profit === 0) risks.push('전량 판매해야 손익분기에 도달해 이익이 남지 않아요.');
  if (shortfall > 0) risks.push('초기 필수 지출이 예산을 ' + won(shortfall) + ' 초과해요.');
  else if (available === 0) risks.push('준비한 예산이 없어 운영자금에 여유가 없어요.');
  const explanation =
    profit <= 0
      ? '전량 판매 이익이 0원 이하라 최고 등급은 D입니다.'
      : shortfall > 0
        ? '초기 예산을 초과해 최고 등급은 C입니다.'
        : '';
  const advice = recommendations(p, profit, contribution, breakEven, capacity, shortfall);
  return {
    version: financeVersion,
    metrics,
    score,
    grade,
    original,
    risks,
    explanation,
    message: risks[0] ?? financeGuide[grade],
    advice,
    fee,
    variable,
    fixed,
    contribution,
    revenue,
    purchase,
    selling,
    profit,
    unit: profit / q,
    netRate: (100 * profit) / revenue,
    initial,
    remaining,
    shortfall,
    capacity,
    breakEven,
    firstProfit,
  };
}
export type Finance = ReturnType<typeof analyzeFinance>;

export function saleScenario(f: Finance, p: MarketingPlanInput, portion: number) {
  const sold = Math.floor((p.quantity * Math.min(100, Math.max(0, portion))) / 100);
  const left = p.quantity - sold;
  const result =
    sold === 0 ? -f.fixed || 0 : sold === p.quantity ? f.profit : starterAmounts({...p, quantity: sold}).profit;
  return {sold, left, stock: left * p.cost, result};
}
