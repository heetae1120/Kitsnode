// Development-only synthetic data. No credentials, network, database or files.
export const DEMO_NOW=Date.parse('2026-11-23T03:00:00Z');
export const identity=Object.freeze({actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'});
export const connectionId='33333333-3333-4333-8333-333333333333',productId='nad-synthetic-demo';
export const scenarios=Object.freeze({growth:'7일 정상 증가',zero_clicks:'클릭 0',zero_conversions:'전환 0',partial:'일부 날짜 누락',no_data:'자료 없음 · 일별·시간별',retry:'실패 후 재시도',custom:'CSV 임의값'});
export const hourlyScenarios=Object.freeze({complete:'24시간 전체 관측',partial:'일부 시간 누락',zero:'관측값 0',none:'시간 자료 없음',custom:'시간별 CSV 임의값'});
const DAY=86400000,fields=['impressions','clicks','cost','conversions','conversionRevenue'];
const validDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const ratio=(a,b,m=1)=>a===null||b===null||b<=0?null:a/b*m;
const calculated=x=>({...x,ctr:ratio(x.clicks,x.impressions,100),cpc:ratio(x.cost,x.clicks),cvr:ratio(x.conversions,x.clicks,100),cpa:ratio(x.cost,x.conversions),roas:ratio(x.conversionRevenue,x.cost,100)});
export const defaultCsv='날짜,노출,클릭,광고비,전체전환,전환매출\n'+Array.from({length:7},(_,i)=>`2026-11-${17+i},${10000+i*2000},${150+i*25},${(150+i*25)*400},${4+i},${(4+i)*38000}`).join('\n');
function hourlyValues(date,hour){const seed=Math.floor(Date.parse(date)/DAY)%31;return {cost:100+(seed*43+hour*137)%2000,purchaseRevenue:hour%5===0?(seed+hour%7+1)*200:0};}
export const defaultHourlyCsv='날짜,시간,광고비,구매전환매출\n'+Array.from({length:7},(_,i)=>Array.from({length:24},(_,hour)=>{const date=`2026-11-${17+i}`,v=hourlyValues(date,hour);return `${date},${hour},${v.cost},${v.purchaseRevenue}`;}).join('\n')).join('\n');
function numericCell(x,integer=false){if(x===''||x==='-')return null;if(!/^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(x))throw Error('숫자는 쉼표 없이 0 이상으로 입력해 주세요.');const value=Number(x);if(!Number.isFinite(value)||value>1e12||integer&&!Number.isSafeInteger(value))throw Error('노출·클릭·전체 전환·시간은 정수이며 각 값은 1조 이하여야 합니다.');return value;}
export function parseCsv(csv){
 if(typeof csv!=='string'||new TextEncoder().encode(csv).length>8192)throw Error('CSV는 8KB 이내로 입력해 주세요.');
 const lines=csv.trim().split(/\r?\n/);if(lines.shift()?.trim()!=='날짜,노출,클릭,광고비,전체전환,전환매출'||lines.length<1||lines.length>7)throw Error('CSV 첫 줄과 최대 7개 날짜를 확인해 주세요.');
 const rows=new Map();
 for(const line of lines){const cells=line.split(',').map(x=>x.trim()),date=cells.shift();if(cells.length!==5||!validDate(date)||rows.has(date))throw Error('CSV 날짜·열 개수·중복 날짜를 확인해 주세요.');
  const values=cells.map((x,i)=>numericCell(x,[0,1,3].includes(i)));
  rows.set(date,Object.fromEntries(fields.map((key,i)=>[key,values[i]])));
 }
 return rows;
}
export function parseHourlyCsv(csv){
 if(typeof csv!=='string'||new TextEncoder().encode(csv).length>8192)throw Error('시간별 CSV는 8KB 이내로 입력해 주세요.');
 const lines=csv.trim().split(/\r?\n/);if(lines.shift()?.trim()!=='날짜,시간,광고비,구매전환매출'||lines.length<1||lines.length>168)throw Error('시간별 CSV 첫 줄과 최대 168개 시간 행을 확인해 주세요.');
 const rows=new Map();
 for(const line of lines){const cells=line.split(',').map(x=>x.trim());if(cells.length!==4||!validDate(cells[0])||!/^\d{1,2}$/.test(cells[1])||Number(cells[1])>23)throw Error('시간별 CSV의 날짜·0~23시·열 개수를 확인해 주세요.');
  const date=cells[0],hour=Number(cells[1]),key=`${date}:${hour}`;if(rows.has(key))throw Error('동일한 날짜·시간을 중복 입력할 수 없습니다.');
  rows.set(key,{date,hour,cost:numericCell(cells[2]),purchaseRevenue:numericCell(cells[3])});
 }
 return rows;
}
export function canonicalCsv(csv){return '날짜,노출,클릭,광고비,전체전환,전환매출\n'+[...parseCsv(csv)].map(([date,row])=>[date,...fields.map(key=>row[key]===null?'-':String(row[key]))].join(',')).join('\n');}
export function canonicalHourlyCsv(csv){return '날짜,시간,광고비,구매전환매출\n'+[...parseHourlyCsv(csv).values()].map(row=>[row.date,row.hour,...['cost','purchaseRevenue'].map(key=>row[key]===null?'-':String(row[key]))].join(',')).join('\n');}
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
export async function makeSyntheticPreview({scenario='growth',csv=defaultCsv,hourlyScenario='none',hourlyCsv=defaultHourlyCsv,since='2026-11-17',until='2026-11-23',hash}={}){
 if(!Object.hasOwn(scenarios,scenario)||!Object.hasOwn(hourlyScenarios,hourlyScenario)||!validDate(since)||!validDate(until)||typeof hash!=='function')throw Error('데모 시나리오와 날짜를 확인해 주세요.');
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
 const customHours=hourlyScenario==='custom'?parseHourlyCsv(hourlyCsv):null;
 const slots=dates.flatMap(date=>Array.from({length:24},(_,hour)=>{let values=hourlyScenario==='none'||hourlyScenario==='partial'&&hour%6===0?null:hourlyScenario==='zero'?{cost:0,purchaseRevenue:0}:hourlyValues(date,hour);if(customHours)values=customHours.get(`${date}:${hour}`)??null;else if(values&&scenario==='zero_clicks')values={cost:0,purchaseRevenue:0};else if(values&&scenario==='zero_conversions')values={...values,purchaseRevenue:0};if(scenario==='no_data')values=null;const observed=!!values&&(values.cost!==null||values.purchaseRevenue!==null),cost=observed?values.cost:null,purchaseRevenue=observed?values.purchaseRevenue:null;return {date,hour,observed,cost,purchaseRevenue,roas:ratio(purchaseRevenue,cost,100)};}));
 // Built-in complete fixtures start with independent hourly values and add
 // their costs upward. Never split daily totals into invented hourly data.
 if(scenario!=='custom'&&hourlyScenario==='complete')for(const row of rows){const hours=slots.filter(slot=>slot.date===row.date);if(row.status==='observed'&&hours.every(slot=>slot.observed&&slot.cost!==null))Object.assign(row,calculated({...row,cost:hours.reduce((sum,slot)=>sum+slot.cost,0)}));}
 const summarize=values=>{const sum=key=>values.some(row=>row[key]===null)?null:values.reduce((n,row)=>n+row[key],0),cost=sum('cost'),purchaseRevenue=sum('purchaseRevenue');return {expectedHours:values.length,observedHours:values.filter(row=>row.observed).length,cost,purchaseRevenue,roas:ratio(purchaseRevenue,cost,100)};};
 const total=summarize(slots),sources=dates.map(date=>({date,status:slots.some(row=>row.date===date&&row.observed)?'observed':'no_data',observedAtMs:DEMO_NOW,source:'naver_searchad_stats',currency:'KRW',vatIncluded:true,coverage:'unverified',dataThroughMs:null,sourceTimes:{compTm:null,cycleBaseTm:null}}));
 const material={version:1,scope:{connectionId,productId,accountSuffix:'0000',bindingFingerprint:'a'.repeat(64)},generatedAtMs:DEMO_NOW,metrics:{since,until,timezone:'Asia/Seoul',slots,total,byHour:Array.from({length:24},(_,hour)=>({hour,...summarize(slots.filter(row=>row.hour===hour))}))},sources,budgetEligible:false,coverage:'unverified',delivery:'manual_review',warnings:['provider_data_may_change','missing_values_are_unknown','purchase_revenue_requires_explicit_purchase_fields','history_available_since_collection_only'],daily:daily(rows)};
 const reportId=await hash(JSON.stringify(material));
 return {status:'ready',...identity,connectionId,productId,reportId,reportStatus:total.observedHours===0?'no_data':total.observedHours<total.expectedHours?'partial':'observed',report:{...material,id:reportId}};
}
