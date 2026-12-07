/**
 * PLAYER business-growth calculations. Pure functions only.
 *
 * Unknown values are `null`, never 0. A result that depends on an unknown value is `null`
 * and the screens show "—" or "미확인". Division by zero and non-finite values return `null`.
 */
export const PLAYER_LOGIC_VERSION = 1;
export const DAYS_PER_MONTH = 30;

export type Num = number | null;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const ratio = (a: Num, b: Num): Num => (finite(a) && finite(b) && b !== 0 ? a / b : null);
const sum = (values: Num[]): Num => values.every(finite) ? (values as number[]).reduce((s, v) => s + v, 0) : null;
/** Sum of the values that are known, plus whether any were unknown. */
function partialSum(values: Num[]) {
  let total = 0, known = 0;
  for (const v of values) if (finite(v)) { total += v; known++; }
  return { total, known, unknown: values.length - known };
}

/* ---------------------------------------------------------------- growth target */

/** How the current annual sales figure was obtained. */
export type AnnualBasis = 'last12' | 'annualized';
export type GoalInput = {
  business: string;
  category: string;
  currentAnnual: Num;
  /** last12: actual sales of the latest 12 months; annualized: recent monthly average × 12. */
  basis: AnnualBasis;
  targetAnnual: Num;
  months: Num;
};

export type GrowthTarget = {
  current: number;
  target: number;
  months: number;
  /** target − current. Negative when the target is below today. */
  gap: number;
  /** % change, null when the current sales are 0. */
  growthRate: Num;
  /** target as a share of current, null when current is 0 (shown as absolute gap only). */
  currentShareOfTarget: Num;
  monthlyCurrent: number;
  monthlyTarget: number;
  monthlyGap: number;
  /** Constant monthly compound rate (%), only when both values are positive. */
  monthlyCompound: Num;
  direction: 'up' | 'down' | 'flat';
  /** Planning path in annualized sales: an assumption, not a forecast. */
  path: { month: number; annual: number }[];
  pathKind: 'compound' | 'linear';
};

export function goalErrors(g: GoalInput): Partial<Record<'business' | 'currentAnnual' | 'targetAnnual' | 'months', string>> {
  const e: ReturnType<typeof goalErrors> = {};
  if (!g.business.trim()) e.business = '사업명 또는 브랜드명을 입력해 주세요.';
  if (!finite(g.currentAnnual) || g.currentAnnual < 0) e.currentAnnual = '현재 연매출을 0원 이상으로 입력해 주세요.';
  if (!finite(g.targetAnnual) || g.targetAnnual <= 0) e.targetAnnual = '목표 연매출을 0원보다 크게 입력해 주세요.';
  if (!finite(g.months) || !Number.isInteger(g.months) || g.months < 1 || g.months > 120) e.months = '목표 기간은 1~120개월 사이의 정수로 입력해 주세요.';
  return e;
}

export function growthTarget(g: GoalInput): GrowthTarget | null {
  if (Object.keys(goalErrors(g)).length) return null;
  const current = g.currentAnnual as number, target = g.targetAnnual as number, months = g.months as number;
  const gap = target - current;
  const growthRate = current > 0 ? (target / current - 1) * 100 : null;
  const monthlyCompound = current > 0 && target > 0 ? (Math.pow(target / current, 1 / months) - 1) * 100 : null;
  const pathKind = current > 0 ? 'compound' : 'linear';
  const marks = pathMonths(months);
  const path = marks.map(month => ({
    month,
    annual: pathKind === 'compound' ? current * Math.pow(target / current, month / months) : current + gap * (month / months),
  }));
  return {
    current, target, months, gap, growthRate,
    currentShareOfTarget: target > 0 ? current / target * 100 : null,
    monthlyCurrent: current / 12, monthlyTarget: target / 12, monthlyGap: gap / 12,
    monthlyCompound, direction: gap > 0 ? 'up' : gap < 0 ? 'down' : 'flat', path, pathKind,
  };
}

/** Readable checkpoints: start, quarters (or every few months) and the end. */
export function pathMonths(months: number): number[] {
  const step = months <= 6 ? 1 : months <= 12 ? 3 : months <= 36 ? 6 : 12;
  const out = [0];
  for (let m = step; m < months; m += step) out.push(m);
  out.push(months);
  return out;
}

/* ---------------------------------------------------------------- business structure */

export type CostMode = 'total' | 'detail';
export type BusinessInput = {
  /** Months the averages below were taken over (default 6). */
  periodMonths: number;
  /** whole: the whole business; product: one representative product only. */
  scope: 'whole' | 'product';
  monthlySales: Num;
  monthlyUnits: Num;
  avgPrice: Num;
  /** Product cost for the month's sales (purchase or production), as a monthly total. */
  productCost: Num;
  variableMode: CostMode;
  variableTotal: Num;
  variable: { platformFee: Num; paymentFee: Num; shipping: Num; packaging: Num; returns: Num };
  adSpend: Num;
  fixedMode: CostMode;
  fixedTotal: Num;
  fixed: { labor: Num; rent: Num; outsourcing: Num; other: Num };
  /** Optional. Units in stock. */
  inventory: Num;
  /** Optional. Cash available for operations. */
  cash: Num;
};

export const VARIABLE_LABELS: Record<keyof BusinessInput['variable'], string> = {
  platformFee: '플랫폼 수수료', paymentFee: '결제 수수료', shipping: '배송비', packaging: '포장비', returns: '반품·교환 비용',
};
export const FIXED_LABELS: Record<keyof BusinessInput['fixed'], string> = {
  labor: '인건비', rent: '임대료', outsourcing: '외주비', other: '기타 운영비',
};

export type CostLine = { key: 'product' | 'variable' | 'ad' | 'fixed'; label: string; value: Num; partial: boolean };

export type Profitability = {
  sales: number;
  units: Num;
  /** 'entered' when units were typed, 'estimated' when derived from sales ÷ price. */
  unitsBasis: 'entered' | 'estimated' | 'unknown';
  price: Num;
  priceBasis: 'entered' | 'derived' | 'unknown';
  lines: CostLine[];
  /** Sum of the cost lines that are known. */
  knownCosts: number;
  /** True when at least one cost group (or one detail item) was left unknown. */
  partial: boolean;
  unknownLabels: string[];
  /** Sales − product cost − variable costs, before ads. */
  contribution: Num;
  contributionRate: Num;
  /** After ads and fixed costs, from the costs that were entered. */
  profit: number;
  profitRate: Num;
  unitCost: Num;
};

export function businessErrors(b: BusinessInput): Partial<Record<'monthlySales' | 'productCost' | 'monthlyUnits' | 'avgPrice', string>> {
  const e: ReturnType<typeof businessErrors> = {};
  if (!finite(b.monthlySales) || b.monthlySales <= 0) e.monthlySales = '최근 월평균 매출을 0원보다 크게 입력해 주세요.';
  if (!finite(b.productCost) || b.productCost < 0) e.productCost = '월평균 상품 원가를 0원 이상으로 입력해 주세요.';
  if (b.monthlyUnits !== null && (!finite(b.monthlyUnits) || b.monthlyUnits <= 0)) e.monthlyUnits = '판매 수량은 0보다 크게 입력하거나 비워 두세요.';
  if (b.avgPrice !== null && (!finite(b.avgPrice) || b.avgPrice <= 0)) e.avgPrice = '평균 판매가는 0원보다 크게 입력하거나 비워 두세요.';
  return e;
}

function groupValue(mode: CostMode, total: Num, detail: Record<string, Num>, labels: Record<string, string>) {
  if (mode === 'total') return { value: finite(total) ? total : null, partial: false, unknown: finite(total) ? [] : null };
  const s = partialSum(Object.values(detail));
  const unknown = Object.entries(detail).filter(([, v]) => !finite(v)).map(([k]) => labels[k]);
  if (!s.known) return { value: null, partial: false, unknown: null };
  return { value: s.total, partial: s.unknown > 0, unknown };
}

export function profitability(b: BusinessInput): Profitability | null {
  if (Object.keys(businessErrors(b)).length) return null;
  const sales = b.monthlySales as number;
  const price = finite(b.avgPrice) ? b.avgPrice : finite(b.monthlyUnits) ? sales / b.monthlyUnits : null;
  const priceBasis = finite(b.avgPrice) ? 'entered' : price !== null ? 'derived' : 'unknown';
  const units = finite(b.monthlyUnits) ? b.monthlyUnits : price !== null ? sales / price : null;
  const unitsBasis = finite(b.monthlyUnits) ? 'entered' : units !== null ? 'estimated' : 'unknown';
  const variable = groupValue(b.variableMode, b.variableTotal, b.variable, VARIABLE_LABELS);
  const fixed = groupValue(b.fixedMode, b.fixedTotal, b.fixed, FIXED_LABELS);
  const lines: CostLine[] = [
    { key: 'product', label: '상품 원가', value: b.productCost, partial: false },
    { key: 'variable', label: '판매 변동비', value: variable.value, partial: variable.partial },
    { key: 'ad', label: '광고비', value: finite(b.adSpend) ? b.adSpend : null, partial: false },
    { key: 'fixed', label: '고정 운영비', value: fixed.value, partial: fixed.partial },
  ];
  const unknownLabels = [
    ...(variable.unknown === null ? ['판매 변동비'] : variable.unknown),
    ...(finite(b.adSpend) ? [] : ['광고비']),
    ...(fixed.unknown === null ? ['고정 운영비'] : fixed.unknown),
  ];
  const known = partialSum(lines.map(l => l.value));
  const contribution = variable.value === null ? null : sales - (b.productCost as number) - variable.value;
  const profit = sales - known.total;
  return {
    sales, units, unitsBasis, price, priceBasis, lines, knownCosts: known.total,
    partial: unknownLabels.length > 0, unknownLabels,
    contribution, contributionRate: ratio(contribution, sales) === null ? null : (contribution as number) / sales * 100,
    profit, profitRate: profit / sales * 100,
    unitCost: units !== null && units > 0 ? known.total / units : null,
  };
}

/** Waterfall steps from sales to the profit of the entered costs. */
export function waterfall(p: Profitability) {
  let running = p.sales;
  const steps: { label: string; value: number; from: number; to: number; kind: 'total' | 'cost' | 'result'; unknown?: boolean }[] = [
    { label: '월평균 매출', value: p.sales, from: 0, to: p.sales, kind: 'total' },
  ];
  for (const line of p.lines) {
    if (line.value === null) { steps.push({ label: line.label, value: 0, from: running, to: running, kind: 'cost', unknown: true }); continue; }
    steps.push({ label: line.label, value: -line.value, from: running, to: running - line.value, kind: 'cost' });
    running -= line.value;
  }
  steps.push({ label: p.partial ? '입력 비용 반영 후 이익' : '이익', value: running, from: 0, to: running, kind: 'result' });
  return steps;
}

/* ---------------------------------------------------------------- growth gap */

export type GrowthGap = {
  monthlyCurrent: number;
  monthlyTarget: number;
  monthlyGap: number;
  /** Units per month at today's average price. */
  requiredUnits: Num;
  additionalUnits: Num;
  dailyUnits: Num;
  unitsBasis: Profitability['unitsBasis'];
  /** Additional purchase cost per month at today's unit product cost. */
  additionalProductCost: Num;
};

/** Uses the actual recent monthly sales for "current", not the annual figure ÷ 12. */
export function growthGap(goal: GrowthTarget, p: Profitability, b: BusinessInput): GrowthGap {
  const requiredUnits = p.price ? goal.monthlyTarget / p.price : null;
  const additionalUnits = requiredUnits !== null && p.units !== null ? requiredUnits - p.units : null;
  const unitProductCost = p.units ? (b.productCost as number) / p.units : null;
  return {
    monthlyCurrent: p.sales,
    monthlyTarget: goal.monthlyTarget,
    monthlyGap: goal.monthlyTarget - p.sales,
    requiredUnits,
    additionalUnits,
    dailyUnits: requiredUnits === null ? null : requiredUnits / DAYS_PER_MONTH,
    unitsBasis: p.unitsBasis,
    additionalProductCost: additionalUnits !== null && unitProductCost !== null ? Math.max(0, additionalUnits) * unitProductCost : null,
  };
}

/* ---------------------------------------------------------------- scenarios */

export type ScenarioKind = 'volume' | 'price' | 'cost';
export type ScenarioResult = {
  sales: number; costs: number; contribution: Num; profit: number; profitRate: Num;
  /** What was held constant, shown on screen. */
  assumptions: string[];
};

/**
 * volume: units change by `pct` %; product and variable costs scale with units; ads and fixed costs stay.
 * price: average price changes by `pct` %; units stay; product cost stays; variable costs keep their rate of sales.
 * cost: product and variable costs per sale fall by `pct` %; sales stay.
 * Unknown cost groups stay unknown (not 0) and keep the result "입력 비용 기준".
 */
export function scenario(p: Profitability, kind: ScenarioKind, pct: number): ScenarioResult {
  const product = p.lines[0].value ?? 0, variable = p.lines[1].value, ad = p.lines[2].value, fixed = p.lines[3].value;
  const f = 1 + pct / 100;
  let sales = p.sales, productCost = product, variableCost = variable;
  const assumptions: string[] = [];
  if (kind === 'volume') {
    sales = p.sales * f; productCost = product * f; variableCost = variable === null ? null : variable * f;
    assumptions.push('판매 단가 유지', '원가·변동비는 판매량에 비례', '광고비·고정비는 현재와 같다고 가정');
  } else if (kind === 'price') {
    sales = p.sales * f; variableCost = variable === null ? null : variable * f;
    assumptions.push('판매량 유지', '변동비는 매출 대비 비율 유지', '가격 변경에 따른 판매량 변화는 반영하지 않음');
  } else {
    const down = 1 - pct / 100;
    productCost = product * down; variableCost = variable === null ? null : variable * down;
    assumptions.push('매출 유지', '원가·변동비만 절감', '광고비·고정비는 현재와 같다고 가정');
  }
  const costs = partialSum([productCost, variableCost, ad, fixed]).total;
  const contribution = variableCost === null ? null : sales - productCost - variableCost;
  const profit = sales - costs;
  return { sales, costs, contribution, profit, profitRate: sales > 0 ? profit / sales * 100 : null, assumptions };
}

/* ---------------------------------------------------------------- advertising */

export type AdInput = {
  /** running: ads are run; none: no ads; skipped: user chose not to analyse. */
  status: 'running' | 'none' | 'skipped';
  spend: Num;
  revenue: Num;
  orders: Num;
  clicks: Num;
  cpc: Num;
  cvr: Num;
  aov: Num;
  /** Contribution rate (%) before ads of the advertised products, if known. */
  productRate: Num;
};

export type AdResult = {
  status: AdInput['status'];
  spend: Num; revenue: Num; orders: Num; clicks: Num;
  clicksBasis: 'entered' | 'from-cpc' | 'unknown';
  roas: Num; cpa: Num; cpc: Num; cvr: Num; aov: Num;
  /** Rate used for the contribution, % */
  rate: Num;
  rateBasis: 'product' | 'business-average' | 'unknown';
  breakEvenRoas: Num;
  /** Ad-attributed contribution after the ad spend. */
  contribution: Num;
  /** 'profit' | 'loss' | 'even' | null (cannot be judged). */
  zone: 'profit' | 'loss' | 'even' | null;
  rateNonPositive: boolean;
};

export function adAnalysis(a: AdInput, businessRate: Num): AdResult {
  const empty: AdResult = { status: a.status, spend: null, revenue: null, orders: null, clicks: null, clicksBasis: 'unknown', roas: null, cpa: null, cpc: null, cvr: null, aov: null, rate: null, rateBasis: 'unknown', breakEvenRoas: null, contribution: null, zone: null, rateNonPositive: false };
  if (a.status !== 'running') return empty;
  const spend = finite(a.spend) && a.spend >= 0 ? a.spend : null;
  const revenue = finite(a.revenue) && a.revenue >= 0 ? a.revenue : null;
  const orders = finite(a.orders) && a.orders >= 0 ? a.orders : null;
  const clicksEntered = finite(a.clicks) && a.clicks > 0 ? a.clicks : null;
  const clicks = clicksEntered ?? (spend !== null && finite(a.cpc) && a.cpc > 0 ? spend / a.cpc : null);
  const rate = finite(a.productRate) ? a.productRate : businessRate;
  const rateBasis = finite(a.productRate) ? 'product' : finite(businessRate) ? 'business-average' : 'unknown';
  const positive = finite(rate) && rate > 0;
  const roas = spend ? ratio(revenue, spend) : null;
  const contribution = revenue !== null && spend !== null && finite(rate) ? revenue * rate / 100 - spend : null;
  return {
    status: 'running', spend, revenue, orders, clicks,
    clicksBasis: clicksEntered ? 'entered' : clicks !== null ? 'from-cpc' : 'unknown',
    roas: roas === null ? null : roas * 100,
    cpa: orders ? ratio(spend, orders) : null,
    cpc: clicks ? ratio(spend, clicks) : finite(a.cpc) && a.cpc > 0 ? a.cpc : null,
    cvr: clicks && orders !== null ? orders / clicks * 100 : finite(a.cvr) ? a.cvr : null,
    aov: orders ? ratio(revenue, orders) : finite(a.aov) && a.aov > 0 ? a.aov : null,
    rate: finite(rate) ? rate : null, rateBasis,
    breakEvenRoas: positive ? 1 / (rate / 100) * 100 : null,
    contribution,
    zone: contribution === null ? null : Math.abs(contribution) < 0.5 ? 'even' : contribution > 0 ? 'profit' : 'loss',
    rateNonPositive: finite(rate) && rate <= 0,
  };
}

/** Same spend, different ROAS; or same ROAS, different spend. Efficiency is assumed constant. */
export function adScenario(ad: AdResult, mode: 'roas' | 'spend', value: number) {
  if (ad.rate === null || ad.spend === null) return null;
  const spend = mode === 'spend' ? value : ad.spend;
  const roas = mode === 'roas' ? value : ad.roas;
  if (roas === null || !finite(spend) || spend < 0) return null;
  const revenue = spend * roas / 100;
  return { spend, roas, revenue, contribution: revenue * ad.rate / 100 - spend };
}

/* ---------------------------------------------------------------- formatting */

export const won = (v: number) => `${Math.round(v).toLocaleString('ko-KR')}원`;
export const count = (v: number, digits = 0) => v.toLocaleString('ko-KR', { maximumFractionDigits: digits });
export const pct = (v: number, digits = 1) => `${v.toLocaleString('ko-KR', { maximumFractionDigits: digits })}%`;
/** 1억 2,300만원 style helper for large amounts. Rounds to 만원. */
export function koreanAmount(v: number): string {
  if (!finite(v)) return '';
  const sign = v < 0 ? '-' : '';
  const n = Math.round(Math.abs(v) / 10000);
  if (n === 0) return Math.abs(v) > 0 ? `${sign}1만원 미만` : '0원';
  const eok = Math.floor(n / 10000), man = n % 10000;
  return sign + [eok ? `${eok.toLocaleString('ko-KR')}억` : '', man ? `${man.toLocaleString('ko-KR')}만` : ''].filter(Boolean).join(' ') + '원';
}
export const ceilCount = (v: number) => Math.ceil(v - 1e-9);
export { sum as sumKnown, finite as isFiniteNumber };
