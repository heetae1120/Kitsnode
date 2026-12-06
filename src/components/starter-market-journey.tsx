'use client';
import {animate,motion} from 'framer-motion';
import {Search,MousePointer2,Package} from 'lucide-react';
import {StarterTransition} from './starter-transition';
import {useEffect,useRef,useState} from 'react';
import {budgetOutcome,simulateAds,type AdPlan} from '@/lib/ad-simulation';
import {productKeywordSeed,selectProductKeywords} from '@/lib/product-keywords';
import {formatRange,rowVolume,validateKeywordResponse,type KeywordRow} from '@/lib/naver-keywords';

const fmt=(v:number)=>v.toLocaleString('ko-KR',{maximumFractionDigits:2});
const money=(v:number)=>Math.round(v).toLocaleString('ko-KR')+'원';
export function StarterMarketJourney({searchRequest,seed,name,budget,purchase,fixed,plan,onBack,onFinish}:{searchRequest?:number;seed?:import("@/lib/starter-document").Evidence;name:string;budget:number;purchase:number;fixed:number;plan:AdPlan;onBack:()=>void;onFinish:(data?:import("@/lib/starter-document").Evidence)=>void}){
 const [screen,setScreen]=useState<'market'|'budget'>('market');
 useEffect(()=>{if(searchRequest)setScreen('market');},[searchRequest]);
 const [draft,setDraft]=useState(seed?.market?.term??name),[query,setQuery]=useState(seed?.market?.term??name),[attempt,retry]=useState(0);
 const [rows,setRows]=useState<KeywordRow[]>([]),[term,setTerm]=useState(seed?.market?.term??name),[notice,setNotice]=useState(''),[date,setDate]=useState('');
 const [cpc,setCpc]=useState(String(seed?.ad?.cpc??1000)),[rate,setRate]=useState(String(seed?.ad?.rate??3)),[units,setUnits]=useState(String(seed?.ad?.units??1));
 const [budgetInput,setBudgetInput]=useState(String(seed?.ad?.result.spend??0)),[share,setShare]=useState(String(seed?.ad?.share??50)),[byShare,setByShare]=useState(seed?.ad?.share!==undefined);
 const title=useRef<HTMLHeadingElement>(null);
 function move(next:'market'|'budget'){setScreen(next);requestAnimationFrame(()=>{title.current?.focus({preventScroll:true});title.current?.scrollIntoView({block:'start'});});}
 useEffect(()=>{
  let active=true;const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),12000);
  setRows([]);setDate('');setNotice('네이버 검색 수요를 확인하고 있습니다.');setTerm(query);setMore(false);
  async function lookup(){
   try{
    const seed=productKeywordSeed(query);
    const url=new URL(process.env.NEXT_PUBLIC_KEYWORD_API_URL||'https://kitsnode.vercel.app/api/keywords');url.searchParams.set('keywords',seed);
    const response=await fetch(url,{signal:controller.signal,credentials:'omit',cache:'no-store'});
    if(!response.ok)throw Error();
    const data=validateKeywordResponse(await response.json());if(data.source!=='naver')throw Error();const related=selectProductKeywords(seed,data.keywords);
    if(!active)return;
    setRows(related);setDate(data.fetchedAt.slice(0,10));setTerm(related[0]?.keyword??query);
    setNotice(related.length?'':'관련 검색량이 확인되지 않았습니다. 다른 검색어를 입력해 보세요.');
   }catch{if(active)setNotice('검색량을 확인하지 못했습니다. 다시 조회하거나 광고비 시뮬레이션으로 이동하세요.');}
   finally{clearTimeout(timeout);}
  }
  void lookup();return ()=>{active=false;controller.abort();clearTimeout(timeout);};
 },[query,attempt]);
 const row=rows.find(r=>r.keyword===term);
 const clickPrice=Number(cpc);
 const rateValue=rate===''?NaN:Number(rate);
 const target=byShare&&share!==''?simulateAds(plan,clickPrice,rateValue,Number(share),Number(units)):null;
 const spend=byShare?(target?.spend??NaN):Number(budgetInput);
 const outcome=budgetOutcome(plan,spend,clickPrice,rateValue,Number(units));
 const maxVolume=Math.max(1,...rows.map(r=>rowVolume(r,'all')?.max??0));
 const available=budget-purchase-fixed;
 const volume=row&&rowVolume(row,'all');
 const market={term,date,volume:volume?formatRange(volume):null};
 const [more,setMore]=useState(false);
 const selected=rows.indexOf(row!);
 const shown=more?rows:selected>=5?[...rows.slice(0,4),rows[selected]]:rows.slice(0,5);
 if(screen==='market')return <section className="starter-sim sj market-lesson">
  <h2 ref={title} tabIndex={-1}>내 상품의 시장 수요</h2>
  <form className="market-search" onSubmit={e=>{e.preventDefault();if(!draft.trim())return;setQuery(draft.trim());retry(v=>v+1);}}>
   <label>검색어<input value={draft} required maxLength={100} onChange={e=>setDraft(e.target.value)}/></label><button className="mp-secondary">조회하기</button>
  </form>
  {notice&&<p role="status">{notice}</p>}
  {row&&<>
   <div className="sj-volume" aria-live="polite"><p>대한민국에서 한 달 동안,<br/>‘{term}’는 얼마나 검색될까요?</p>
    <strong>{volume?volume.min===volume.max?<Counter value={volume.max} suffix="회"/>:formatRange(volume)+'회':'미확인'}</strong>
    <p>네이버 검색광고 · 최근 30일 · {date} 조회</p></div>
   <p>월간 검색량은 검색 횟수이며 실제 검색자 수, 구매 고객 수 또는 판매 가능 수량과 동일하지 않습니다.</p>
   <div className="market-volumes">{shown.map(item=>{
    const count=rowVolume(item,'all');return <button key={item.keyword} aria-pressed={item.keyword===term} onClick={()=>setTerm(item.keyword)}><span>{item.keyword}</span><strong>{count?formatRange(count)+'회':'미확인'}</strong><i style={{width:(count?count.max/maxVolume*100:0)+'%'}}/></button>;
   })}</div>
   {rows.length>5&&<button className="mp-secondary" onClick={()=>setMore(!more)}>{more?'접기':'관련 검색어 더 보기'}</button>}
   <details><summary>기기별 검색 횟수와 광고 지표</summary><p>PC {formatRange(rowVolume(row,'pc'))} · 모바일 {formatRange(rowVolume(row,'mobile'))} · 경쟁 {row.competition||'미확인'}</p><p>월평균 광고 클릭 · PC {row.pcClicks??'—'} · 모바일 {row.mobileClicks??'—'}</p>범위로 표시한 검색량은 상한으로 막대 길이를 비교합니다.</details>
  </>}
  <StarterTransition step={3} hasDemand={!!volume&&volume.min>0}/>
  <SearchLesson term={term}/>
  <StarterTransition step={4} next={()=>move('budget')} back={onBack} skip={()=>onFinish({market})}/>
 </section>;
 const chosen=Number.isFinite(spend)?spend:0;
 const remaining=available-chosen;
 const parts=[['초도 상품 발주',purchase],['제작·인증비',fixed],['선택 광고비',chosen],['사용 후 잔여',remaining]] as const;
 const limit=Math.max(0,Math.floor(available));
 return <section className="starter-sim sj budget-lesson">
  <h2 ref={title} tabIndex={-1}>내 예산에서<br/>광고비를 사용한다면?</h2>
  <p>{name} · {plan.months}개월 · {fmt(plan.quantity)}개 판매 목표 · 판매가 {money(plan.price)}</p>
  <div className="sj-split">
   <div><h3>얼마의 광고비를 사용한다고 가정해 볼까요?</h3>
   {!byShare&&<>
    <label>사용할 광고비 (원)<input inputMode="numeric" value={budgetInput?fmt(Number(budgetInput)):''} placeholder="0" onFocus={e=>e.target.select()} onChange={e=>{const raw=e.target.value.replaceAll(',','');if(/^\d{0,15}$/.test(raw))setBudgetInput(raw);}}/></label>
    <input aria-label="광고비 슬라이더" type="range" min="0" max={limit||1} disabled={!limit} value={Math.min(chosen,limit)} onChange={e=>setBudgetInput(e.target.value)}/>
    <div className="sj-presets">{[...new Set([0,100000,300000,500000].map(n=>Math.min(n,limit)))].map(n=><button key={n} aria-pressed={n===chosen} onClick={()=>setBudgetInput(String(n))}>{money(n)}</button>)}</div>
   </>}
   <p>클릭당 {money(clickPrice)} · 구매 전환율 {rate}% · 주문당 {units}개 가정</p>
   </div>
   <div><h3>현재 추정 가용 예산</h3><strong className="sj-big" data-sign={available<0?-1:undefined}>{money(available)}</strong>
    <p>전체 준비 예산 {money(budget)}</p>
    <div className="sj-stack" aria-hidden="true">{parts.map(([label,value])=><i key={label} style={{width:budget?Math.max(0,value)/budget*100+'%':0}}/>)}</div>
    <dl className="sj-parts">{parts.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}</dl>
    {remaining<0&&<p role="status">예산 {money(-remaining)} 초과 · 비교용 가정입니다. 막대는 전체 예산까지만 표시합니다.</p>}
    <p>확보할 운영자금은 미포함 · 별도 확인이 필요합니다. 판매 시 발생하는 수수료·배송·포장·반품비는 여기서 빼지 않았습니다.</p>
   </div>
  </div>
  <details><summary>상세 설정 · 클릭 비용, 전환율 및 판매 비중</summary>
  <label>클릭당 광고비 (원)<input type="number" min="0" placeholder="직접 입력" value={cpc} onChange={e=>setCpc(e.target.value)}/></label>
   <p>비교용 구매 전환율 · 100번 클릭 중 {[1,2,3].map(n=><button className="mp-secondary" key={n} onClick={()=>setRate(String(n))}>{n}건 ({n}%)</button>)}</p><div className="starter-controls"><label>구매 전환율 (%)<input type="number" step="any" min="0" max="100" value={rate} onChange={e=>setRate(e.target.value)}/></label><label>주문당 평균 구매 수량<input type="number" step="any" min="1" value={units} onChange={e=>setUnits(e.target.value)}/></label></div>
   <label><input type="checkbox" checked={byShare} onChange={e=>setByShare(e.target.checked)}/>판매 비중으로 필요한 광고비 계산</label>{byShare&&<label>광고 판매 비중 (%)<input type="number" min="0" max="100" value={share} onChange={e=>setShare(e.target.value)}/></label>}
   {outcome&&<p>재고 내 광고 매출 {money(outcome.revenue)} · 광고비 대비 매출(ROAS) {outcome.roas===null?'해당 없음':fmt(outcome.roas)+'%'} · 광고 판매 공헌이익 {money(outcome.paidProfit)}</p>}
  </details>
  {outcome?<><ol className="sj-flow">{([['광고비',spend,'원'],['예상 클릭',outcome.clicks,'회'],['예상 주문',outcome.orders,'건'],['예상 광고 매출',outcome.revenue,'원']] as const).map(([label,value,suffix])=><li key={label}>{label}<b><Counter value={value} suffix={suffix}/></b></li>)}</ol>
   <p>예상 판매 {fmt(outcome.sales)}개 · 주문 수는 통계적 기대값으로 실제 성과와 다를 수 있습니다.</p>
   {outcome.excess>0&&<p>재고를 {fmt(outcome.excess)}개 초과해 광고 매출과 공헌이익에는 {fmt(outcome.fulfilled)}개만 반영했습니다.</p>}
   <h3>한 개를 판매할 때, 얼마가 남을까요?</h3>
   {outcome.cpa!==null?<><p>광고로 주문 한 건을 얻는 데 약 {money(outcome.cpa)}이 든다는 가정입니다.</p>
   <dl className="sj-parts"><div><dt>판매가에서 변동비를 뺀 개당 공헌이익</dt><dd>{money(plan.contribution)}</dd></div>
   <div><dt>개당 예상 광고비</dt><dd>{money(outcome.cpa/Number(units))}</dd></div>
   <div><dt>광고 판매 1개당 {plan.contribution<outcome.cpa/Number(units)?'손실':'공헌이익'}</dt><dd data-sign={Math.sign(plan.contribution-outcome.cpa/Number(units))}>{money(plan.contribution-outcome.cpa/Number(units))}</dd></div></dl></>:<p>주문당 광고비를 계산할 수 없는 조건입니다.</p>}
   <p>선택 광고비를 뺀 광고 판매 공헌이익 {money(outcome.paidProfit)} · 고정비 제외</p>
   <h3>광고비까지 반영하면, 얼마가 남을까요?</h3>
   <ProfitWaterfall before={plan.profit} spend={spend}/>
   <strong className="sj-big" data-sign={Math.sign(outcome.totalProfit)}>{money(outcome.totalProfit)}</strong>
   <p>고정비를 포함하고 같은 목표 판매량을 달성한다고 가정한 비용 비교입니다. 광고 주문을 목표에 더하지 않으며 판매 증가를 보장하지 않습니다.</p>
  </>:<p role="status">상세 설정의 클릭 비용, 전환율, 수량과 판매 비중을 확인해 주세요.</p>}
  <StarterTransition step={5} next={()=>onFinish({market,ad:outcome?{result:outcome,remaining,cpc:clickPrice,rate:rateValue,units:Number(units),share:byShare?Number(share):undefined}:undefined})} back={()=>move('market')} description={!volume||!outcome?'확인된 상품의 예상 이익과 판매 계획을 전체 결과에서 살펴보세요.':undefined}/>
 </section>;
}
function Counter({value,suffix}:{value:number;suffix:string}){
 const ref=useRef<HTMLSpanElement>(null);
 const previous=useRef(0);
 const format=(n:number)=>suffix==='원'?money(n):fmt(Number.isInteger(value)?Math.round(n):n)+suffix;
 useEffect(()=>{
  const node=ref.current;
  if(!node)return;
  const from=previous.current;
  const update=(n:number)=>{previous.current=n;node.textContent=format(n);};
  if(matchMedia('(prefers-reduced-motion:reduce)').matches){update(value);return;}
  const control=animate(from,value,{duration:.32,onUpdate:update,onComplete:()=>update(value)});
  return ()=>control.stop();
 },[value,suffix]);
 return <span aria-label={format(value)}><span aria-hidden="true" ref={ref}>{format(value)}</span></span>;
}
function SearchLesson({term}:{term:string}){
 const [play,replay]=useState(0);
 return <div className="sj-lesson">
  <h3>고객이 상품을 찾는 순간.</h3>
  <p>네이버 검색 결과에서는 일반 상품과 광고 상품을 함께 만날 수 있습니다. 검색광고는 상품을 고객에게 보여주는 방법 중 하나입니다.</p>
  <motion.figure key={term+play} className="sj-demo" initial="idle" whileInView="play" viewport={{once:true,amount:.25}} variants={{play:{'--run':'running'}}}>
   <figcaption>검색 결과 설명용 예시 · 노출 위치는 달라집니다.</figcaption>
   <div className="sj-query"><Search/><b>{term}</b></div>
   <div className="sj-list"><span><Package/>{term} 일반 상품</span><strong><Package/><span>광고 · {term} 상품</span> <MousePointer2 aria-hidden/></strong><span><Package/>{term} 일반 상품</span></div>
   <b className="sj-cost">클릭 한 번에 발생하는 비용.<br/>약 1,000원</b>
   <p>클릭 한 번에 드는 비용. 이것이 CPC입니다.</p>
   <button onClick={()=>replay(play+1)}>다시 보기 ↻</button>
  </motion.figure>
  <p>검색광고 비용은 키워드와 경쟁 상황에 따라 달라집니다. 이번 진단에서는 클릭당 1,000원을 참고 기준으로 사용합니다.</p>
  <motion.ol className="sj-flow" whileInView="play" viewport={{once:true}} variants={{play:{'--run':'running'}}}>{[10,100,1000].map(n=><li key={n}>{fmt(n)}회 클릭<b>{money(n*1000)}</b></li>)}</motion.ol>
  <h3>100번의 광고 클릭,<br/>그중 몇 번이 구매로 이어질까요?</h3>
  <div className="sj-convert"><motion.div className="sj-dots" aria-hidden initial="idle" whileInView="play" viewport={{once:true}} variants={{play:{'--run':'running'}}}>{Array.from({length:100},(_,i)=><i key={i}/>)}</motion.div>
   <strong className="sj-big">100회 클릭<br/>↓<br/>약 3건의 구매<small>구매 전환율 3%</small></strong></div>
  <p>클릭이 주문으로 이어지는 비율을 구매 전환율이라고 합니다. 이번 진단에서는 3%를 가정합니다. 실제 비율은 가격, 리뷰, 상세페이지와 검색어에 따라 달라집니다.</p>
 </div>;
}
function ProfitWaterfall({before,spend}:{before:number;spend:number}){
 const after=before-spend,low=Math.min(0,after,before),high=Math.max(0,before,after),scale=100/(high-low||1);
 return <figure aria-label="동일 판매량 기준 광고비 차감 과정">{([['광고비 차감 전',0,before],['광고비 차감',before,after],['광고비 반영 후',0,after]] as const).map(([label,start,end])=><div className="starter-bar" key={label}><span>{label}</span><b>{money(end-start)}</b><div><i data-negative={end<start} style={{left:(Math.min(start,end)-low)*scale+'%',width:Math.abs(end-start)*scale+'%'}}/><em style={{left:-low*scale+'%'}}/></div></div>)}</figure>;
}
