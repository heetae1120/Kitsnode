'use strict';
// Shared report presentation only. No transport, account authority, file access
// or bid decisions. Missing observations are never converted to zero.
const escape=x=>String(x).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const validNumber=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=Number.MAX_SAFE_INTEGER;
const numeric=x=>validNumber(x)?x:null;
const format=x=>x===null?'확인 불가':x.toLocaleString('ko-KR',{maximumFractionDigits:2});
const unit=(x,suffix)=>x===null?'확인 불가':format(x)+suffix;
function rowsOf(daily){
 if(!daily||daily.grain!=='day'||daily.conversionScope!=='all_conversions'||!Array.isArray(daily.rows)||daily.rows.length<1||daily.rows.length>7)throw Error('invalid_report_presentation');
 const seen=new Set();
 return daily.rows.map(row=>{
  if(!row||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||!Number.isFinite(Date.parse(row.date+'T00:00:00Z'))||new Date(row.date+'T00:00:00Z').toISOString().slice(0,10)!==row.date||seen.has(row.date)||!['observed','no_data','unavailable'].includes(row.status))throw Error('invalid_report_presentation');
  seen.add(row.date);return row;
 });
}
const observedValue=(row,key)=>row.status==='observed'?numeric(row[key]):null;
function observedSum(rows,key){
 const observed=rows.filter(row=>row.status==='observed');
 if(!observed.length||observed.some(row=>!validNumber(row[key])))return null;
 const value=observed.reduce((sum,row)=>sum+row[key],0);return numeric(value);
}
const ratio=(a,b,multiplier=1)=>a===null||b===null||b<=0?null:numeric(a/b*multiplier);
function buildReportPresentation(daily){
 const rows=rowsOf(daily),known=rows.filter(row=>row.status==='observed').length,complete=known===rows.length;
 const spend=observedSum(rows,'cost'),impressions=observedSum(rows,'impressions'),clicks=observedSum(rows,'clicks'),conversions=observedSum(rows,'conversions'),revenue=observedSum(rows,'conversionRevenue');
 const summary=[],feedback=[],limitations=['선택한 쇼핑 상품 1개의 실적이며 광고계정·캠페인 전체 합계가 아닙니다.','전체 전환 수·매출에는 구매 이외 행동이 포함될 수 있습니다. 구매 매출이나 순이익으로 해석하지 않습니다.','공급자 통계는 조회 시점 이후 지연 반영되거나 수정될 수 있습니다.'];
 if(known===0){summary.push(`${rows.length}일의 조회 기간에서 확인된 일별 실적이 없습니다. 광고가 없었거나 비용이 0원이었다는 뜻은 아닙니다.`);feedback.push('네이버 원본 보고서의 조회 대상과 날짜를 확인한 뒤 다시 조회해 주세요.');}
 else{
  const basis=complete?'보고 기간 전체':'자료가 확인된 '+known+'일의 부분 합계';
  summary.push(`${basis} 기준 광고비는 ${unit(spend,'원')}, 노출은 ${unit(impressions,'회')}, 클릭은 ${unit(clicks,'회')}입니다.`);
  summary.push(`같은 범위의 클릭률은 ${unit(ratio(clicks,impressions,100),'%')}, 평균 클릭당 비용은 ${unit(ratio(spend,clicks),'원')}입니다.`);
  if(conversions!==null||revenue!==null)summary.push(`보고된 전체 전환은 ${unit(conversions,'건')}, 전체 전환 매출은 ${unit(revenue,'원')}이며, 전체 전환 ROAS는 ${unit(ratio(revenue,spend,100),'%')}입니다.`);
  if(!complete)summary.unshift(`${rows.length}일 중 ${known}일의 자료만 확인됐습니다. 아래 부분 합계는 전체 기간 합계가 아니며, 나머지 날짜를 0으로 계산하지 않았습니다.`);
  if(clicks===0)feedback.push('확인된 자료의 클릭은 0회입니다. 노출 여부와 소재의 상품명·이미지, 검색 수요를 먼저 점검하세요.');
  if(clicks>0&&conversions===0)feedback.push('클릭 이후 보고된 전체 전환이 0건입니다. 상품 상세 페이지의 가격·배송·구매 흐름과 전환 집계 상태를 점검하세요.');
  if(conversions===null||revenue===null)feedback.push('전환 수 또는 전환 매출 자료가 부족합니다. 매출 성과나 수익성을 판단하기 전에 네이버 원본의 전환 지표와 집계 범위를 확인하세요.');
  else feedback.push('전체 전환 ROAS를 목표 ROAS·상품 마진과 함께 검토하세요. 목표와 원가가 확인되지 않아 수익성의 좋고 나쁨이나 입찰 인상 여부를 단정하지 않습니다.');
 }
 if(!complete)feedback.push('누락된 날짜의 원본 실적을 확인한 뒤 동일한 기간으로 다시 조회하면 기간 전체 비교가 더 정확해집니다.');
 feedback.push('다음 운영에서는 확인된 지표를 기준으로 상품 가격·소재·노출 조건을 검토하고, 변경 전후 같은 길이의 기간을 비교하세요. 이 보고서는 입찰을 자동 변경하지 않습니다.');
 return {summary,feedback,limitations};
}
function chart(rows,{title,unitLabel,series,description}){
 const width=900,height=310,left=88,right=28,top=28,bottom=216,plotWidth=width-left-right,plotHeight=bottom-top;
 const values=rows.flatMap(row=>series.map(item=>observedValue(row,item.key))).filter(x=>x!==null);
 const rawMax=values.length?Math.max(...values):0,max=rawMax>0?rawMax:1,step=plotWidth/rows.length,barWidth=Math.min(30,step/(series.length+1));
 const lines=Array.from({length:5},(_,i)=>{const y=bottom-i*plotHeight/4;return `<line x1="${left}" y1="${y}" x2="${width-right}" y2="${y}" stroke="#e0e6ee"/><text x="${left-12}" y="${y+4}" text-anchor="end" fill="#50627b" font-size="12">${escape(compactNumber(max*i/4))}</text>`;}).join('');
 const bars=rows.map((row,index)=>{
  const center=left+step*(index+0.5),start=center-series.length*barWidth/2;
  const marks=series.map((item,i)=>{
   const value=observedValue(row,item.key),x=start+i*barWidth,mid=x+barWidth/2;
   if(value===null)return `<g data-series="${item.key}" data-date="${escape(row.date)}" data-state="missing"><text x="${mid}" y="${bottom-8-i*15}" text-anchor="middle" fill="#67788c" font-size="11">미확인</text><title>${escape(row.date+' '+item.label+' 자료 확인 불가')}</title></g>`;
   const barHeight=value/max*plotHeight,y=bottom-barHeight;
   return `<g data-series="${item.key}" data-date="${escape(row.date)}" data-state="observed" data-value="${value}"><rect x="${x+2}" y="${y}" width="${Math.max(2,barWidth-4)}" height="${barHeight}" rx="3" fill="${item.color}"/><title>${escape(row.date+' '+item.label+' '+format(value)+unitLabel)}</title>${value===0?`<text x="${mid}" y="${bottom-8}" text-anchor="middle" fill="${item.color}" font-size="11">0</text>`:''}</g>`;
  }).join('');
  return marks+`<text x="${center}" y="${bottom+25}" text-anchor="middle" fill="#344761" font-size="12">${escape(row.date.slice(5))}</text>`;
 }).join('');
 const legend=series.map((item,i)=>`<g transform="translate(${left+i*280} ${bottom+49})"><rect width="12" height="12" rx="2" fill="${item.color}"/><text x="19" y="11" fill="#344761" font-size="12">${escape(item.label)}</text></g>`).join('');
 return `<figure class="advertiser-report-chart" style="margin:20px 0;padding:18px;border:1px solid #dce3ec;border-radius:12px;break-inside:avoid"><figcaption class="report-chart-title" style="font-weight:700;margin-bottom:10px">${escape(title)}</figcaption><p class="report-chart-description" style="font-size:12px;color:#53647a;margin:0 0 10px">${escape(description)} · 세로축: ${escape(unitLabel)}</p><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escape(title+'. '+description+'. 미확인은 0이 아닙니다.')}" viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;display:block;font-family:system-ui,sans-serif"><title>${escape(title)}</title><desc>${escape(description)}. 원본값이 없는 날은 막대를 그리지 않고 미확인으로 표시합니다.</desc>${lines}<text x="${left}" y="16" fill="#50627b" font-size="12">${escape(unitLabel)}</text>${bars}${legend}<text x="${left}" y="${height-20}" fill="#67788c" font-size="12">미확인은 0이 아닙니다. 확인된 0은 숫자 0으로 표시합니다.</text></svg></figure>`;
}
const metricDefinitions=[
 {key:'impressions',label:'노출수',unit:'회',definition:'광고가 노출된 횟수'},
 {key:'clicks',label:'클릭수',unit:'회',definition:'광고를 클릭한 횟수'},
 {key:'cost',label:'광고비',unit:'원',definition:'VAT 포함 공급자 응답 광고비'},
 {key:'conversions',label:'전체 전환 수',unit:'건',definition:'구매 외 행동을 포함할 수 있는 전체 전환 횟수'},
 {key:'conversionRevenue',label:'전체 전환 매출',unit:'원',definition:'전체 전환에 연결된 매출이며 구매 매출·순이익과 다름'},
 {key:'ctr',label:'클릭률 (CTR)',unit:'%',definition:'클릭수 ÷ 노출수 × 100',numerator:'clicks',denominator:'impressions',multiplier:100},
 {key:'cpc',label:'평균 클릭당 비용 (CPC)',unit:'원',definition:'광고비 ÷ 클릭수',numerator:'cost',denominator:'clicks'},
 {key:'cvr',label:'전체 전환율 (CVR)',unit:'%',definition:'전체 전환 수 ÷ 클릭수 × 100',numerator:'conversions',denominator:'clicks',multiplier:100},
 {key:'cpa',label:'전체 전환당 비용 (CPA)',unit:'원',definition:'광고비 ÷ 전체 전환 수',numerator:'cost',denominator:'conversions'},
 {key:'roas',label:'전체 전환 ROAS',unit:'%',definition:'전체 전환 매출 ÷ 광고비 × 100',numerator:'conversionRevenue',denominator:'cost',multiplier:100}
];
const safeSum=values=>values.length?numeric(values.reduce((sum,value)=>sum+value,0)):null;
function metricValue(row,metric){return row.status!=='observed'?null:metric.numerator?ratio(numeric(row[metric.numerator]),numeric(row[metric.denominator]),metric.multiplier??1):numeric(row[metric.key]);}
function insightsForRows(rows,definitions,labelFor,grain){
 return definitions.map(metric=>{
  const values=rows.map(row=>({row,value:metricValue(row,metric)})).filter(item=>item.value!==null);
  const pairs=rows.filter(row=>row.status==='observed'&&metric.numerator&&validNumber(row[metric.numerator])&&validNumber(row[metric.denominator]));
  const min=values.length?Math.min(...values.map(item=>item.value)):null,max=values.length?Math.max(...values.map(item=>item.value)):null;
  const mean=values.length?numeric(values.reduce((sum,item)=>sum+item.value/values.length,0)):null;
  const aggregate=metric.numerator?ratio(safeSum(pairs.map(row=>row[metric.numerator])),safeSum(pairs.map(row=>row[metric.denominator])),metric.multiplier??1):safeSum(values.map(item=>item.value));
  const minDates=values.filter(item=>item.value===min).map(item=>labelFor(item.row)),maxDates=values.filter(item=>item.value===max).map(item=>labelFor(item.row));
  const dateSummary=dates=>dates[0]+(dates.length>1?` 외 ${dates.length-1}개`:'');
  const finding=values.length?`최저 ${unit(min,metric.unit)}(${dateSummary(minDates)}), 최고 ${unit(max,metric.unit)}(${dateSummary(maxDates)}), 단순평균 ${unit(mean,metric.unit)}입니다.`:'유효한 값이 없어 최저·최고·평균을 비교할 수 없습니다.';
  const basis=metric.numerator?`기간 합산비율 ${unit(aggregate,metric.unit)}는 기초 분자·분모가 모두 확인된 ${pairs.length}${grain}의 합계로 계산합니다. 날짜별 비율의 단순평균과 기준이 다르며 분모가 0이면 확인 불가입니다.`:`관측 합계 ${unit(aggregate,metric.unit)}는 유효 자료의 합계이며 누락이 있으면 전체 기간 합계가 아닙니다.`;
  const explanation=`${metric.definition}. ${finding} 유효 ${values.length}/${rows.length}${grain}이며 0은 포함하고 결측은 제외합니다. ${basis}`;
  return {key:metric.key,label:metric.label,unit:metric.unit,min,max,mean,validCount:values.length,expectedCount:rows.length,aggregate,explanation,minDates,maxDates};
 });
}
function buildMetricInsights(daily){return insightsForRows(rowsOf(daily),metricDefinitions,row=>row.date,'일');}
function insightsTable(insights,grain='일',tableClass='report-metric-insights'){
 const dates=values=>values.length?values.slice(0,3).join(', ')+(values.length>3?` 외 ${values.length-3}개`:''):'유효 자료 없음';
 return `<div class="report-table-wrap"><table class="${tableClass}"><thead><tr><th>지표 · 단위</th><th>최저</th><th>최고</th><th>단순평균</th><th>유효 표본</th><th>관측 합계 / 기간 합산비율</th></tr></thead><tbody>${insights.map(item=>`<tr><th scope="row">${escape(item.label)} (${escape(item.unit)})</th><td>${format(item.min)}<small title="${escape(item.minDates.join(', '))}">${escape(dates(item.minDates))}</small></td><td>${format(item.max)}<small title="${escape(item.maxDates.join(', '))}">${escape(dates(item.maxDates))}</small></td><td>${format(item.mean)}</td><td>${item.validCount}/${item.expectedCount}${grain}</td><td>${format(item.aggregate)}</td></tr>`).join('')}</tbody></table></div><details class="report-metric-definitions"><summary>지표 정의·실적 해석·계산 기준</summary><ul>${insights.map(item=>`<li><strong>${escape(item.label)}</strong> — ${escape(item.explanation)}</li>`).join('')}</ul></details>`;
}
function renderMetricInsights(daily){return `<section class="report-insights"><h3>일별 지표의 최저·최고·평균</h3><p>단순평균은 유효한 날짜별 값을 같은 비중으로 평균합니다. 기간 합산비율은 원자료의 분자·분모 합계로 다시 계산합니다. 결측은 0으로 넣지 않습니다.</p>${insightsTable(buildMetricInsights(daily))}</section>`;}
const compactNumber=x=>x>=1000000000000?(x/1000000000000).toLocaleString('ko-KR',{maximumFractionDigits:1})+'조':x>=100000000?(x/100000000).toLocaleString('ko-KR',{maximumFractionDigits:1})+'억':x>=10000?(x/10000).toLocaleString('ko-KR',{maximumFractionDigits:1})+'만':format(x);
function lineChart(points,{title,unitLabel,color='#8354bf',compact=false}){
 const width=720,height=compact?164:210,left=70,right=18,top=22,bottom=compact?112:150,plotWidth=width-left-right,plotHeight=bottom-top;
 const known=points.map(point=>point.value).filter(value=>value!==null),peak=known.length?Math.max(...known):0,max=peak>0?peak:1;
 const x=i=>left+(points.length===1?plotWidth/2:i*plotWidth/(points.length-1)),y=value=>bottom-value/max*plotHeight;
 const grid=[0,.5,1].map(part=>`<path d="M${left} ${y(part*max).toFixed(1)}H${width-right}" stroke="#dfe6ee"/><text x="${left-8}" y="${(y(part*max)+4).toFixed(1)}" text-anchor="end" font-size="10" fill="#586c85">${escape(compactNumber(part*max))}</text>`).join('');
 const segments=[];let segment=[];for(let i=0;i<points.length;i++){if(points[i].value===null){if(segment.length)segments.push(segment);segment=[];}else segment.push(i);}if(segment.length)segments.push(segment);
 const paths=segments.filter(indices=>indices.length>1).map(indices=>`<path data-segment="${indices.join(',')}" d="${indices.map((index,i)=>(i?'L':'M')+x(index).toFixed(1)+' '+y(points[index].value).toFixed(1)).join('')}" fill="none" stroke="${color}" stroke-width="2"/>`).join('');
 const dots=points.map((point,i)=>point.value===null?'':`<circle${compact?'':` data-i="${i}"`} cx="${x(i).toFixed(1)}" cy="${y(point.value).toFixed(1)}" r="2.7" fill="${color}"/>`).join('');
 const labels=points.map((point,i)=>!compact||i%6===0||i===points.length-1?`<text x="${x(i).toFixed(1)}" y="${bottom+18}" text-anchor="middle" font-size="10" fill="#586c85">${escape(point.label)}</text>`:'').join('');
 const missing=points.length-known.length;
 return `<figure class="advertiser-report-chart report-line-chart${compact?' report-hourly-chart':''}"><figcaption class="report-chart-title">${escape(title)} · ${escape(unitLabel)}</figcaption><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escape(title)}. 단위 ${escape(unitLabel)}. 유효 ${known.length}/${points.length}, 결측 구간은 연결하지 않습니다." viewBox="0 0 ${width} ${height}" style="width:100%;height:auto"><g>${grid}${paths}${dots}${labels}<text x="${left}" y="14" font-size="10" fill="#586c85">${escape(unitLabel)}</text><text x="${left}" y="${height-9}" font-size="10" fill="#586c85">${known.length}/${points.length} 유효${missing?' · 미확인 '+missing+'구간 (선 끊김)':''}${!known.length?' · 자료 없음은 0이 아닙니다.':''}</text></g></svg></figure>`;
}
function renderDailyCharts(daily){
 const rows=rowsOf(daily);
 return chart(rows,{title:'일별 광고비와 전체 전환 매출',unitLabel:'원',description:'두 지표는 동일한 원화 축을 사용합니다. 전체 전환 매출은 구매 이외 전환을 포함할 수 있습니다.',series:[{key:'cost',label:'광고비 · VAT 포함',color:'#295dd5'},{key:'conversionRevenue',label:'전체 전환 매출',color:'#168b79'}]})+
 `<p class="report-chart-description">아래 선그래프는 별도의 비율 축 또는 횟수 축을 각각 사용합니다. 서로 다른 단위·규모를 섞지 않습니다. 미확인 구간의 선은 끊어 표시합니다.</p>`+['roas','ctr','cvr','impressions','clicks'].map(key=>{const metric=metricDefinitions.find(item=>item.key===key);return lineChart(rows.map(row=>({label:row.date.slice(5),value:metricValue(row,metric)})),{title:'일별 '+metric.label,unitLabel:metric.unit,color:key==='roas'?'#168b79':key==='impressions'?'#295dd5':key==='clicks'?'#ae6a11':'#8354bf'});}).join('');
}
function renderHourlyDay(slots,date,{selectedOnly=false}={}){
 if(!Array.isArray(slots)||slots.length>168||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)throw Error('invalid_report_presentation');
 const selected=new Map();for(const slot of slots){if(slot?.date!==date)continue;if(!Number.isInteger(slot.hour)||slot.hour<0||slot.hour>23||typeof slot.observed!=='boolean'||selected.has(slot.hour))throw Error('invalid_report_presentation');selected.set(slot.hour,slot);}
 const hours=selectedOnly?[...selected.keys()].sort((a,b)=>a-b):Array.from({length:24},(_,i)=>i);
 const rows=hours.map(hour=>{const slot=selected.get(hour);return {date,hour,status:slot?.observed?'observed':'no_data',cost:slot?.observed?numeric(slot.cost):null,purchaseRevenue:slot?.observed?numeric(slot.purchaseRevenue):null};});
 const definitions=[{key:'cost',label:'광고비',unit:'원',definition:'해당 시간의 VAT 포함 광고비'},{key:'purchaseRevenue',label:'구매 전환 매출',unit:'원',definition:'명시적 구매 전환 필드로 확인된 매출'},{key:'roas',label:'구매 ROAS',unit:'%',definition:'구매 전환 매출 ÷ 광고비 × 100',numerator:'purchaseRevenue',denominator:'cost',multiplier:100}];
 const insights=insightsForRows(rows,definitions,row=>String(row.hour).padStart(2,'0')+'시','시간');
 const charts=definitions.map(metric=>lineChart(rows.map(row=>({label:String(row.hour),value:metricValue(row,metric)})),{title:metric.label,unitLabel:metric.unit,color:metric.key==='cost'?'#295dd5':'#168b79',compact:true})).join('');
 return `<section class="report-hourly-day"><h4>${escape(date)} · 시간별 지표</h4><p>유효한 시간만 비교하며 미수집 시간은 0이 아닙니다. 전체 전환과 구매 전환 매출은 구분합니다.</p>${charts}${insightsTable(insights,'시간','hourly-statistics')}<div class="report-table-wrap"><table class="hourly-observations"><caption>${escape(date)} · ${selectedOnly?'예약 시간':'24시간 원본'}</caption><thead><tr><th>시간</th><th>관측</th><th>광고비(원)</th><th>구매 매출(원)</th><th>구매 ROAS(%)</th></tr></thead><tbody>${rows.map(row=>`<tr><td>${String(row.hour).padStart(2,'0')}시</td><td>${row.status==='observed'?'있음':'미확인'}</td><td>${format(row.cost)}</td><td>${format(row.purchaseRevenue)}</td><td>${format(ratio(row.purchaseRevenue,row.cost,100))}</td></tr>`).join('')}</tbody></table></div></section>`;
}
module.exports={buildReportPresentation,renderDailyCharts,buildMetricInsights,renderMetricInsights,renderHourlyDay};
