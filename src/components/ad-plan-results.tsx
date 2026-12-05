'use client';
import {useEffect,useId,useState} from 'react';
import Link from 'next/link';
import {simulateAds,type AdPlan} from '@/lib/ad-simulation';
import {formatRange,rowVolume,type KeywordRow} from '@/lib/naver-keywords';
import type {AdDiagnosis} from './ad-diagnosis-check';
import './ad-plan-results.css';

export type AdAssumptions={selected:string;override:string|null;rates:string[];share:string;units:string};
export type KeywordOption={keyword:string;row?:KeywordRow;cpc?:number;source?:string};
const number=(v:number|null,unit='')=>v===null?'해당 없음':v.toLocaleString('ko-KR',{maximumFractionDigits:2})+unit;
const metrics=[
 ['clicks','필요 클릭','회'],['unitCost','상품당 광고비','원'],['spend','전체 광고비','원'],
 ['unitProfit','광고 판매 1개당 공헌이익','원'],['totalProfit','전체 예상 이익','원'],['roas','예상 ROAS','%'],
] as const;

export function AdPlanResults({diagnosis,options}:{diagnosis:AdDiagnosis;options:KeywordOption[]}){
 const id=useId();
 const cache=diagnosis.assumptions;
 const cacheKey=JSON.stringify([diagnosis.name,diagnosis.price,diagnosis.quantity,diagnosis.profit,options[0].keyword]);
 const saved=cache.get(cacheKey);
 const [selected,setSelected]=useState(saved?.selected??'');
 const option=options.find(item=>item.keyword===selected)??options[0];
 const [override,setOverride]=useState<string|null>(saved?.override??null);
 const [rates,setRates]=useState(saved?.rates??['1','2','3']);
 const [share,setShare]=useState(saved?.share??'50');
 const [units,setUnits]=useState(saved?.units??'1');
 useEffect(()=>{cache.set(cacheKey,{selected,override,rates,share,units});},[cache,cacheKey,selected,override,rates,share,units]);
 const cpc=override??String(option.cpc??'');
 const plan:AdPlan={price:diagnosis.price,quantity:diagnosis.quantity,months:diagnosis.months,
  contribution:diagnosis.contribution??NaN,profit:diagnosis.profit};
 const scenarios=rates.map(rate=>simulateAds(plan,Number(cpc),Number(rate),share===''?NaN:Number(share),Number(units)));
 const base=scenarios[1];
 const demand=option.row?rowVolume(option.row,'all'):null;
 const budget=diagnosis.cashRoom;
 const verdict=plan.contribution<=0||plan.profit<0?'상품 원가와 판매가, 추가 비용을 먼저 점검하세요.'
  :!base?'판단을 위한 정보가 부족합니다. 판매 조건과 광고 입력값을 확인하세요.'
  :base.sales===0?'광고 기여 비중이 0%입니다. 자연 유입 판매 계획을 점검하세요.'
  :!demand||budget===undefined?'판단을 위한 정보가 부족합니다. '+(!demand?'검색 수요를 다시 조회하세요.':'광고 가용 예산을 확인하세요.')
  :base.unitProfit<=0||base.totalProfit<=0||base.spend>budget||base.clicks>demand.max*plan.months?'광고 조건 추가 점검이 필요합니다. 클릭 비용, 전환율과 예산을 조정해 보세요.'
  :'광고 테스트를 검토할 수 있습니다. 소규모로 실제 수요와 전환율을 확인하세요.';
 return <section className="ds-ad-diagnosis ds-ad-estimate ad-plan" aria-label="광고 시뮬레이션">
  <label>분석 키워드<select aria-label="분석 키워드" value={option.keyword} onChange={e=>{setSelected(e.target.value);setOverride(null);}}>{options.map(item=><option key={item.keyword}>{item.keyword}</option>)}</select></label>
  {option.row?<p>월 검색량 · PC {formatRange(rowVolume(option.row,'pc'))}회 · 모바일 {formatRange(rowVolume(option.row,'mobile'))}회 · 합계 {formatRange(demand)}회 · 경쟁 {option.row.competition||'미확인'}</p>:<p>검색 수요 미확인</p>}
  <small>월 검색 수는 실제 광고 노출이나 방문자 수와 다를 수 있습니다.</small>
  <a href={'#'+id+'-inputs'}>예상 광고비 계산하기 →</a>
  <h3 id={id+'-inputs'} tabIndex={-1}>고객을 한 명 데려오는 비용,<br/>상품 하나를 판매하는 비용.</h3>
  <p>아래 수치는 광고 집행을 검토하기 위한 가정입니다.</p>
  <div className="ad-fields">
   <label>클릭당 비용 (원)<input id={id+'-cpc'} type="number" min="0" value={cpc} onChange={e=>setOverride(e.target.value)}/></label>
   <label>기준 전환율 (%)<input type="number" min="0" max="100" step="any" value={rates[1]} onChange={e=>setRates([rates[0],e.target.value,rates[2]])}/></label>
   <label>광고 기여 비중 (%)<input type="number" min="0" max="100" value={share} onChange={e=>setShare(e.target.value)}/></label>
   <label>주문당 평균 구매 수량<input type="number" min="1" step="any" value={units} onChange={e=>setUnits(e.target.value)}/></label>
  </div>
  <small>{override!==null?'직접 입력한 CPC':option.source??'확인한 CPC를 입력하세요.'}</small>
  {override!==null&&option.cpc!==undefined&&<button className="mp-secondary" onClick={()=>setOverride(null)}>참고 비용 다시 적용</button>}
  <div className="ad-results">
  {base&&<>
   <h3>{plan.months}개월 동안 {number(plan.quantity,'개')} 판매</h3>
   <p>광고 기여 {number(base.sales,'개')} · 클릭 {number(base.clicks,'회')} → 방문 → 주문 {number(base.orders,'건')}</p>
   <p><strong>예상 광고비 {number(base.spend,'원')}</strong> · 하루 평균 {number(base.daily,'원')}</p>
   <small>클릭 이후 방문 이탈은 별도로 반영하지 않았습니다.</small>
   <a href={'#'+id+'-profit'}>광고 수익성 확인하기 →</a>
   <h3 id={id+'-profit'} tabIndex={-1}>판매량이 늘어나도,<br/>이익이 남아야 합니다.</h3>
   <figure className="ad-profit-plot"><figcaption>광고 후 전체 예상 이익<strong>{number(base.totalProfit,'원')}</strong></figcaption>
    {[['광고 전',plan.profit],['광고 후',base.totalProfit]] .map(([label,v])=>{
     const value=Number(v);
     const width=50*Math.abs(value)/Math.max(1,Math.abs(plan.profit),Math.abs(base.totalProfit));
     return <div key={label}><span>{label} · {number(value,'원')}</span><div className="ad-profit-axis"><i style={{left:(value<0?50-width:50)+'%',width:width+'%'}} data-loss={value<0}/></div></div>;
    })}
   </figure>
   <h4>어디까지 광고비를 사용할 수 있을까요?</h4>
   {base.breakCpc!==null&&<div><p>현재 CPC {number(Number(cpc),'원')} · 손익분기 {number(base.breakCpc,'원')} · {Number(cpc)>base.breakCpc?'한도 초과':'한도 이내'}</p><meter aria-label="현재 CPC 대비 손익분기 한도" min={0} max={Math.max(Number(cpc),base.breakCpc)} value={Number(cpc)} high={base.breakCpc} optimum={0}/></div>}
   <details className="ad-breakdown"><summary>광고비와 손익 계산 상세 보기</summary><dl>{([
    ['예상 광고비',base.spend,'원'],['일평균 광고비',base.daily,'원'],['주문당 광고비',base.cpa,'원'],
    ['광고 판매 상품당 광고비',base.unitCost,'원'],['주문당 허용 광고비',Math.max(0,plan.contribution)*Number(units),'원'],['상품당 광고 전 공헌이익',plan.contribution,'원'],['광고 판매 1개당 공헌이익',base.unitProfit,'원'],
    ['광고 전 전체 이익',plan.profit,'원'],['광고 후 전체 이익',base.totalProfit,'원'],
    ['예상 광고 매출',base.revenue,'원'],['예상 ROAS',base.roas,'%'],['손익분기 CPC',base.breakCpc,'원'],['손익분기 ROAS',base.breakRoas,'%'],
    ['가용 예산 (총예산 − 총 판매 비용)',budget===undefined?null:Math.max(0,budget),'원'],
   ] as const).map(([label,value,unit])=><div key={label}><dt>{label}</dt><dd>{number(value,unit)}</dd></div>)}</dl></details>
   <p>손익분기는 변동비 차감 후 공헌이익 기준입니다. 전체 이익에는 제작비와 인증비를 한 번 반영했습니다.</p>
  </>}
  <h3>같은 상품, 달라지는 판매 결과.</h3>
  <div className="ad-compare" role="region" aria-label="전환율 시나리오 비교" tabIndex={0}><table>
   <thead><tr><th>전환율 가정</th>{['보수적','기준','개선'].map((label,i)=><th key={label}><label>{label} (%)<input type="number" min="0" max="100" step="any" value={rates[i]} onChange={e=>setRates(rates.map((v,j)=>j===i?e.target.value:v))}/></label></th>)}</tr></thead>
   <tbody>{metrics.map(([key,label,unit])=><tr key={key}><th>{label}</th>{scenarios.map((r,i)=><td key={i}>{r?number(r[key],unit):'조건 확인'}</td>)}</tr>)}</tbody>
  </table></div>
  <a href={'#'+id+'-final'}>최종 진단 결과 보기 →</a>
  <h3 id={id+'-final'} tabIndex={-1}>당신의 상품,<br/>이제 판매를 시작해도 될까요?</h3>
  <p role="status"><strong>{verdict}</strong></p>
  <p>{diagnosis.name} · {option.keyword} · {plan.months}개월 · {number(plan.quantity,'개')}{base&&' · 광고 후 전체 예상 이익 '+number(base.totalProfit,'원')}</p>
  <Link className="mp-primary" href="/tools/consultation/">내 상품의 성장 전략 상담하기 →</Link>
  <button className="mp-secondary" onClick={()=>document.getElementById(id+'-cpc')?.focus()}>광고 조건 다시 분석하기</button>
  <button className="mp-secondary" onClick={diagnosis.edit}>판매 조건 다시 설정하기</button>
  </div>
 </section>;
}
