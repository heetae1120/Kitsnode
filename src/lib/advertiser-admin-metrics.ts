/**
 * 광고주 어드민의 순수 계산식. UI 또는 데이터 수집을 수행하지 않는다.
 * 금액은 동일 통화·기간·집계 범위로 이미 검증된 값만 전달한다.
 * null은 미확인이고 0과 다르다. 결과는 반올림하지 않는다.
 */
export type MetricUnavailableReason = 'missing' | 'invalid' | 'zero_denominator' | 'incompatible_scope';
export type MetricResult =
  | { status: 'available'; value: number }
  | { status: 'unavailable'; reason: MetricUnavailableReason };

type Amount = number | null;

function validateAmounts(values: readonly Amount[]): MetricUnavailableReason | null {
  // 잘못된 값이 누락값보다 우선한다. NaN, 무한대, 음수는 합계로 감추지 않는다.
  if (values.some((value) => value !== null && (!Number.isFinite(value) || value < 0))) return 'invalid';
  if (values.some((value) => value === null)) return 'missing';
  return null;
}

function ratio(numerator: number, denominator: number, multiplier = 1): MetricResult {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) {
    return { status: 'unavailable', reason: 'invalid' };
  }
  if (denominator === 0) return { status: 'unavailable', reason: 'zero_denominator' };
  const value = numerator / denominator * multiplier;
  return Number.isFinite(value)
    ? { status: 'available', value }
    : { status: 'unavailable', reason: 'invalid' };
}

/** 광고 매체의 동일한 귀속 범위 내 전환 매출 / 광고비 * 100. */
export function calculateRoas(purchaseRevenue: Amount, adSpend: Amount): MetricResult {
  const error = validateAmounts([purchaseRevenue, adSpend]);
  if (error) return { status: 'unavailable', reason: error };
  return ratio(purchaseRevenue!, adSpend!, 100);
}

/** 합계 ROAS = 전환 매출 합계 / 광고비 합계. 구간별 ROAS의 산술 평균이 아니다. */
export function calculateCombinedRoas(rows: readonly { purchaseRevenue: Amount; adSpend: Amount }[]): MetricResult {
  if (rows.length === 0) return { status: 'unavailable', reason: 'missing' };
  const error = validateAmounts(rows.flatMap((row) => [row.purchaseRevenue, row.adSpend]));
  if (error) return { status: 'unavailable', reason: error };
  return calculateRoas(
    rows.reduce((sum, row) => sum + row.purchaseRevenue!, 0),
    rows.reduce((sum, row) => sum + row.adSpend!, 0),
  );
}

/**
 * 기간 수익성 분석의 명시적 기준. netSales는 취소·반품·할인을 반영한 순매출.
 * costOfGoods에는 판매 완료된 상품의 원가만, otherCosts에는 아래에 없는 비용만 포함.
 * 광고 매체 전환 매출은 netSales에 더하지 않는다. 미확인 항목에 0을 쓰지 않는다.
 */
export type PeriodProfitInput = {
  netSales: Amount;
  costOfGoods: Amount;
  adSpend: Amount;
  fees: Amount;
  shipping: Amount;
  otherCosts: Amount;
  /** 모든 값의 기간·회사·상품·통화·취소 및 귀속 범위를 호출자가 검증했는지. */
  scopeVerified: boolean;
};

export type PeriodProfitResult = {
  profit: MetricResult;
  /** (순매출 - 총비용) / 총비용 * 100. 전체 투자 대비 ROI이며 광고 전용 ROI가 아니다. */
  roi: MetricResult;
};

export function calculatePeriodProfit(input: PeriodProfitInput): PeriodProfitResult {
  const values = [input.netSales, input.costOfGoods, input.adSpend, input.fees, input.shipping, input.otherCosts];
  const error = validateAmounts(values) ?? (input.scopeVerified ? null : 'incompatible_scope');
  if (error) {
    const result: MetricResult = { status: 'unavailable', reason: error };
    return { profit: result, roi: result };
  }
  const costs = input.costOfGoods! + input.adSpend! + input.fees! + input.shipping! + input.otherCosts!;
  const profit = input.netSales! - costs;
  if (!Number.isFinite(costs) || !Number.isFinite(profit)) {
    const result: MetricResult = { status: 'unavailable', reason: 'invalid' };
    return { profit: result, roi: result };
  }
  return { profit: { status: 'available', value: profit }, roi: ratio(profit, costs, 100) };
}

/** 기간 매출원가 / ((기초 재고원가 + 기말 재고원가) / 2). 결과 단위는 회. */
export function calculateInventoryTurnover(costOfGoodsSold: Amount, openingInventoryCost: Amount, closingInventoryCost: Amount): MetricResult {
  const error = validateAmounts([costOfGoodsSold, openingInventoryCost, closingInventoryCost]);
  if (error) return { status: 'unavailable', reason: error };
  // 각각 나누어 더해 불필요한 중간 합계 오버플로를 줄인다.
  return ratio(costOfGoodsSold!, openingInventoryCost! / 2 + closingInventoryCost! / 2);
}
