'use client';
import {useEffect,useState} from 'react';
import {productKeywordSeed,selectProductKeywords} from '@/lib/product-keywords';
import {formatRange,rowVolume,validateKeywordResponse,type KeywordRow} from '@/lib/naver-keywords';
import type {MarketEvidence} from '@/lib/player/insights';
import {count,type Profitability} from '@/lib/player/analysis';
import {Transition,CountUp} from './player-ui';

/**
 * Same Naver search-volume lookup the STARTER market chapter uses
 * (src/components/starter-market-journey.tsx): same server, seed and keyword selection.
 * A failed lookup is reported as failed and never replaced by sample data.
 */
function useKeywordLookup(query:string,attempt:number){
 const [state,setState]=useState<{rows:KeywordRow[];date:string;status:'idle'|'loading'|'found'|'empty'|'failed'}>({rows:[],date:'',status:'idle'});
 useEffect(()=>{
  if(!query){setState({rows:[],date:'',status:'idle'});return;}
  let active=true;const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),12000);
  setState({rows:[],date:'',status:'loading'});
  (async()=>{
   try{
    const seed=productKeywordSeed(query);
    const url=new URL(process.env.NEXT_PUBLIC_KEYWORD_API_URL||'https://kitsnode.vercel.app/api/keywords');url.searchParams.set('keywords',seed);
    const response=await fetch(url,{signal:controller.signal,credentials:'omit',cache:'no-store'});
    if(!response.ok)throw Error();
    const data=validateKeywordResponse(await response.json());if(data.source!=='naver')throw Error();
    const rows=selectProductKeywords(seed,data.keywords);
    if(active)setState({rows,date:data.fetchedAt.slice(0,10),status:rows.length?'found':'empty'});
   }catch{if(active)setState({rows:[],date:'',status:'failed'});}
   finally{clearTimeout(timeout);}
  })();
  return ()=>{active=false;controller.abort();clearTimeout(timeout);};
 },[query,attempt]);
 return state;
}

export function PlayerMarket({initialTerm,saved,p,onSave,onNext,onBack}:{initialTerm:string;saved:MarketEvidence|null;p:Profitability;onSave:(m:MarketEvidence|null)=>void;onNext:()=>void;onBack:()=>void}){
 const [draft,setDraft]=useState(saved?.term??initialTerm);
 const [query,setQuery]=useState(saved?'':initialTerm);
 const [attempt,setAttempt]=useState(0);
 const [selected,setSelected]=useState(saved?.term??'');
 const lookup=useKeywordLookup(query,attempt);
 const rows=lookup.rows.slice(0,6);
 const row=rows.find(r=>r.keyword===selected)??rows[0];
 const volume=row?rowVolume(row,'all'):null;
 const max=Math.max(1,...rows.map(r=>rowVolume(r,'all')?.max??0));
 useEffect(()=>{
  if(lookup.status==='loading'||lookup.status==='idle')return;
  if(lookup.status==='found'&&row)onSave({term:row.keyword,volume:volume?formatRange(volume):null,date:lookup.date,status:'found',related:rows.map(r=>{const v=rowVolume(r,'all');return {keyword:r.keyword,volume:v?formatRange(v):'—',max:v?.max??0};})});
  else onSave({term:query,volume:null,date:'',status:lookup.status==='empty'?'empty':'failed'});
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[lookup.status,row?.keyword]);
 const shown:MarketEvidence|null=query?null:saved;
 return <section className="pl-stage pl-market" aria-labelledby="pl-market-title">
  <p className="pl-eyebrow">STEP 04 · MARKET DEMAND</p>
  <h1 id="pl-market-title" tabIndex={-1} className="pl-display"><span>지금 판매하고 있는 상품,</span><span>시장에서 얼마나 찾고 있을까요?</span></h1>
  <form className="pl-search" onSubmit={e=>{e.preventDefault();const term=draft.trim();if(!term)return;setSelected('');setQuery(term);setAttempt(a=>a+1);}}>
   <label htmlFor="pl-market-term">대표 키워드</label>
   <div><input id="pl-market-term" value={draft} maxLength={100} required placeholder="예: 가습기" onChange={e=>setDraft(e.target.value)}/><button className="mp-primary">네이버 검색량 조회</button></div>
  </form>
  <p className="pl-quiet" role="status">{lookup.status==='loading'?'네이버 검색 수요를 확인하고 있습니다.':lookup.status==='failed'?'검색량을 확인하지 못했습니다. 다시 조회하거나 다음 단계로 이동할 수 있어요. 시장 데이터는 ‘미확인’으로 기록됩니다.':lookup.status==='empty'?'관련 검색량이 확인되지 않았습니다. 다른 검색어로 조회해 보세요.':!query&&!saved?'판매 중인 상품을 고객이 검색할 단어로 입력하세요.':''}</p>
  {lookup.status==='failed'&&<button type="button" className="mp-secondary" onClick={()=>setAttempt(a=>a+1)}>다시 조회하기</button>}
  {(row||shown?.status==='found')&&<>
   <div className="pl-volume">
    <p>대한민국에서 한 달 동안,<br/>‘{row?.keyword??shown!.term}’ 검색 횟수</p>
    <strong>{volume?volume.min===volume.max?<CountUp value={volume.max} format={v=>count(Math.round(v))+'회'}/>:formatRange(volume)+'회':shown?.volume?shown.volume+'회':'미확인'}</strong>
    <small>네이버 검색광고 키워드 도구 · PC+모바일 최근 30일 · 조회일 {lookup.date||shown?.date}</small>
   </div>
   <figure className="pl-keywords" aria-label="관련 키워드 검색량 비교">
    <figcaption>관련 키워드 비교 · 막대를 눌러 대표 키워드를 바꿀 수 있어요</figcaption>
    {(rows.length?rows.map(r=>({keyword:r.keyword,volume:(v=>v?formatRange(v):'—')(rowVolume(r,'all')),max:rowVolume(r,'all')?.max??0,competition:r.competition})):(shown?.related??[]).map(r=>({...r,competition:''}))).map(r=><button type="button" key={r.keyword} aria-pressed={(row?.keyword??shown?.term)===r.keyword} onClick={()=>rows.length&&setSelected(r.keyword)} disabled={!rows.length}>
     <span>{r.keyword}</span><b>{r.volume}회</b><i aria-hidden="true"><em style={{width:r.max/(rows.length?max:Math.max(1,...(shown?.related??[]).map(x=>x.max)))*100+'%'}}/></i>{r.competition&&<small>광고 경쟁 {r.competition}</small>}
    </button>)}
   </figure>
   {p.units!==null&&volume&&<p className="pl-quiet">참고: 현재 월 판매량 약 {count(Math.round(p.units))}개 · 대표 키워드 월 검색 {formatRange(volume)}회. 검색 횟수는 구매 고객 수가 아니며, 이 비교는 시장 점유율이 아닙니다.</p>}
  </>}
  <p className="pl-quiet">상품 경쟁력은 검색 데이터만으로 판단할 수 없습니다. 가격, 리뷰, 상품 구성, 판매 채널은 상담에서 함께 확인할 항목으로 남겨 둡니다.</p>
  <Transition lines={['광고는 매출뿐 아니라','이익도 만들고 있나요?']} next="광고 효율 진단하기" onNext={()=>{if(!query&&!saved)onSave({term:draft.trim(),volume:null,date:'',status:'skipped'});onNext();}} onBack={onBack} backLabel="성장 격차"/>
 </section>;
}
