import type {DiagnosisDocument} from './diagnosis-document';
import type {MarketingPlanInput} from './marketing-plan';
import type {budgetOutcome} from './ad-simulation';
import {reorderSchedule,reorderTimeline} from './reorder-timeline';
import {dateAfter} from './reorder-calendar';

export type Dates={start?:string;lead?:string;reorder?:string};
export type Evidence={
 finance?:import('./starter-finance').Finance;
 financeAd?:import('./starter-opportunity').Scenario;
 entry?:import('./starter-entry').Entry;
 opportunity?:import('./starter-opportunity').Opportunity;
 market?:{term:string;volume:string|null;date:string};
 ad?:{cpc:number;rate:number;units:number;share?:number;remaining:number;result:NonNullable<ReturnType<typeof budgetOutcome>>};
};
export type Chapter={title:string;headline:string;items:[string,string][];note:string;bars?:[string,number][]};
export type Snapshot=Evidence&{logic:1;input:MarketingPlanInput;dates:Dates;platform:string;examples:string[];chapters:Chapter[]};
export const num=(v:number)=>v.toLocaleString('ko-KR',{maximumFractionDigits:2});
export const won=(v:number)=>num(Math.round(v))+'원';
export const day=(iso:string)=>new Date(iso).toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'});
export function completeReport(base:Omit<DiagnosisDocument,'version'|'id'|'createdAt'>,input:MarketingPlanInput,dates:Dates,platform:string,examples:string[],evidence:Evidence={}):DiagnosisDocument{
 const createdAt=new Date().toISOString();
 const {quantity:q,months:m,sales,costs,margin,profit}=base;
 const {ad,market}=evidence;
 const start=dates.start??day(createdAt),lead=dates.lead??'14';
 const plan=lead!==''&&Number.isInteger(+lead)&&+lead>=0&&+lead<=3650?reorderTimeline(q,m,+lead):null;
 const order=dates.reorder??(plan?dateAfter(start,plan.recommendedDay):null)??'';
 const schedule=plan?reorderSchedule(plan,start,order,+lead):null;
 const daily=m>0?num(q/(30*m)):'미설정',unit=won(margin);
 const status=profit<0?'비용 구조 점검 필요':profit>0?'이익 발생':'손익분기';
 const legacy=!evidence.finance&&!evidence.entry;
 const adLoss=ad&&ad.result.spend>0&&ad.result.paidProfit<0;
 const free=input.available-input.cost*q-input.fixed-input.certification;
 const priorities=legacy?[
  profit<=0&&'판매가와 비용 구조 재검토',
  (ad?.remaining??free)<0&&'준비 자금 부족액 확인',
  adLoss&&'광고 판매 손실 및 주문당 비용 점검',
  m>0&&(!schedule?.arrival||schedule.risk==='risk')&&'입고 시점과 품절 위험 확인',
  examples.length>0&&'참고값을 실제 견적으로 확인',
  !market?.volume&&'대표 검색어 수요 확인',
  '목표 판매 속도와 실제 주문 비교','별도 운영자금 확보 여부 확인'
 ].filter(Boolean).slice(0,3):[];
 const chapters:Chapter[]=[
 {title:'상품을 판매하면, 얼마가 남을까요?',headline:'전량 판매 시 예상 이익 · '+won(profit),
 items:[['총매출',won(sales)],['총비용',won(costs)],['예상 이익률',num(profit/sales*100)+'%'],['개당 판매가',won(input.price)],['개당 총비용',won(costs/q)],['개당 이익',unit]],
 bars:profit>=0?[['비용',costs],['이익',profit]]:[['매출',sales],['비용',costs],['손실',profit]],
 note:profit<0?'판매에 따른 손실이 예상됩니다. 판매가와 비용 구조를 다시 확인해 보세요.':'현재 조건에서 개당 '+unit+'의 이익을 예상합니다.'},
 m<=0?{title:'재고 일정과 판매 계획',headline:'판매 기간 미설정',items:[],note:'목표 기간을 입력하면 판매 계획과 재발주 일정을 계산합니다.'}:
 {title:'목표 기간 동안 얼마나 팔아야 할까요?',headline:m+'개월 동안 '+num(q)+'개 판매',
 items:[['하루 평균',daily+'개'],['월평균',num(q/m)+'개'],['판매 시작',start||'미확인'],['재고 소진',schedule?.depletion??'미확인'],['재발주 예정',schedule?.arrival?order:'미확인'],['입고 소요',plan?lead+'일':'미확인']],
 bars:[1,2,3,4].map(i=>{const d=Math.round(m*30*i/4);return [d+'일',Math.round(q*d/(m*30))]}),
 note:'하루 평균 '+daily+'개를 판매해야 합니다. 1개월을 30일로 균등 배분한 누적 목표입니다.'},
 ];
 if(legacy)chapters.push(
 {title:'내 상품을 찾는 검색 수요는 얼마나 될까요?',headline:market?.volume?market.volume+'회':market?'검색량 미확인':'시장 수요 분석 미진행',
 items:market?[['상품명',base.name],['선택 검색어',market.term],['네이버 검색광고 조회일',market.date||'미확인']]:[],
 note:market?.volume?'최근 30일 검색 횟수입니다. 시장 관심도를 보여주며 실제 구매 수요와 다를 수 있습니다.':'검색량으로 시장 관심도를 확인하지 못했습니다.'},
 {title:'광고비를 반영하면 얼마나 달라질까요?',headline:!ad?'광고비 분석 미진행':ad.result.spend?'광고비 반영 후 '+won(ad.result.totalProfit):'광고 미집행 조건',
 items:ad?[['설정 광고비',won(ad.result.spend)],['예상 클릭',num(ad.result.clicks)+'회'],['예상 주문',num(ad.result.orders)+'건'],['광고 매출',won(ad.result.revenue)],['광고 판매 공헌이익',won(ad.result.paidProfit)],['추정 잔여 예산',won(ad.remaining)]]:[],
 bars:ad?.result.spend?[['차감 전',profit],['광고비',-ad.result.spend],['차감 후',ad.result.totalProfit]]:undefined,
 note:ad?'클릭당 '+won(ad.cpc)+' · 전환율 '+num(ad.rate)+'% · 주문당 '+num(ad.units)+'개 가정. 동일 판매량 기준이며 운영자금은 별도입니다.'+(ad.result.excess?' 광고 매출은 재고 한도까지 반영했습니다.':''):'광고비를 차감하지 않았습니다.'},
 {title:'판매 전 확인해야 할 사항.',headline:status,items:[['상품 수익성','개당 '+unit+' · 고정비 포함'],['판매 목표',m>0?'하루 평균 '+daily+'개':'기간 미설정'],['시장 수요',market?.volume?'검색량 확인 · 구매 가능성 별도 점검':'추가 정보 필요'],['광고비 및 예산',ad?'주문당 광고비 '+(ad.result.cpa===null?'미확인':won(ad.result.cpa))+' / 주문당 공헌이익 '+won((base.contribution??margin)*ad.units)+' · 잔여 '+won(ad.remaining):'분석 미진행 · 추정 가용 '+won(free)]],
 note:'우선 점검 · '+priorities.join(' / ')}
 );
 return {...base,version:1,id:crypto.randomUUID(),createdAt,starter:{logic:1,input,dates:m>0?{...dates,start,lead}:dates,platform,examples,...evidence,chapters}};
}
