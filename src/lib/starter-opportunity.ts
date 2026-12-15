import {budgetOutcome} from './ad-simulation';
import {salesFundedMarketingPlan, type MarketingPlanInput} from './marketing-plan';
import type {CountRange} from './naver-keywords';
import type {Market} from './starter-market';
import type {reviewedPrices} from './starter-ad-prices';

export const model = {
  version:'KITS-OP-1.0',
  weights:{profit:40,demand:15,competition:25,price:20},
  minPeers:3, minPrices:3, marginTarget:0.30, paidTarget:0.15, demandTarget:10000,
  minProducts:5, minCoverage:0.6, highConcentration:0.5, reviewScore:70,
} as const;
export const scoreLabels = {profit:'수익성',demand:'시장 수요',competition:'시장 경쟁력',price:'가격 경쟁력'};
export const scoreKeys = Object.keys(scoreLabels) as (keyof typeof scoreLabels)[];
export type Scenario = {cpc:number;rate:number;units:number;mode:'share'|'budget';value:number};
export const initialScenario:Scenario = {cpc:1000,rate:3,units:1,mode:'share',value:100};

export type OpportunityDraft = {
  full:boolean; term:string; scenario:Scenario; dates:import('./starter-document').Dates;
};

export function readOpportunityDraft(raw:OpportunityDraft|undefined,input:MarketingPlanInput) {
  if (!raw || typeof raw.full!=='boolean' || typeof raw.term!=='string' || raw.term.length>100 ||
      !raw.dates || typeof raw.dates!=='object' || !raw.scenario) return undefined;
  const {start,lead,reorder}=raw.dates;
  if ([start,lead,reorder].some(v=>v!==undefined && (typeof v!=='string' || v.length>10))) return undefined;
  const {cpc,rate,units,mode,value}=raw.scenario;
  const scenario={cpc,rate,units,mode,value};
  if (!adEconomics(input,scenario)) return undefined;
  return {full:raw.full,term:raw.term,dates:{start,lead,reorder},scenario};
}

export function adEconomics(input:MarketingPlanInput, scenario:Scenario) {
  const {cpc,rate,units,mode,value} = scenario;
  if (![cpc,rate,units,value].every(Number.isFinite) || cpc<=0 || rate<=0 || rate>100 ||
      units<1 || value<0 || !['share','budget'].includes(mode) || (mode==='share' && value>100)) return null;
  const r = salesFundedMarketingPlan(input);
  const profit = r.profitRoom;
  const unit = profit/input.quantity;
  const orderCost = cpc/(rate/100);
  const paidUnit = unit-orderCost/units;
  const spend = mode==='budget' ? value : orderCost*(input.quantity*(value/100)/units);
  const result = budgetOutcome({price:input.price,quantity:input.quantity,months:0,profit,contribution:r.margin},
    spend,cpc,rate,units);
  const breakCpc = unit>0 ? unit*units*(rate/100) : null;
  const breakRate = unit>0 ? cpc/(unit*units)*100 : null;
  const available = input.available-input.cost*input.quantity-r.fixed;
  if (!result || ![orderCost,paidUnit,breakCpc??0,breakRate??0,available].every(Number.isFinite)) return null;
  return {
    ...scenario, orderCost, paidUnit, unit, breakCpc, breakRate, available, result,
    remaining:available-spend, marginRate:unit/input.price,
    source:cpc===initialScenario.cpc && rate===initialScenario.rate && units===initialScenario.units && mode==='share' && value===100 ? '키츠노드 비교 가정' : '사용자 비교 가정',
  };
}
type Economics = NonNullable<ReturnType<typeof adEconomics>>;
type Prices = ReturnType<typeof reviewedPrices>;
export function divideRange(range:CountRange|null, divisor:number|null):CountRange|null {
  if (!range || !divisor || divisor<0) return null;
  return {min:range.min/divisor,max:range.max/divisor};
}

const fraction = (value:number,target:number) => Math.min(1,Math.max(0,value/target));
// Never replace a bounded count by its midpoint. Both extremes must yield the same score.
function relativeScore(value:CountRange|null, peers:(CountRange|null)[], points:number) {
  const valid = peers.filter((p):p is CountRange=>p!==null);
  if (!value || valid.length<model.minPeers) return null;
  function rank(n:number, side:'min'|'max') {
    if (!n) return 0;
    const wins = valid.reduce((sum,p)=>sum+(n>p[side]?1:n===p[side]?0.5:0),0);
    return Math.round(points*wins/valid.length);
  }
  const low=rank(value.min,'max'), high=rank(value.max,'min');
  return low===high ? low : null;
}

export function scoreOpportunity(ad:Economics, market:Market, ads:Prices, price:number) {
  const profit = Math.round(25*fraction(ad.marginRate,model.marginTarget)
    +15*fraction(ad.paidUnit/price,model.paidTarget));
  const matched = market.related.filter(p=>p.count!==undefined);
  const peers = matched.length>=model.minPeers ? matched : market.related;
  const rank = relativeScore(market.volume,peers.map(p=>p.volume),10);
  const absolute = (n:number)=>Math.round(5*fraction(n,model.demandTarget));
  const demand = rank!==null && market.volume && absolute(market.volume.min)===absolute(market.volume.max)
    ? rank+absolute(market.volume.min) : null;
  const density = divideRange(market.volume,market.count);
  const competition = market.sample?.category ? relativeScore(density,
    peers.map(p=>divideRange(p.volume,p.count??null)),model.weights.competition) : null;
  const median = ads?.prices?.median;
  const priceScore = median && ads.comparable>=model.minPrices
    ? Math.round(model.weights.price*(1-fraction(Math.abs(price/median-1),0.5))) : null;
  const scores = {profit,demand,competition,price:priceScore};
  const assessed = scoreKeys.filter(k=>scores[k]!==null);
  const earned = assessed.reduce((sum,k)=>sum+(scores[k]??0),0);
  const possible = assessed.reduce((sum,k)=>sum+model.weights[k],0);
  return {scores,earned,possible,total:assessed.length===scoreKeys.length?earned:null};
}

export function brandOpportunity(market:Market,demand:number|null) {
  const s = market.sample;
  const perBrand = divideRange(market.volume,s?.brands??null);
  const share = s && market.count && s.brands ? s.brands/market.count : null;
  let verdict='데이터 부족으로 판단 보류';
  let action='상위 상품에서 실제 브랜드 표기를 추가로 확인하세요.';
  if (s && s.unique>=model.minProducts && s.coverage!==null && s.coverage>=model.minCoverage &&
      s.concentration!==null && perBrand && share!==null) {
    if (s.concentration>=model.highConcentration) {
      verdict='브랜드 집중 경쟁 시장';
      action=s.top[0].name+'의 반복 노출 상품과 구별되는 기능을 점검하세요.';
    } else if (demand!==null && demand>=10 && s.brands<=3 && perBrand.min>0) {
      verdict='브랜드 차별화 기회 검토';
      action='검색 수요에 비해 관측 브랜드가 적습니다. 고객이 원하는 차별점을 소량 판매로 검증하세요.';
    } else {
      verdict='기존 경쟁 브랜드 분석 필요';
      action='상위 브랜드의 구성과 후기를 비교해 내 상품의 강점을 정리하세요.';
    }
  }
  return {perBrand,share,verdict,action};
}

export function sellingDecision(ad:Economics,total:number|null) {
  if (ad.unit<=0) return {verdict:'수익 구조 개선 우선',
    reason:'광고 전에도 개당 이익이 남지 않습니다. 판매가와 원가부터 조정하세요.'};
  if (ad.paidUnit<=0 || ad.result.totalProfit<=0) return {verdict:'조건 개선 후 판매 검토',
    reason:ad.paidUnit<=0 ? '광고로 판매하면 이익이 남지 않습니다. 주문당 광고비를 낮춰야 합니다.' :
      '설정한 광고비가 전량 판매 이익 이상입니다. 집행 규모를 낮춰 보세요.'};
  if (ad.remaining<0) return {verdict:'조건 개선 후 판매 검토',
    reason:'매입·고정비와 설정한 광고비가 초기 예산을 초과합니다.'};
  if (total===null) return {verdict:'시장 데이터 추가 확인 필요',
    reason:'광고비를 반영해도 개당 이익이 남습니다. 미평가된 시장 조건을 확인하세요.'};
  if (total<model.reviewScore) return {verdict:'조건 개선 후 판매 검토',
    reason:'이익은 남지만 종합 점수가 검토 기준에 못 미칩니다. 낮은 점수의 항목부터 확인하세요.'};
  return {verdict:'판매 검토 가능',reason:'비교 조건에서 이익이 남고 시장 평가 기준을 충족합니다. 소량 판매로 실제 수요를 확인하세요.'};
}

export function analyzeOpportunity(input:MarketingPlanInput,scenario:Scenario,market:Market,ads:Prices) {
  const ad = adEconomics(input,scenario);
  if (!ad) throw Error('광고 가정을 확인하세요.');
  const score = scoreOpportunity(ad,market,ads,input.price);
  const brand = brandOpportunity(market,score.scores.demand);
  const decision = sellingDecision(ad,score.total);
  const avg = ads?.prices?.average;
  const marketAction = !market.volume ? '상품 종류를 나타내는 대표 키워드로 다시 조회하세요.'
    : !market.count ? '쇼핑 검색 상품 수를 확인한 뒤 공급 밀도를 비교하세요.'
    : score.scores.price===null ? '동급 상품의 실제 광고 표시가를 추가로 확인하세요.'
    : avg && input.price>avg ? '평균보다 비싼 이유를 상품 구성과 기능으로 설명하세요.'
    : '가격을 더 낮추기 전에 개당 이익을 확보할 수 있는지 확인하세요.';
  const sources = {demand:'네이버 검색광고 키워드 도구',shopping:'네이버 쇼핑 일반 검색',input:'입력한 판매 조건',simulation:ad.source};
  return {version:model.version,weights:model.weights,sources,...score,...decision,ad,market,ads,brand,marketAction,
    density:divideRange(market.volume,market.count)};
}
export type Opportunity = ReturnType<typeof analyzeOpportunity>;
