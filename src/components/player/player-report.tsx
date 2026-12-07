'use client';
import {useState,type ReactNode} from 'react';
import Link from 'next/link';
import {won,pct,count,ceilCount,koreanAmount} from '@/lib/player/analysis';
import {SURVEY_PARTS,summarizePart,type SurveyPart} from '@/lib/player/survey';
import {compareReports,consultationSummary,type PlayerSnapshot} from '@/lib/player/document';
import {day} from '@/lib/starter-document';
import {ConsultationForm} from '../health-intake';
import '../starter-report.css';
import './player.css';
import {GrowthChart} from './player-goal';
import {Waterfall} from './player-results';
import {RoasBar} from './player-ads';

const CONSULT_AREAS=['사업 성장 전략','상품 기획 및 개선','상품 수익성','가격 구조','브랜딩','팝업 및 오프라인 고객 접점','광고 및 마케팅','사업 운영 방식'] as const;
const AREA_TO_CONSULT:Record<string,typeof CONSULT_AREAS[number]>={profit:'상품 수익성',cash:'사업 운영 방식',growth:'사업 성장 전략',ads:'광고 및 마케팅',inventory:'사업 운영 방식',operation:'가격 구조',market:'상품 기획 및 개선'};

/**
 * BUSINESS GROWTH DIAGNOSTIC REPORT. Same document system as the STARTER report
 * (.sr-doc in starter-report.css): ivory paper, black type, blue accent, profit/loss colours.
 */
export function PlayerReport({s,createdAt,actions,onEdit,previous,consult=true}:{s:PlayerSnapshot;createdAt:string;actions?:ReactNode;onEdit?:()=>void;previous?:{snapshot:PlayerSnapshot;createdAt:string}|null;consult?:boolean}){
 const {goal:g,profit:p,gap,ad,priorities}=s.results;
 const [open,setOpen]=useState(false);
 const parts=(Object.keys(SURVEY_PARTS) as SurveyPart[]).map(part=>summarizePart(part,s.answers)).filter(x=>x!==null);
 const diff=previous?compareReports(s,previous.snapshot):null;
 const scope=p.partial?'입력 비용 기준 ':'';
 return <article className="sr-doc pl-doc" aria-labelledby="pl-doc-title">
  <b>kitsnode®　 KITSNODE PLAYER</b>
  <h2 id="pl-doc-title" tabIndex={-1}>사업 성장 종합 진단서</h2>
  <small>BUSINESS GROWTH DIAGNOSTIC REPORT</small>
  <h3>{s.goal.business}</h3>
  <p className="pl-doc-meta">진단일 {day(createdAt)}　 분석 기준 최근 {s.business.periodMonths}개월 월평균{s.business.scope==='product'?' · 대표 상품 기준':''}　 현재 연매출 {koreanAmount(g.current)}{s.goal.basis==='annualized'?' (월평균 × 12)':''}　 목표 {koreanAmount(g.target)} · {g.months}개월</p>

  <dl className="pl-doc-summary">
   <div><dt>목표까지</dt><dd>{koreanAmount(g.current)} → {koreanAmount(g.target)}</dd></div>
   <div><dt>{scope}월 이익</dt><dd data-loss={p.profit<0}>{won(p.profit)}</dd></div>
   <div><dt>광고 ROAS</dt><dd>{ad.status==='running'?(ad.roas===null?'미확인':pct(ad.roas)):ad.status==='none'?'광고 미운영':'분석 미진행'}</dd></div>
   <div><dt>먼저 점검할 것</dt><dd>{priorities[0]?.title??'확인된 문제 없음'}</dd></div>
  </dl>

  <section aria-labelledby="pl-doc-01">
   <h4 id="pl-doc-01"><b>01</b> GROWTH TARGET · 현재와 목표</h4>
   <strong className="sr-lead">{g.growthRate===null?`목표까지 연매출 ${koreanAmount(g.gap)} 증가`:`목표 성장률 ${pct(g.growthRate)}`}</strong>
   <GrowthChart g={g} compact/>
   <dl><div><dt>현재 연매출</dt><dd>{won(g.current)}</dd></div><div><dt>목표 연매출</dt><dd>{won(g.target)}</dd></div><div><dt>목표 기간</dt><dd>{g.months}개월</dd></div><div><dt>추가 필요 월매출</dt><dd>{won(Math.max(0,gap.monthlyGap))}</dd></div></dl>
  </section>

  <section aria-labelledby="pl-doc-02">
   <h4 id="pl-doc-02"><b>02</b> BUSINESS DNA · 우리 사업의 운영 방식</h4>
   {parts.length===0?<p>설문 응답이 없습니다.</p>:<ul className="pl-dna">{parts.map(part=><li key={part.part}>
    <span>{SURVEY_PARTS[part.part].label}</span><p>{part.sentence}</p>
   </li>)}</ul>}
   <p className="pl-doc-note">설문은 운영 방식에 대한 응답이며 점수나 우열을 뜻하지 않습니다.</p>
  </section>

  <section aria-labelledby="pl-doc-03">
   <h4 id="pl-doc-03"><b>03</b> PROFITABILITY · 현재 사업의 수익 구조</h4>
   <strong className="sr-hero" data-loss={p.profit<0}>{scope}월평균 이익 {won(p.profit)}</strong>
   <dl><div><dt>월평균 매출</dt><dd>{won(p.sales)}</dd></div><div><dt>{p.partial?'확인된 ':''}월평균 총비용</dt><dd>{won(p.knownCosts)}</dd></div><div><dt>{scope}이익률</dt><dd data-loss={p.profit<0}>{p.profitRate===null?'—':pct(p.profitRate)}</dd></div></dl>
   {p.partial&&<p className="pl-doc-note">미확인 비용: {p.unknownLabels.join(', ')}. 0원으로 계산하지 않았습니다.</p>}
  </section>

  <section aria-labelledby="pl-doc-04">
   <h4 id="pl-doc-04"><b>04</b> GROWTH &amp; MARKET · 다음 성장에 필요한 조건</h4>
   <strong className="sr-lead">{gap.additionalUnits!==null&&gap.additionalUnits>0?`매월 약 ${count(ceilCount(gap.additionalUnits))}개 추가 판매 필요`:gap.requiredUnits!==null?`목표 월 판매량 약 ${count(ceilCount(gap.requiredUnits))}개`:'판매량 기준 미확인'}</strong>
   <dl><div><dt>목표 월평균 매출</dt><dd>{won(gap.monthlyTarget)}</dd></div><div><dt>대표 키워드</dt><dd>{s.market?.term||'미확인'}</dd></div><div><dt>월 검색량</dt><dd>{s.market?.status==='found'&&s.market.volume?`${s.market.volume}회 (${s.market.date})`:s.market?.status==='failed'?'조회 실패 · 미확인':'미확인'}</dd></div></dl>
   <p className="pl-doc-note">현재 판매 단가 유지 가정. 검색량은 검색 횟수이며 구매 고객 수나 시장 점유율이 아닙니다.</p>
  </section>

  <section aria-labelledby="pl-doc-05">
   <h4 id="pl-doc-05"><b>05</b> MARKETING PERFORMANCE · 현재 광고 수익성</h4>
   {ad.status==='none'?<p>광고 미운영</p>:ad.status==='skipped'?<p>광고 분석 미진행</p>:<>
    <strong className="sr-lead" data-loss={ad.contribution!==null&&ad.contribution<0}>{ad.contribution===null?'광고 공헌이익 미확인':`광고비 차감 후 공헌이익 ${won(ad.contribution)}`}</strong>
    <RoasBar roas={ad.roas} breakEven={ad.breakEvenRoas}/>
    <dl><div><dt>월평균 광고비</dt><dd>{ad.spend===null?'미확인':won(ad.spend)}</dd></div><div><dt>ROAS</dt><dd>{ad.roas===null?'미확인':pct(ad.roas)}</dd></div><div><dt>손익분기 ROAS</dt><dd>{ad.breakEvenRoas===null?(ad.rateNonPositive?'계산 불가':'미확인'):pct(ad.breakEvenRoas)}</dd></div></dl>
    {ad.rateBasis==='business-average'&&<p className="pl-doc-note">광고 상품의 공헌이익률을 사업 평균({pct(ad.rate??0)})과 같다고 가정한 추정입니다.</p>}
   </>}
  </section>

  <section className="pl-doc-priority" aria-labelledby="pl-doc-06">
   <h4 id="pl-doc-06"><b>06</b> PRIORITY ACTION · 다음 성장을 위한 핵심 점검 사항</h4>
   {priorities.length===0?<p>현재 입력한 데이터에서는 손실, 자금 부족, 광고 손실처럼 먼저 점검할 문제가 확인되지 않았습니다.</p>:
   <ol>{priorities.map((f,i)=><li key={f.title} data-kind={f.kind}>
    <span className="pl-doc-rank">{i+1}</span>
    <div><strong>{f.title}{f.kind==='unverified'&&<small> · 추가 확인 필요</small>}</strong>
     <dl><div><dt>근거</dt><dd>{[...f.evidence,...f.answers].join(' / ')}</dd></div><div><dt>확인할 내용</dt><dd>{f.check}</dd></div></dl>
    </div>
   </li>)}</ol>}
  </section>

  <details className="pl-doc-details" open={open} onToggle={e=>setOpen((e.target as HTMLDetailsElement).open)}>
   <summary>세부 분석 보기</summary>
   <Waterfall p={p} compact/>
   {s.results.findings.length>priorities.length&&<><h5>그 밖의 교차 분석</h5><ul>{s.results.findings.filter(f=>!priorities.includes(f)&&!priorities.some(x=>x.title===f.title)).map(f=><li key={f.title}><b>{f.title}</b> — {f.evidence.join(' / ')}. {f.check}</li>)}</ul></>}
   <h5>입력 기준</h5>
   <p>월평균 매출 {won(p.sales)} · 판매 수량 {p.units===null?'미확인':`${count(Math.round(p.units))}개${p.unitsBasis==='estimated'?' (추정)':''}`} · 평균 판매가 {p.price===null?'미확인':won(p.price)} · {p.lines.map(l=>`${l.label} ${l.value===null?'미확인':won(l.value)}${l.partial?' (일부 항목 미확인)':''}`).join(' · ')}{s.business.inventory!==null?` · 재고 ${count(s.business.inventory)}개`:''}{s.business.cash!==null?` · 운영자금 ${won(s.business.cash)}`:''}</p>
   {ad.status==='running'&&<p>광고 매출 {ad.revenue===null?'미확인':won(ad.revenue)} · 광고 주문 {ad.orders===null?'미확인':`${count(ad.orders)}건`} · CPA {ad.cpa===null?'—':won(ad.cpa)} · CPC {ad.cpc===null?'—':won(ad.cpc)} · CVR {ad.cvr===null?'—':pct(ad.cvr,2)}</p>}
   <p className="pl-doc-note">계산 로직 버전 {s.logic} · 설문 버전 {s.surveyVersion}. 저장된 진단서는 저장 당시의 입력값과 결과를 그대로 보관합니다.</p>
  </details>

  {previous!==undefined&&<section aria-labelledby="pl-doc-history">
   <h4 id="pl-doc-history"><b>+</b> 이전 진단과 비교</h4>
   {!diff?<p>같은 사업의 이전 진단서가 없어 비교할 데이터가 부족합니다.</p>:<>
    <p>{day(previous!.createdAt)} 진단과 비교 · 운영 방식 응답 변경 {diff.changedAnswers}문항</p>
    <table className="pl-history"><thead><tr><th>지표</th><th>이전</th><th>이번</th><th>변화</th></tr></thead><tbody>{diff.rows.map(r=><tr key={r.label}><th>{r.label}</th><td>{r.before===null?'—':r.unit==='won'?won(r.before):pct(r.before)}</td><td>{r.now===null?'—':r.unit==='won'?won(r.now):pct(r.now)}</td><td data-loss={r.delta!==null&&r.delta<0}>{r.delta===null?'—':(r.delta>0?'+':'')+(r.unit==='won'?won(r.delta):pct(r.delta)+'p')}</td></tr>)}</tbody></table>
   </>}
  </section>}

  {actions}
  {onEdit&&<div className="sr-actions"><button type="button" className="mp-secondary" onClick={onEdit}>진단 조건 수정하기</button></div>}
  {consult&&<ConsultBlock s={s}/>}
 </article>;
}

function ConsultBlock({s}:{s:PlayerSnapshot}){
 const [open,setOpen]=useState(false);
 const suggested=[...new Set(s.results.priorities.map(f=>AREA_TO_CONSULT[f.area]).filter(Boolean))];
 const [areas,setAreas]=useState<string[]>(suggested);
 return <section className="pl-consult" aria-labelledby="pl-consult-title">
  <h4 id="pl-consult-title"><span>사업의 현재를 확인했습니다.</span><em>이제, 다음 성장을 설계할 차례입니다.</em></h4>
  <p>숫자로 확인한 사업의 현재부터, 혼자 판단하기 어려웠던 성장의 방향까지. 키츠노드와 함께 더 깊이 살펴보세요.</p>
  <div className="sr-actions"><button type="button" className="mp-primary" aria-expanded={open} onClick={()=>setOpen(!open)}>전문가와 성장 전략 상담하기 →</button><Link href="/tools/">진단 종료하기</Link></div>
  {open&&<div className="pl-consult-form">
   <fieldset className="pl-consult-areas"><legend>상담 받고 싶은 분야 {suggested.length>0&&<small>· 진단 결과에서 확인된 분야를 먼저 선택해 두었어요</small>}</legend>
    {CONSULT_AREAS.map(area=><label key={area}><input type="checkbox" checked={areas.includes(area)} onChange={e=>setAreas(e.target.checked?[...areas,area]:areas.filter(x=>x!==area))}/>{area}</label>)}
   </fieldset>
   <p className="pl-doc-note">아래 ‘진단 요약 제공’에 동의한 경우에만 사업명, 매출·이익, 목표, 광고 결과, 우선 점검 사항을 요약한 글(500자 이내)이 상담 신청과 함께 전달됩니다. 설문 원문과 세부 입력값은 전달하지 않습니다.</p>
   <ConsultationForm diagnosis={consultationSummary(s)} extra={areas.length?{support:areas.slice(0,8)}:undefined}/>
  </div>}
 </section>;
}
