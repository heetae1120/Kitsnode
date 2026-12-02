// Development-only synthetic data. No credentials, network, database or files.
export const DEMO_NOW=Date.parse('2026-11-23T03:00:00Z');
export const identity=Object.freeze({actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'});
export const connectionId='33333333-3333-4333-8333-333333333333',productId='nad-synthetic-demo';
export const scenarios=Object.freeze({growth:'7일 정상 증가',zero_clicks:'클릭 0',zero_conversions:'전환 0',partial:'일부 날짜 누락',no_data:'자료 없음',retry:'실패 후 재시도',custom:'CSV 임의값'});
const DAY=86400000,fields=['impressions','clicks','cost','conversions','conversionRevenue'];
const validDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const ratio=(a,b,m=1)=>a===null||b===null||b<=0?null:a/b*m;
const calculated=x=>({...x,ctr:ratio(x.clicks,x.impressions,100),cpc:ratio(x.cost,x.clicks),cvr:ratio(x.conversions,x.clicks,100),cpa:ratio(x.cost,x.conversions),roas:ratio(x.conversionRevenue,x.cost,100)});
export const defaultCsv='날짜,노출,클릭,광고비,전체전환,전환매출\n'+Array.from({length:7},(_,i)=>`2026-11-${17+i},${10000+i*2000},${150+i*25},${(150+i*25)*400},${4+i},${(4+i)*38000}`).join('\n');
export function parseCsv(csv){
 if(typeof csv!=='string'||new TextEncoder().encode(csv).length>8192)throw Error('CSV는 8KB 이내로 입력해 주세요.');
 const lines=csv.trim().split(/\r?\n/);if(lines.shift()?.trim()!=='날짜,노출,클릭,광고비,전체전환,전환매출'||lines.length<1||lines.length>7)throw Error('CSV 첫 줄과 최대 7개 날짜를 확인해 주세요.');
 const rows=new Map();
 for(const line of lines){const cells=line.split(',').map(x=>x.trim()),date=cells.shift();if(cells.length!==5||!validDate(date)||rows.has(date))throw Error('CSV 날짜·열 개수·중복 날짜를 확인해 주세요.');
  const values=cells.map((x,i)=>{if(x===''||x==='-')return null;if(!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(x))throw Error('숫자는 쉼표 없이 0 이상으로 입력해 주세요.');const v=Number(x);if(!Number.isFinite(v)||v>1e12||[0,1,3].includes(i)&&!Number.isSafeInteger(v))throw Error('노출·클릭·전체 전환은 정수이며 각 값은 1조 이하여야 합니다.');return v;});
  rows.set(date,Object.fromEntries(fields.map((key,i)=>[key,values[i]])));
 }
 return rows;
}
function daily(rows){
 const values=Object.fromEntries(fields.map(key=>[key,rows.some(r=>r.status!=='observed'||r[key]===null)?null:rows.reduce((s,r)=>s+r[key],0)]));
 const total=calculated({expectedDays:rows.length,observedDays:rows.filter(r=>r.status==='observed').length,...values}),feedback=[];
 if(total.observedDays<total.expectedDays)feedback.push('일부 날짜의 자료가 없어 기간 합계와 효율을 확정할 수 없습니다. 자료 없음은 0이 아닙니다.');
 if(total.clicks===0)feedback.push('조회 기간의 클릭이 0건입니다. 노출·소재·검색 수요를 먼저 확인하세요.');
 if(total.clicks>0&&total.conversions===0)feedback.push('클릭은 발생했지만 보고된 전체 전환은 0건입니다. 상품 페이지·가격·배송 조건과 전환 추적을 점검하세요.');
 if(total.conversions===null)feedback.push('전체 전환 자료가 확인되지 않아 전환율과 전환당 비용을 판단할 수 없습니다.');
 if(total.roas!==null)feedback.push('ROAS는 전체 전환 매출 기준입니다. 구매 매출과 구분하며 목표 ROAS·상품 마진을 확인한 뒤 효율을 판단하세요.');
 feedback.push('최근 7일 이전의 시간별 기록이 없으면 시간대별 성과를 복원하거나 입찰 시간대를 추천하지 않습니다.');
 return {source:'naver_searchad_stats',grain:'day',conversionScope:'all_conversions',currency:'KRW',vatIncluded:true,rows,total,feedback};
}
export async function makeSyntheticPreview({scenario='growth',csv=defaultCsv,since='2026-11-17',until='2026-11-23',hash}={}){
 if(!Object.hasOwn(scenarios,scenario)||!validDate(since)||!validDate(until)||typeof hash!=='function')throw Error('데모 시나리오와 날짜를 확인해 주세요.');
 const count=(Date.parse(until)-Date.parse(since))/DAY+1,today=new Date(DEMO_NOW+32400000).toISOString().slice(0,10),cutoff=new Date(Date.parse(today)-364*DAY).toISOString().slice(0,10);
 if(!Number.isInteger(count)||count<1||count>7||since<cutoff||until>today)throw Error('데모 기준일 이전 최근 365일 중 최대 7일을 선택해 주세요.');
 const custom=scenario==='custom'?parseCsv(csv):null,dates=Array.from({length:count},(_,i)=>new Date(Date.parse(since)+i*DAY).toISOString().slice(0,10));
 const rows=dates.map((date,i)=>{let status='observed',values={impressions:10000+i*2000,clicks:150+i*25,cost:(150+i*25)*400,conversions:4+i,conversionRevenue:(4+i)*38000};
  if(scenario==='zero_clicks')values={impressions:12000,clicks:0,cost:0,conversions:0,conversionRevenue:0};
  if(scenario==='zero_conversions')values={impressions:12000,clicks:150,cost:60000,conversions:0,conversionRevenue:0};
  if(scenario==='no_data')status='no_data';
  if(scenario==='partial'&&i===Math.floor(count/2))status='unavailable';
  if(custom){values=custom.get(date);if(!values)status='unavailable';else if(fields.every(k=>values[k]===null))status='no_data';}
  return calculated({date,status,observedAtMs:status==='unavailable'?null:DEMO_NOW,...Object.fromEntries(fields.map(k=>[k,status==='observed'?values[k]:null])),reason:status==='unavailable'?'unavailable':null});
 });
 const slots=dates.flatMap(date=>Array.from({length:24},(_,hour)=>({date,hour,observed:false,cost:null,purchaseRevenue:null,roas:null}))),empty=expectedHours=>({expectedHours,observedHours:0,cost:null,purchaseRevenue:null,roas:null});
 const material={version:1,scope:{connectionId,productId,accountSuffix:'0000',bindingFingerprint:'a'.repeat(64)},generatedAtMs:DEMO_NOW,metrics:{since,until,timezone:'Asia/Seoul',slots,total:empty(slots.length),byHour:Array.from({length:24},(_,hour)=>({hour,...empty(count)}))},sources:dates.map(date=>({date,status:'unavailable',reason:'history_not_collected'})),budgetEligible:false,coverage:'unverified',delivery:'manual_review',warnings:['provider_data_may_change','missing_values_are_unknown','purchase_revenue_requires_explicit_purchase_fields','history_available_since_collection_only'],daily:daily(rows)};
 const reportId=await hash(JSON.stringify(material));
 return {status:'ready',...identity,connectionId,productId,reportId,reportStatus:'partial',report:{...material,id:reportId}};
}
