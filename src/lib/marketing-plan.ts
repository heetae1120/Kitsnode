export type MarketingPlanInput = {
  price: number; cost: number; quantity: number; available: number;
  feePercent: number; logistics: number; packaging: number; returns: number;
  certification: number; fixed: number;
  /** Optional original return-cost inputs; both must be supplied together. */
  returnRate?: number; returnHandling?: number;
  marketingBudget?: number; purchaseBudget?: number;
};

/** Post-sale scenario: fund promotion from total sales less all selling costs. */
export function salesFundedMarketingPlan(input:MarketingPlanInput){
  return marketingPlan({...input,available:input.price*input.quantity});
}

/** Inventory only: shipping, fees and promotion are not part of this purchase ceiling. */
export function budgetPurchaseCapacity(available:number,cost:number):number|null{
  if(!Number.isFinite(available)||available<0||!Number.isFinite(cost)||cost<=0)return null;
  const count=Math.floor(available/cost);
  return Number.isSafeInteger(count)?count:null;
}

/** Use one integer scale for exact break-even quantities and prices. */
function scaledMarketingCosts(p: MarketingPlanInput, marketing: number, budget = 0) {
  const parts = (value: number) => {
    if (!Number.isFinite(value) || value < 0) throw new Error('입력 금액이 올바르지 않습니다.');
    const [coefficient, exponent = '0'] = value.toString().toLowerCase().split('e');
    const [whole, fraction = ''] = coefficient.split('.');
    let units = BigInt(whole + fraction), scale = fraction.length - Number(exponent);
    if (scale < 0) { units *= 10n ** BigInt(-scale); scale = 0; }
    return {units, scale};
  };
  const percentOf = (amount: number, percent: number) => {
    const a = parts(amount), b = parts(percent);
    return {units: a.units * b.units, scale: a.scale + b.scale + 2};
  };
  const hasReturnSource = p.returnRate !== undefined || p.returnHandling !== undefined;
  if (hasReturnSource && (p.returnRate === undefined || p.returnHandling === undefined || !Number.isFinite(p.returnRate) || p.returnRate < 0 || p.returnRate > 100 || !Number.isFinite(p.returnHandling) || p.returnHandling < 0)) throw new Error('반품률과 반품 처리비를 함께 확인해 주세요.');
  const price = parts(p.price), fee = percentOf(p.price, p.feePercent), available = parts(budget);
  // Legacy direct per-unit returns remain supported. The UI provides the original factors.
  const returns = hasReturnSource ? percentOf(p.returnHandling!, p.returnRate!) : parts(p.returns);
  const costs = [parts(p.cost), parts(p.logistics), parts(p.packaging), returns];
  const fixed = [p.certification, p.fixed, marketing].map(parts);
  const feeRate = percentOf(1, p.feePercent);
  const scale = Math.max(available.scale, price.scale, fee.scale, feeRate.scale, ...costs.map(v => v.scale), ...fixed.map(v => v.scale));
  const scaled = (value: {units: bigint; scale: number}) => value.units * 10n ** BigInt(scale - value.scale);
  const expenses = costs.reduce((sum, v) => sum + scaled(v), 0n);
  const required = fixed.reduce((sum, v) => sum + scaled(v), 0n);
  const margin = scaled(price) - scaled(fee) - expenses;
  return {scale, margin, required, expenses, available: scaled(available), cost: scaled(costs[0]), price: scaled(price), netRate: 10n ** BigInt(scale) - scaled(feeRate)};
}

/** Preserve exact signs at the zero-profit boundary even when fees are fractional. */
export function starterAmounts(p: MarketingPlanInput) {
  const {scale, margin, required, available, cost, price} = scaledMarketingCosts(p, 0, p.available);
  const quantity = BigInt(p.quantity);
  const decimal = (n: bigint) => Number(n.toString() + 'e-' + scale);
  const profit = decimal(margin * quantity - required);
  const first = margin > 0n ? required / margin + 1n : null;
  return {
    contribution: decimal(margin), profit,
    fixed: decimal(required), selling: decimal((price - margin - cost) * quantity),
    revenue: decimal(price * quantity), purchase: decimal(cost * quantity),
    initial: decimal(cost * quantity + required), remaining: decimal(available - required - cost * quantity),
    capacity: available < required ? 0 : cost === 0n ? null : Number((available - required) / cost),
    firstProfit: first !== null && first <= quantity ? Number(first) : null,
  };
}

/** Smallest whole-won price that recovers all costs at full sell-through, before ads. */
export function marketingBreakEvenPrice(p: MarketingPlanInput): number | null {
  const {expenses, required, netRate} = scaledMarketingCosts(p, 0);
  const quantity = BigInt(p.quantity);
  const total = expenses * quantity + required;
  if (total === 0n) return 1;
  const net = netRate * quantity;
  if (net <= 0n) return null;
  const price = (total + net - 1n) / net;
  return price <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(price) : null;
}

export function marketingBreakEvenUnits(p: MarketingPlanInput, marketing: number): number | null {
  const {margin, required} = scaledMarketingCosts(p, marketing);
  if (margin <= 0n) return null;
  const units = (required + margin - 1n) / margin;
  if (units > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('입력 금액이 너무 큽니다.');
  return Number(units);
}

// Price comparisons use the same pre-ad costs without computing an unrelated ad budget.
export function sellingCosts(p: MarketingPlanInput) {
  const fee = p.price * p.feePercent / 100;
  const returns = p.returnRate !== undefined && p.returnHandling !== undefined ? p.returnRate / 100 * p.returnHandling : p.returns;
  const variable = p.cost + fee + p.logistics + p.packaging + returns;
  const margin = p.price - variable;
  const fixed = p.certification + p.fixed;
  return {fee, variable, margin, fixed, profitRoom: margin * p.quantity - fixed};
}

export function marketingPlan(p: MarketingPlanInput) {
  if (Object.values(p).some(v => !Number.isFinite(v) || v < 0) || p.price <= 0 || !Number.isSafeInteger(p.quantity) || p.quantity < 1 || p.feePercent > 100) {
    throw new Error('판매가·수량은 0보다 크게, 비용은 0 이상으로 입력해 주세요. 수수료는 100% 이하여야 합니다.');
  }
  const {fee, variable, margin, fixed, profitRoom} = sellingCosts(p);
  const reserved = variable * p.quantity + fixed;
  const cashRoom = p.available - reserved;
  const marketing = Math.max(0, Math.floor(Math.min(cashRoom, profitRoom, p.marketingBudget ?? Infinity)));
  const perOrder = Math.max(0, margin - fixed / p.quantity);
  const breakEvenUnits = marketingBreakEvenUnits(p, marketing);
  const result = {fee, variable, margin, fixed, reserved, cashRoom, profitRoom, marketing, perOrder,
    breakEvenUnits, breakEvenRoas: perOrder > 0 ? p.price / perOrder * 100 : null,
    sales: p.price * p.quantity, profit: profitRoom - marketing};
  if (Object.values(result).some(v => typeof v === 'number' && !Number.isFinite(v))) throw new Error('입력 금액이 너무 큽니다.');
  return result;
}

export function resolvePlanBudget(mode:'split'|'total',purchase:string,marketing:string,total:string){
 const valid=(value:string)=>value.trim()!==''&&Number.isFinite(Number(value))&&Number(value)>=0;
 if(mode==='total'){
  if(!valid(total))throw Error('총 가용비용을 0 이상으로 입력해 주세요.');
  return {available:Number(total)};
 }
 if(!valid(purchase)||!valid(marketing))throw Error('구매 예정 비용과 마케팅 예정 비용을 모두 입력해 주세요. 모르겠다면 총 가용비용 입력을 선택하세요.');
 const available=Number(purchase)+Number(marketing);
 if(!Number.isFinite(available))throw Error('입력 금액이 너무 큽니다.');
 return {available,purchaseBudget:Number(purchase),marketingBudget:Number(marketing)};
}
