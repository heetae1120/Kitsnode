export type AdPlan = {
  price: number; quantity: number; months: number; contribution: number; profit: number;
};
export function simulateAds(plan: AdPlan, cpc: number, conversion: number, share: number, units: number) {
  if (![...Object.values(plan), cpc, conversion, share, units].every(Number.isFinite)
    || plan.price <= 0 || plan.quantity <= 0 || plan.months <= 0 || share < 0 || share > 100
    || units < 1 || (share > 0 && (cpc <= 0 || conversion <= 0)) || conversion > 100 || conversion < 0 || cpc < 0) return null;
  const rate = conversion / 100;
  const sales = plan.quantity * share / 100;
  const orders = sales / units;
  const clicks = sales ? orders / rate : 0;
  const spend = orders ? orders * (cpc / rate) : 0;
  const unitCost = sales ? spend / sales : 0;
  const result = {
    sales, orders, clicks, spend, daily: spend / (plan.months * 30), unitCost,
    cpa: orders ? spend / orders : null, unitProfit: plan.contribution - unitCost,
    totalProfit: plan.profit - spend, revenue: sales * plan.price,
    roas: spend ? sales * plan.price / spend * 100 : null,
    breakCpc: plan.contribution > 0 && rate > 0 ? plan.contribution * units * rate : null,
    breakRoas: plan.contribution > 0 ? plan.price / plan.contribution * 100 : null,
  };
  return Object.values(result).every(value => value === null || Number.isFinite(value)) ? result : null;
}
