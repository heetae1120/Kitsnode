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
 const lines=Array.from({length:5},(_,i)=>{const y=bottom-i*plotHeight/4;return `<line x1="${left}" y1="${y}" x2="${width-right}" y2="${y}" stroke="#e0e6ee"/><text x="${left-12}" y="${y+4}" text-anchor="end" fill="#50627b" font-size="12">${escape(format(max*i/4))}</text>`;}).join('');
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
function renderDailyCharts(daily){
 const rows=rowsOf(daily);
 return chart(rows,{title:'일별 광고비와 전체 전환 매출',unitLabel:'원',description:'두 지표는 동일한 원화 축을 사용합니다. 전체 전환 매출은 구매 이외 전환을 포함할 수 있습니다.',series:[{key:'cost',label:'광고비 · VAT 포함',color:'#295dd5'},{key:'conversionRevenue',label:'전체 전환 매출',color:'#168b79'}]})+
  chart(rows,{title:'일별 클릭률 (CTR)',unitLabel:'%',description:'광고비 그래프와 구분한 별도의 비율 축입니다.',series:[{key:'ctr',label:'CTR · 클릭수 ÷ 노출수',color:'#8354bf'}]});
}
module.exports={buildReportPresentation,renderDailyCharts};
