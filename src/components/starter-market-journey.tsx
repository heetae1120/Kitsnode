'use client';
import {useEffect,useRef,useState} from 'react';
import {budgetOutcome,simulateAds,type AdPlan} from '@/lib/ad-simulation';
import {inferProductCategory,matchKeywordCategory,normalizeKeyword} from '@/lib/keyword-budget';
import {productKeywordSeed,selectProductKeywords} from '@/lib/product-keywords';
import {formatRange,rowVolume,validateKeywordResponse,type KeywordRow} from '@/lib/naver-keywords';
import {KeywordBudgetReport} from './keyword-budget-report';

const fmt=(v:number)=>v.toLocaleString('ko-KR',{maximumFractionDigits:2});
const money=(v:number)=>Math.round(v).toLocaleString('ko-KR')+'원';
function costReference(term:string){
 const category=matchKeywordCategory(term)??inferProductCategory(term);
 const row=(category&&[category.main,...category.alternatives].find(r=>normalizeKeyword(r.keyword)===normalizeKeyword(term)))??category?.main;
 return row?{value:row.cpc,label:row.keyword+' 관련 광고 운영 기록 · 2026년 10월 · '+row.device+' · 부가세 포함'}:{value:300,label:'설명용 예시 · 이 검색어의 실제 클릭 비용 미확인'};
}

export function StarterMarketJourney({name,budget,plan,onBack,onFinish}:{name:string;budget:number;plan:AdPlan;onBack:()=>void;onFinish:()=>void}){
 const [screen,setScreen]=useState<'market'|'budget'>('market');
 const [draft,setDraft]=useState(name),[query,setQuery]=useState(name),[attempt,retry]=useState(0);
 const [rows,setRows]=useState<KeywordRow[]>([]),[term,setTerm]=useState(name),[notice,setNotice]=useState(''),[date,setDate]=useState('');
 const [detail,setDetail]=useState(false);
 const [cpc,setCpc]=useState<string|null>(null),[rate,setRate]=useState('2'),[units,setUnits]=useState('1');
 const [budgetInput,setBudgetInput]=useState('0'),[share,setShare]=useState('50'),[byShare,setByShare]=useState(false);
 const title=useRef<HTMLHeadingElement>(null);
 function move(next:'market'|'budget'){setScreen(next);requestAnimationFrame(()=>{title.current?.focus({preventScroll:true});title.current?.scrollIntoView({block:'start'});});}
 function select(keyword:string){setTerm(keyword);setCpc(null);}
 useEffect(()=>{
  let active=true;const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),12000);
  setRows([]);setDate('');setNotice('네이버 검색 수요를 확인하고 있습니다.');setTerm(query);setCpc(null);
  async function lookup(){
   try{
    const seed=productKeywordSeed(query);
    const url=new URL(process.env.NEXT_PUBLIC_KEYWORD_API_URL||'https://kitsnode.vercel.app/api/keywords');url.searchParams.set('keywords',seed);
    const response=await fetch(url,{signal:controller.signal,credentials:'omit',cache:'no-store'});
    if(!response.ok)throw Error();
    const data=validateKeywordResponse(await response.json());const related=selectProductKeywords(seed,data.keywords);
    if(!active)return;
    setRows(related);setDate(data.fetchedAt.slice(0,10));setTerm(related[0]?.keyword??query);
    setNotice(related.length?'':'관련 검색량이 확인되지 않았습니다. 다른 검색어를 입력해 보세요.');
   }catch{if(active)setNotice('검색량을 확인하지 못했습니다. 다시 조회하거나 예시 조건으로 결과를 살펴보세요.');}
   finally{clearTimeout(timeout);}
  }
  void lookup();return ()=>{active=false;controller.abort();clearTimeout(timeout);};
 },[query,attempt]);
 const row=rows.find(r=>r.keyword===term);
 const reference=costReference(term);
 const clickPrice=Number(cpc??reference.value);
 const rateValue=rate===''?NaN:Number(rate);
 const target=byShare&&share!==''?simulateAds(plan,clickPrice,rateValue,Number(share),Number(units)):null;
 const spend=byShare?(target?.spend??NaN):(budgetInput===''?NaN:Number(budgetInput));
 const outcome=budgetOutcome(plan,spend,clickPrice,rateValue,Number(units));
 const maxVolume=Math.max(1,...rows.map(r=>rowVolume(r,'all')?.max??0));
 if(screen==='market')return <section className="starter-sim market-lesson">
  <h2 ref={title} tabIndex={-1}>대한민국에서<br/>내 상품을 찾는 사람은 얼마나 될까요?</h2>
  <p>네이버 검색 데이터를 통해 고객이 어떤 상품을 찾고 있는지 살펴봅니다.</p>
  <form className="market-search" onSubmit={e=>{e.preventDefault();if(!draft.trim())return;setQuery(draft.trim());retry(v=>v+1);}}>
   <label>검색어<input value={draft} required maxLength={100} onChange={e=>setDraft(e.target.value)}/></label><button className="mp-secondary">조회하기</button>
  </form>
  {notice&&<p role="status">{notice}</p>}
  {rows.length>0&&<div className="market-volumes">{rows.map(item=>{
   const volume=rowVolume(item,'all');return <button key={item.keyword} aria-pressed={item.keyword===term} onClick={()=>select(item.keyword)}><span>{item.keyword}</span><strong>{volume?formatRange(volume)+'회':'미확인'}</strong><i style={{width:(volume?(volume.max/maxVolume*100):0)+'%'}}/></button>;
  })}</div>}
  {row&&<><p>‘{term}’ 월간 검색 횟수 · <b>{formatRange(rowVolume(row,'all'))}</b> · 네이버 검색광고 · {date} 조회</p><details><summary>기기별 검색 수와 경쟁 정도</summary>PC {formatRange(rowVolume(row,'pc'))}회 · 모바일 {formatRange(rowVolume(row,'mobile'))}회 · 경쟁 {row.competition||'미확인'}</details></>}
  <small>월간 검색 수는 검색한 횟수입니다. 한 사람이 여러 번 검색할 수 있으며 구매 고객 수와도 다릅니다.</small>
  <h3>그렇다면, 상품을 찾는 고객에게 어떻게 보여줄 수 있을까요?</h3>
  <p>네이버 검색 결과에는 일반 상품과 광고가 함께 나타납니다. 검색광고는 상품을 알리는 방법 중 하나입니다.</p>
  <figure className="market-example"><figcaption>검색 결과 설명용 예시</figcaption><b>⌕　{term}</b><p>광고 · {term} 상품</p><strong>클릭 한 번 → {money(reference.value)}</strong></figure>
  <p>클릭 한 번에 발생하는 비용을 클릭당 광고비(CPC)라고 합니다. {money(reference.value)}으로 100번 클릭하면 {money(reference.value*100)}입니다.</p><small>{reference.label}. 실제 비용은 경쟁과 입찰 조건에 따라 달라집니다.</small>
  <button className="mp-secondary" aria-expanded={detail} onClick={()=>setDetail(!detail)}>기존 상세 검색 분석 {detail?'닫기':'보기'}</button>
  {detail&&<KeywordBudgetReport productName={term} keywordOnly/>}
  <nav className="mp-actions"><button className="mp-secondary" data-diagnosis-back onClick={onBack}>← 판매 계획</button><button className="mp-primary" onClick={()=>move('budget')}>광고비에 따른 결과 살펴보기 →</button><button className="mp-secondary" onClick={onFinish}>분석 건너뛰고 최종 결과 보기</button></nav>
 </section>;
 return <section className="starter-sim budget-lesson"><h2 ref={title} tabIndex={-1}>내 상품을 광고한다면,<br/>얼마의 비용이 필요할까요?</h2>
  <p><strong>{name}</strong> · {plan.months}개월 · {fmt(plan.quantity)}개 판매 목표 · 판매가 {money(plan.price)}</p>
  <p>‘{term}’ 클릭 한 번에 {money(clickPrice)} 가정 · {cpc===null?reference.label:'직접 입력한 조건'}</p>
  <h3>광고를 클릭한 사람이 모두 구매하는 것은 아닙니다.</h3>
  <div className="buyer-dots" aria-hidden="true">{Array.from({length:100},(_,i)=><i key={i} data-buyer={i<Math.round(rateValue)}/>)}</div>
  <p>100번의 광고 클릭 중 {rate||'—'}건이 주문으로 이어진다고 가정합니다. 이 비율을 구매 전환율이라고 합니다. {rate}%는 비교용 조건입니다.</p>
  <h3>얼마의 광고비를 사용한다고 가정해 볼까요?</h3>
  {!byShare&&<label>사용할 광고비 (원)<input type="number" min="0" value={budgetInput} onChange={e=>setBudgetInput(e.target.value)}/><input aria-label="광고비 슬라이더" type="range" min="0" max={Math.max(10000,Math.min(Math.max(0,budget),1000000),Number(budgetInput))} step="1000" value={Number(budgetInput)} onChange={e=>setBudgetInput(e.target.value)}/></label>}
  <details><summary>상세 설정 · 클릭 비용, 전환율 및 판매 비중</summary>
   <p>비교용 구매 전환율 · 100번 클릭 중 {[1,2,3].map(n=><button className="mp-secondary" key={n} onClick={()=>setRate(String(n))}>{n}건 ({n}%)</button>)}</p><div className="starter-controls"><label>클릭당 광고비 (원)<input type="number" min="0" value={cpc??reference.value} onChange={e=>setCpc(e.target.value)}/></label><label>구매 전환율 (%)<input type="number" step="any" min="0" max="100" value={rate} onChange={e=>setRate(e.target.value)}/></label><label>주문당 평균 구매 수량<input type="number" step="any" min="1" value={units} onChange={e=>setUnits(e.target.value)}/></label></div>
   <label><input type="checkbox" checked={byShare} onChange={e=>setByShare(e.target.checked)}/>판매 비중으로 필요한 광고비 계산</label>{byShare&&<label>광고 판매 비중 (%)<input type="number" min="0" max="100" value={share} onChange={e=>setShare(e.target.value)}/></label>}
   {outcome&&<p>재고 내 광고 매출 {money(outcome.revenue)} · 광고비 대비 매출(ROAS) {outcome.roas===null?'해당 없음':fmt(outcome.roas)+'%'} · 광고 판매 공헌이익 {money(outcome.paidProfit)}</p>}
  </details>
  {outcome?<><ol className="budget-funnel">{[['광고비',money(spend)],['예상 클릭',fmt(outcome.clicks)+'회'],['예상 주문',fmt(outcome.orders)+'건'],['예상 판매',fmt(outcome.sales)+'개']].map(([label,value])=><li key={label}>{label}<strong>{value}</strong></li>)}</ol>
   {outcome.excess>0&&<p>목표 재고를 {fmt(outcome.excess)}개 초과합니다. 광고 매출에는 판매 가능한 {fmt(outcome.fulfilled)}개만 반영했습니다.</p>}
   <p>{outcome.cpa===null?'이 조건에서는 주문당 광고비를 계산할 수 없습니다.':'주문 1건당 '+money(outcome.cpa)+' · 10건은 '+money(outcome.cpa*10)+', 30건은 '+money(outcome.cpa*30)+'으로 예상됩니다.'}</p>
   <p>상품당 변동비를 뺀 공헌이익은 {money(plan.contribution)}입니다. 주문당 {units}개라면 광고비 차감 전 {money(plan.contribution*Number(units))}이 남습니다. 전체 예상 이익에는 고정비도 반영합니다.</p>
   <h3>그렇다면, 얼마가 남을까요?</h3><ProfitWaterfall before={plan.profit} spend={spend}/><strong className="starter-total">{money(outcome.totalProfit)}</strong>
   <p>{spend===0?'광고비를 사용하지 않는 조건에서는 기존 예상 이익이 유지됩니다.':outcome.totalProfit<0?'현재 조건에서는 광고비 반영 후 손실이 예상됩니다.':'현재 조건에서 광고비를 반영한 전체 예상 이익입니다.'} 동일한 목표 판매량을 달성한다는 가정이며, 광고 주문을 전체 목표에 더하지 않습니다.</p>
  </>:<p role="status">계산할 수 없습니다. 금액과 전환율, 주문당 수량을 확인하세요. 광고비가 있으면 클릭 비용이 0보다 커야 합니다.</p>}
  <nav className="mp-actions"><button className="mp-secondary" data-diagnosis-back onClick={()=>move('market')}>← 검색 수요</button><button className="mp-primary" onClick={onFinish}>최종 진단 결과 보기 →</button></nav>
 </section>;
}
function ProfitWaterfall({before,spend}:{before:number;spend:number}){
 const after=before-spend,low=Math.min(0,after,before),high=Math.max(0,before,after),scale=100/(high-low||1);
 return <figure aria-label="동일 판매량 기준 광고비 차감 과정">{([['광고비 차감 전',0,before],['광고비 차감',before,after],['광고비 반영 후',0,after]] as const).map(([label,start,end])=><div className="starter-bar" key={label}><span>{label}</span><b>{money(end-start)}</b><div><i data-negative={end<start} style={{left:(Math.min(start,end)-low)*scale+'%',width:Math.abs(end-start)*scale+'%'}}/><em style={{left:-low*scale+'%'}}/></div></div>)}</figure>;
}
