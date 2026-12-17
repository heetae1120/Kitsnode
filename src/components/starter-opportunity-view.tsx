'use client';
import {useId,useRef,useState,type ReactNode} from 'react';
import {ArrowLeft,ArrowRight,ChevronDown,SlidersHorizontal} from 'lucide-react';
import type {DiagnosisDocument} from '@/lib/diagnosis-document';
import {salesFundedMarketingPlan,type MarketingPlanInput} from '@/lib/marketing-plan';
import {day,num,won} from '@/lib/starter-document';
import {formatRange} from '@/lib/naver-keywords';
import {scoreKeys,scoreLabels,type Opportunity} from '@/lib/starter-opportunity';
import {reviewedObservationsFor} from '@/lib/starter-ad-prices';
import {ConsultationForm} from './consultation-form';
import './starter-opportunity.css';

const percent = (v:number|null|undefined) => v==null?'미확인':num(100*v)+'%';
const searches = (r:Opportunity['density']) => r?formatRange(r)+'회':'미확인';
const ratio = (r:Opportunity['density']) => {
  if (!r) return '미확인';
  const fmt=(n:number)=>n>0 && n<0.0001?'<0.0001':n.toLocaleString('ko-KR',{maximumFractionDigits:4});
  return (r.min===r.max?fmt(r.min):fmt(r.min)+'~'+fmt(r.max))+'회';
};
function DataLine({label,value}:{label:ReactNode;value:ReactNode}) {
  return <div className="op-line"><span>{label}</span><b>{value}</b></div>;
}
export function CostDetails({input,title="추가 비용 상세 내역"}:{input:MarketingPlanInput;title?:string}) {
  const r=salesFundedMarketingPlan(input);
  return <details className="op-costs"><summary>{title} <ChevronDown/></summary>
    <DataLine label="개당 상품 원가" value={won(input.cost)}/>
    <DataLine label={'판매 수수료 ('+num(input.feePercent)+'%)'} value={won(r.fee)}/>
    <DataLine label="개당 배송·물류비" value={won(input.logistics)}/>
    <DataLine label="개당 포장비" value={won(input.packaging)}/>
    <DataLine label="개당 예상 반품비" value={won(input.returns)}/>
    <DataLine label="개당 변동비 합계" value={won(r.variable)}/>
    <DataLine label="제작비 · 인증비 (고정비)" value={won(input.fixed)+' · '+won(input.certification)}/>
    <DataLine label="개당 고정비" value={won(r.fixed/input.quantity)}/>
    <DataLine label="총매출 · 총비용" value={won(r.sales)+' · '+won(r.reserved)}/>
  </details>;
}

function Score({o}:{o:Opportunity}) {
  const pending=o.market.shopping==='loading'||o.market.demand==='loading';
  const complete=o.total!==null;
  return <div className="op-glass op-verdict" aria-live="polite">
    <div className="op-decision">
      <div className="op-ring" style={{backgroundImage:'conic-gradient(var(--orange) '+100*o.earned/o.possible+'%, var(--ui-divider) 0)'}}>
        <div><small>{complete?'종합 점수':'평가된 항목'}</small><div><b>{o.earned}</b> / {o.possible}</div></div>
      </div>
      <div><h2>{o.verdict}</h2>
        <p className="op-delta">개당 {won(o.ad.unit)} → 광고 후 <b data-loss={o.ad.paidUnit<0}>{won(o.ad.paidUnit)}</b></p>
        <p>{o.reason}</p>
        <p className="op-caption">{pending?'네이버 시장 데이터 조회 중…':complete?'전체 항목 평가 완료':'종합 점수 보류 · '+scoreKeys.filter(k=>o.scores[k]!==null).length+'개 항목 평가'}</p>
      </div>
    </div>
    <div className="op-scoring">
      {scoreKeys.map(key=><div key={key}>
        <DataLine label={scoreLabels[key]} value={(o.scores[key]??'미평가')+' / '+o.weights[key]}/>
        <div className="op-track" data-empty={o.scores[key]===null}>
          {o.scores[key]!==null&&<i style={{width:100*o.scores[key]/o.weights[key]+'%'}}/>}
        </div>
      </div>)}
    </div>
    <details className="op-method op-wide"><summary>키츠노드 자체 평가 기준 · {o.version} <ChevronDown/></summary>
      <p>성공 확률과 별개인 잠정 평가입니다. 광고 전 이익률 30%에 25점, 광고 후 15%에 15점을 배정하고 각 기준까지 비례 계산합니다.</p>
      <p>수요는 최근 30일 1만 회까지 5점, 관련 검색어 대비 순위에 10점입니다. 시장 경쟁력은 같은 카테고리에서 상품당 검색량이 높을수록 최대 25점입니다. 비교 검색어가 3개 미만이거나 범위에 따라 점수가 달라지면 보류합니다.</p>
      <p>확인된 동급 광고 상품 3개 이상의 중앙값과 가격이 같으면 20점, 차이가 양쪽으로 50% 이상이면 0점입니다. 전 항목을 평가하고 이익과 자금 조건을 충족하면 70점부터 판매를 검토합니다.</p>
    </details>
  </div>;
}

function Profit({record,o,editable}:{record:DiagnosisDocument;o:Opportunity;editable:boolean}) {
  const {ad}=o;
  const max=Math.max(1,Math.abs(ad.unit),Math.abs(ad.paidUnit));
  return <div className="op-panel">
    <h2>광고비를 빼면 얼마가 남을까요?</h2>
    <p>전량 판매 이익 {won(record.profit)} · 이익률 {percent(ad.marginRate)}</p>
    <div className="op-compare">
      {([['광고 전 개당 이익',ad.unit],['광고로 판매한 개당 이익',ad.paidUnit]] as const).map(([label,value])=>
        <div key={label} data-loss={value<0}><DataLine label={label} value={won(value)}/>
          <div className="op-track"><i style={{width:100*Math.abs(value)/max+'%'}}/></div>
        </div>)}
    </div>
    <DataLine label="주문당 광고비" value={won(ad.orderCost)}/>
    <DataLine label="손익분기 CPC" value={ad.breakCpc===null?'산출 불가':num(ad.breakCpc)+'원'}/>
    <DataLine label="손익분기 구매 전환율" value={ad.breakRate===null?'산출 불가':num(ad.breakRate)+'%'+(ad.breakRate>100?' · 달성 불가':'')}/>
    <DataLine label="초기 예산" value={won(record.starter!.input.available)}/>
    <DataLine label="매입·고정비 차감 후 광고 가용액" value={won(Math.max(0,ad.available))}/>
    <DataLine label="광고비 차감 후 총이익" value={<strong data-loss={ad.result.totalProfit<0}>{won(ad.result.totalProfit)}</strong>}/>
    <p className="op-caption">{ad.source} · CPC {won(ad.cpc)}, 전환율 {num(ad.rate)}%, 주문당 {num(ad.units)}개. {ad.mode==='share'?'전체 수량의 '+num(ad.value)+'%를 광고로 판매':'광고비 '+won(ad.value)+' 사용'} 가정입니다. 운영자금은 별도입니다.</p>
    {ad.remaining<0&&<p className="op-alert">비교 광고비가 초기 가용액을 {won(-ad.remaining)} 초과합니다.</p>}
    {editable&&<button className="op-link" onClick={()=>{
      const settings=document.querySelector<HTMLDetailsElement>('#op-scenario');
      if (settings) {settings.open=true;settings.querySelector('summary')?.focus({preventScroll:true});settings.scrollIntoView({block:'start'});}
    }}><SlidersHorizontal/> 광고 가정 변경</button>}
  </div>;
}

function Demand({o,onSearch}:{o:Opportunity;onSearch?:(term:string)=>void}) {
  const {market:m}=o;
  const [draft,setDraft]=useState(m.term);
  const peers=m.related.filter(p=>p.count);
  return <div className="op-panel" id="op-demand">
    <h2>시장 수요와 경쟁 강도</h2>
    {onSearch&&<form className="op-search" onSubmit={e=>{
      e.preventDefault();
      const term=draft.trim();
      if (term) onSearch(term);
    }}><input aria-label="대표 키워드" maxLength={50} required pattern="[^,，]*" title="키워드를 하나만 입력하세요"
      value={draft} onChange={e=>setDraft(e.target.value)}/>
      <button className="op-button" disabled={!draft.trim()}>다시 조회</button></form>}
    <div className="op-duo">
      <div>최근 30일 검색량<b>{searches(m.volume)}</b></div>
      <div>쇼핑 검색 상품 수<b>{m.count===null?'미확인':num(m.count)+'개'}</b></div>
    </div>
    <DataLine label="PC · 모바일" value={searches(m.pc)+' · '+searches(m.mobile)}/>
    <DataLine label="상품당 월간 검색량" value={ratio(o.density)}/>
    <DataLine label="동일 카테고리 경쟁 강도" value={o.scores.competition===null?'미평가':o.scores.competition>=17?'낮음':o.scores.competition>=9?'보통':'높음'}/>
    {m.demand==='loading'&&<p role="status">검색량과 쇼핑 상품을 확인하고 있습니다.</p>}
    {m.demand==='missing'&&<p>일치하는 검색량이 없습니다. 대표 키워드를 확인하세요.</p>}
    {m.demand==='failed'&&<p>검색량 조회 실패 · 잠시 후 다시 조회하세요.</p>}
    {m.demand==='unlinked'&&<p>검색광고 API 미연동 · 인증을 확인하세요.</p>}
    {m.shopping==='unlinked'&&<p className="op-note">쇼핑 API 미연동 · 상품 수와 브랜드 표본을 확인할 수 없습니다.</p>}
    {m.shopping==='failed'&&<p>쇼핑 조회 실패 · 상품 수와 브랜드는 미확인입니다.</p>}
    {m.shopping==='found'&&o.scores.competition===null&&<p>상품 수 또는 동일 카테고리 비교 자료가 부족합니다.</p>}
    <p className="op-caption">검색 횟수는 구매자 수와 다릅니다. 상품 수에는 중복·무관 상품이 포함될 수 있으며 상품당 검색량은 수요와 공급을 비교하는 지표입니다.</p>
    <p className="op-source">{m.searchedAt&&'네이버 검색광고 '+day(m.searchedAt)} {m.shoppedAt&&' · 네이버 쇼핑 '+day(m.shoppedAt)}</p>
    {!!m.related.length&&<details><summary>관련 검색어와 비교 기준 <ChevronDown/></summary>
      {m.related.map(row=><DataLine key={row.term} label={onSearch?<button className="op-link" onClick={()=>{setDraft(row.term);onSearch(row.term);}}>{row.term}</button>:row.term} value={searches(row.volume)+(row.count?' / 상품 '+num(row.count)+'개':'')}/>)}
      <p>대표어를 포함한 연관 검색어 기준입니다.{peers.length>0&&' 쇼핑 표본의 주 카테고리 일치 '+peers.length+'개 · '+m.sample?.category}</p>
    </details>}
  </div>;
}

function Price({o,record}:{o:Opportunity;record:DiagnosisDocument}) {
  const own=record.starter!.input.price;
  const ads=o.ads;
  const stats=ads?.prices??o.market.sample?.prices;
  const entries=ads?reviewedObservationsFor(record.name,o.market.term,ads):null;
  const low=stats?Math.min(stats.min,own):0, high=stats?Math.max(stats.max,own):0;
  const x=(n:number)=>low===high?50:4+92*(n-low)/(high-low);
  return <div className="op-panel">
    <h2>시장 판매 가격 비교</h2>
    <p>{ads?ads.source+' · '+ads.device+' · '+day(ads.date):'쇼핑검색광고 1~2페이지 · 확인 자료 없음'}</p>
    <DataLine label="내 상품 판매가" value={won(own)}/>
    {stats&&<>
      <p>{ads?.prices?'동급 광고 상품':'참고용 일반 쇼핑 검색 상품'} {stats.count}개 · 중앙값 {won(stats.median)}</p>
      <div className="op-price-axis" aria-hidden>
        <div style={{left:x(stats.min)+'%',width:x(stats.max)-x(stats.min)+'%'}}/>
        <i style={{left:x(stats.average)+'%'}}/><b style={{left:x(own)+'%'}}/>
      </div>
      <div className="op-price-label"><span>최저 {won(stats.min)}</span><span>최고 {won(stats.max)}</span></div>
      <p className="op-key"><span>평균 {won(stats.average)}</span><span>내 판매가</span></p>
      <p>{own>stats.average?'평균보다 '+won(own-stats.average)+' 높습니다. 기능이나 구성의 차이를 확인하세요.':own<stats.average?'평균보다 '+won(stats.average-own)+' 낮습니다. 비용을 뺀 이익이 충분한지 확인하세요.':'비교 표본의 평균과 같은 가격입니다.'}</p>
    </>}
    {o.scores.price===null&&<p className="op-note">가격 경쟁력 미평가 · 동급 광고 상품 표시가가 3개 이상 필요합니다. 일반 쇼핑 가격은 점수에서 제외합니다.</p>}
    {entries&&<details><summary>확인한 광고 상품과 제외 기준 <ChevronDown/></summary>
      {entries.items.map(item=><p key={item.page+'-'+item.position}>{item.page}페이지 {item.position}위 · <a href={item.url} target="_blank" rel="noreferrer">{item.title}</a> · {item.brand||'브랜드 미확인'} · {won(item.price)} · {item.comparison}</p>)}
    </details>}
  </div>;
}

function Brands({o}:{o:Opportunity}) {
  const s=o.market.sample;
  return <div className="op-panel">
    <h2>판매를 넘어,<br/>브랜드로 성장할 여지가 있을까요?</h2>
    <p className="op-emphasis">{o.brand.verdict}</p>
    <DataLine label="관측 브랜드 · 전체 검색 상품" value={(s&&s.observed?num(s.brands)+'개':'미확인')+' / '+(o.market.count===null?'미확인':num(o.market.count)+'개')}/>
    {o.brand.share!==null&&<DataLine label="전체 상품 수 대비 관측 브랜드 수" value={o.brand.share<0.0001?'<0.01%':percent(o.brand.share)}/>}
    <DataLine label="브랜드당 월간 검색량" value={ratio(o.brand.perBrand)}/>
    <DataLine label="브랜드 확인율" value={percent(s?.coverage)}/>
    <div className="op-track" data-empty={s?.coverage==null}>{s?.coverage!=null&&<i style={{width:percent(s.coverage)}}/>}</div>
    <DataLine label="최다 노출 브랜드 집중도" value={percent(s?.concentration)}/>
    <div className="op-track" data-empty={s?.concentration==null}>{s?.concentration!=null&&<i style={{width:percent(s.concentration)}}/>}</div>
    {s&&<p>일반 검색 상위 {s.observed}건 · 고유 상품 {s.unique}개 · 브랜드 정보 누락 {s.missing}개<br/>{s.top.map(b=>b.name+' '+b.hits+'회').join(' · ')}</p>}
    <p className="op-caption">검색량을 관측 브랜드 수로 나눈 참고값입니다. 집중도는 브랜드가 확인된 노출 중 1위의 비중이며, 실제 시장점유율과 다릅니다.</p>
  </div>;
}

type ViewProps={record:DiagnosisDocument; children?:ReactNode; details?:ReactNode; back?:()=>void; onSearch?:(term:string)=>void};
export function OpportunityView({record,children,details,back,onSearch}:ViewProps) {
  const [consult,setConsult]=useState(false);
  const titleId=useId();
  const heading=useRef<HTMLHeadingElement>(null);
  const {input,opportunity,chapters}=record.starter!;
  const o=opportunity!;
  const {ad,market:m}=o;
  const checks=[
    ['돈이 남는가?',ad.unit<=0?'광고 전에도 이익이 남지 않습니다. 원가와 고정비를 먼저 낮추세요.':
      ad.paidUnit<=0?'광고 판매는 손익분기점에 못 미칩니다. 주문당 구매 수량을 높일 구성을 검토하세요.':
      ad.result.totalProfit<=0?'설정한 광고비를 줄여 전량 판매 이익을 확보하세요.':
      ad.remaining<0?'광고 가용액이 부족합니다. 광고 판매 비중을 낮춰 보세요.':'광고 판매도 이익이 남습니다. 실제 주문당 광고비를 확인하세요.'],
    ['시장에서 경쟁할 수 있는가?',o.marketAction],
    ['브랜드로 발전할 여지가 있는가?',o.brand.action],
  ];
  return <div className="op-root op-report">
    <div className="op-heading">
      <div className="op-label">PRODUCT OPPORTUNITY REPORT</div>
      <h1 tabIndex={-1} ref={heading}>이 상품으로 돈을 벌 수 있을까요?</h1>
      <p><b>{record.name}</b> · 대표 키워드 {m.term||'미설정'} · {day(record.createdAt)}
        {back&&<button className="op-link" onClick={()=>document.querySelector<HTMLInputElement>('#op-demand input')?.focus()}>키워드 변경</button>}</p>
    </div>
    <Score o={o}/>
    <p className="op-disclaimer">입력한 비용과 전량 판매를 가정한 결과입니다.{record.examples&&' 비용에 참고값이 포함되어 있습니다.'} CPC와 전환율은 키츠노드 비교용 가정이며 실제 시장 평균이 아닙니다.</p>
    <div className="op-grid">
      <Profit record={record} o={o} editable={!!details}/>
      <Demand o={o} onSearch={onSearch}/>
      <Price o={o} record={record}/>
      <Brands o={o}/>
    </div>
    <div className="op-glass op-conclusion">
      <h2>판매 전 확인할 세 가지</h2>
      {checks.map(([q,a])=><div key={q}><b>{q}</b><p>{a}</p></div>)}
    </div>
    <div className="op-folds">
      {details??<details><summary>재고 일정 및 판매 계획 <ChevronDown/></summary>
        <p>{chapters[1].headline}</p>{chapters[1].items.map(([k,v])=><DataLine key={k} label={k} value={v}/>)}
      </details>}
      <CostDetails input={input}/>
    </div>
    <div className="op-footer">
      {children}
      <button className="op-button op-consult" onClick={()=>setConsult(!consult)} aria-expanded={consult}>
        {consult?'상담 양식 닫기':'전문가와 상품 판매 전략 상담하기'} <ArrowRight/></button>
      {back&&<button className="op-link" data-diagnosis-back onClick={back}><ArrowLeft/> 예상 수익으로 돌아가기</button>}
    </div>
    {consult&&<ConsultationForm titleId={titleId} diagnosis={[record.name,o.verdict,o.reason].join(' · ')}
      report={{name:record.name,type:'STARTER',metrics:[['판매가',won(input.price)],['예상 이익',won(record.profit)],['광고 후 이익',won(ad.result.totalProfit)]],
        checks:checks.map(([,a])=>a),view:()=>heading.current?.focus()}}/>}
  </div>;
}
