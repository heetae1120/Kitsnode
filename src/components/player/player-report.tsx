'use client';
import {useId,useRef,useState,type ReactNode} from 'react';
import Link from 'next/link';
import {won,pct,count,ceilCount,koreanAmount} from '@/lib/player/analysis';
import * as v1 from '@/lib/player/survey-v1';
import {SURVEY_ITEMS,SURVEY_PARTS,SURVEY_PERIODS,PART_ORDER,scaleLabel as answerLabel,type SurveyAnswer} from '@/lib/player/survey';
import {compareReports,consultationSummary,consultationDetails,hasStyle,hasDiscovery,type PlayerSnapshot} from '@/lib/player/document';
import type {Finding} from '@/lib/player/insights';
import {scaleLabel} from '@/lib/player/strategies';
import {ownerLabel} from '@/lib/player/plan';
import {day} from '@/lib/starter-document';
import {ConsultationForm} from '../consultation-form';
import '../starter-report.css';
import './player.css';
import {GrowthChart} from './player-goal';
import {Waterfall} from './player-results';
import {RoasBar} from './player-ads';
import {StyleBars} from './player-style';
import {DiscoverySummaryList,DiscoveryAnswerTable} from './player-discovery';
import {StageStrategies,PlanTimeline} from './player-plan';

const CONSULT_AREAS=['사업 성장 전략','기획·전략','마케팅·광고','조직 운영','브랜딩','상품 기획','비용 구조·수익성','운영자금·재고'] as const;
type ConsultArea=typeof CONSULT_AREAS[number];
const AREA_TO_CONSULT:Record<string,ConsultArea>={profit:'비용 구조·수익성',cash:'운영자금·재고',growth:'사업 성장 전략',ads:'마케팅·광고',inventory:'운영자금·재고',operation:'비용 구조·수익성',market:'상품 기획',marketing:'마케팅·광고',organization:'조직 운영',branding:'브랜딩'};
const PART_TO_CONSULT:Record<string,ConsultArea>={planning:'기획·전략',marketing:'마케팅·광고',organization:'조직 운영',branding:'브랜딩'};

/** Four kinds of basis, always labelled apart: data, survey reading, assumption, still to check. */
function FindingBasis({f}:{f:Finding}){
 const style=[...(f.style??[]),...f.answers];
 return <dl className="pl-basis-list">
  <div><dt>실제 데이터</dt><dd>{f.evidence.join(' / ')}</dd></div>
  {style.length>0&&<div><dt>설문 기반 해석</dt><dd>{style.join(' / ')}</dd></div>}
  {(f.assumptions?.length??0)>0&&<div><dt>가정 기반 계산</dt><dd>{f.assumptions!.join(' / ')}</dd></div>}
  <div><dt>추가 확인</dt><dd>{f.check}</dd></div>
 </dl>;
}

/**
 * BUSINESS GROWTH DIAGNOSTIC REPORT. Same document system as the STARTER report
 * (.sr-doc in starter-report.css): ivory paper, black type, blue accent, profit/loss colours.
 * Five sections; the full survey and detailed inputs stay folded.
 */
export function PlayerReport({s,createdAt,actions,onEdit,previous,consult=true}:{s:PlayerSnapshot;createdAt:string;actions?:ReactNode;onEdit?:()=>void;previous?:{snapshot:PlayerSnapshot;createdAt:string}|null;consult?:boolean}){
 const {goal:g,profit:p,gap,ad,priorities}=s.results;
 const [open,setOpen]=useState(false);
 const consultationId=useId();
 const heading=useRef<HTMLHeadingElement>(null);
 const [applying,setApplying]=useState(false);
 const v2=hasStyle(s);
 /** Step 1 was 사업 이해: section 02 shows that summary (and, for a record that also kept style answers, those too). */
 const discovery=hasDiscovery(s);
 const legacyParts=v2||discovery?[]:(Object.keys(v1.SURVEY_PARTS) as v1.SurveyPart[]).map(part=>v1.summarizePart(part,s.answers as unknown as v1.SurveyAnswers)).filter(x=>x!==null);
 const diff=previous?compareReports(s,previous.snapshot):null;
 const scope=p.partial?'입력 비용 기준 ':'';
 const plan=s.plan;
 return <><article className="sr-doc pl-doc" aria-labelledby="pl-doc-title">
  <b>kitsnode®　 KITSNODE PLAYER</b>
  <h2 ref={heading} id="pl-doc-title" tabIndex={-1}>사업 성장 종합 진단서</h2>
  <small>BUSINESS GROWTH DIAGNOSTIC REPORT</small>
  <h3>{s.goal.business}</h3>
  <p className="pl-doc-meta">진단일 {day(createdAt)}　 실적 기준 최근 {s.business.periodMonths}개월 월평균{s.business.scope==='product'?' · 대표 상품 기준':''}{!discovery&&<>　 운영 스타일 기준 {v2?SURVEY_PERIODS[s.surveyPeriod??'recent-3m']:'이전 설문'}</>}</p>

  <dl className="pl-doc-summary">
   <div><dt>목표까지</dt><dd>{koreanAmount(g.current)} → {koreanAmount(g.target)}</dd></div>
   <div><dt>{scope}월 이익</dt><dd data-loss={p.profit<0}>{won(p.profit)}</dd></div>
   <div><dt>광고 ROAS</dt><dd>{ad.status==='running'?(ad.roas===null?'미확인':pct(ad.roas)):ad.status==='none'?'광고 미운영':'분석 미진행'}</dd></div>
   <div><dt>먼저 점검할 것</dt><dd>{priorities[0]?.title??'확인된 문제 없음'}</dd></div>
  </dl>

  <section aria-labelledby="pl-doc-01">
   <h4 id="pl-doc-01"><b>01</b> BUSINESS OVERVIEW · 현재와 목표</h4>
   <strong className="sr-lead">{g.growthRate===null?`목표까지 연매출 ${koreanAmount(g.gap)} 증가`:`목표 성장률 ${pct(g.growthRate)}`}</strong>
   <GrowthChart g={g} compact/>
   <dl className="pl-doc-grid-5">
    <div><dt>현재 연매출</dt><dd>{won(g.current)}{s.goal.basis==='annualized'&&<small> 월평균 × 12</small>}</dd></div>
    <div><dt>목표 연매출</dt><dd>{won(g.target)}</dd></div>
    <div><dt>목표 기간</dt><dd>{g.months}개월</dd></div>
    <div><dt>매출 단계</dt><dd>{s.scale?scaleLabel(s.scale):'이전 버전 · 미수집'}</dd></div>
    <div><dt>추가 필요 월매출</dt><dd>{won(Math.max(0,gap.monthlyGap))}</dd></div>
   </dl>
  </section>

  {discovery?<section aria-labelledby="pl-doc-02">
   <h4 id="pl-doc-02"><b>02</b> BUSINESS DISCOVERY · 사업의 현재와 원하는 방향</h4>
   <DiscoverySummaryList answers={s.discovery!.answers} compact/>
   <DiscoveryAnswerTable answers={s.discovery!.answers}/>
   <p className="pl-doc-note">사업 이해 단계의 응답을 정리한 내용이며 점수나 평가가 아닙니다.</p>
   {v2&&<><h5>이전 운영 스타일 설문 응답 · {SURVEY_PERIODS[s.surveyPeriod??'recent-3m']}</h5><StyleBars style={s.results.style!} compact/><p className="pl-doc-note">설문 응답이 어느 쪽에 가까운지를 나타내며 점수나 우열, 실제 예산 비중을 뜻하지 않습니다.</p></>}
  </section>:<section aria-labelledby="pl-doc-02">
   <h4 id="pl-doc-02"><b>02</b> BUSINESS STYLE · 우리 회사의 운영 스타일</h4>
   {v2?<>
    <StyleBars style={s.results.style!} compact/>
    {(s.results.questions?.length??0)>0&&<div className="pl-doc-questions"><h5>운영 스타일에서 추가로 확인할 질문</h5><ul>{s.results.questions!.map(q=><li key={q.part}><b>{SURVEY_PARTS[q.part].label} · {q.lean}</b>{q.question}</li>)}</ul></div>}
    <details className="pl-doc-answers"><summary>전체 {SURVEY_ITEMS.length}문항 응답 보기</summary>
     {PART_ORDER.map(part=><table key={part} className="pl-history"><caption>{SURVEY_PARTS[part].label} · A {SURVEY_PARTS[part].a} ↔ B {SURVEY_PARTS[part].b}</caption><tbody>
      {SURVEY_ITEMS.filter(i=>i.part===part).map(i=>{const a=s.answers[i.id] as SurveyAnswer|undefined;return <tr key={i.id}><th>{i.question}</th><td>{a?answerLabel(a):'미응답'}</td><td>{a?.startsWith('a')?i.a:a?.startsWith('b')?i.b:''}</td></tr>;})}
     </tbody></table>)}
    </details>
   </>:<>
    {legacyParts.length===0?<p>설문 응답이 없습니다.</p>:<ul className="pl-dna">{legacyParts.map(part=><li key={part.part}><span>{v1.SURVEY_PARTS[part.part].label}</span><p>{part.sentence}</p></li>)}</ul>}
    <p className="pl-doc-note">이전 설문({s.surveyVersion})으로 진단한 기록입니다. 최신 설문과 문항·분석 축이 달라 퍼센트로 변환하지 않았습니다.</p>
   </>}
   <p className="pl-doc-note">설문 응답이 어느 쪽에 가까운지를 나타내며 점수나 우열, 실제 예산 비중을 뜻하지 않습니다.</p>
  </section>}

  <section aria-labelledby="pl-doc-03">
   <h4 id="pl-doc-03"><b>03</b> PERFORMANCE · 현재 사업의 실제 성과</h4>
   <strong className="sr-hero" data-loss={p.profit<0}>{scope}월평균 이익 {won(p.profit)}</strong>
   <dl className="pl-doc-grid-3">
    <div><dt>월평균 매출</dt><dd>{won(p.sales)}</dd></div>
    <div><dt>{p.partial?'확인된 비용 기준 ':''}이익</dt><dd data-loss={p.profit<0}>{won(p.profit)}</dd></div>
    <div><dt>{scope}이익률</dt><dd data-loss={p.profit<0}>{p.profitRate===null?'—':pct(p.profitRate)}</dd></div>
    <div><dt>현재 광고비</dt><dd>{ad.status==='none'?'광고 미운영':ad.spend===null?(s.business.adSpend===null?'미확인':won(s.business.adSpend)):won(ad.spend)}</dd></div>
    <div><dt>ROAS</dt><dd>{ad.status==='running'?(ad.roas===null?'미확인':pct(ad.roas)):'—'}</dd></div>
    <div><dt>광고 공헌이익</dt><dd data-loss={ad.contribution!==null&&ad.contribution<0}>{ad.status==='running'?(ad.contribution===null?'미확인':won(ad.contribution)):'—'}</dd></div>
   </dl>
   {ad.status==='running'&&<RoasBar roas={ad.roas} breakEven={ad.breakEvenRoas}/>}
   {p.partial&&<p className="pl-doc-note">미확인 비용: {p.unknownLabels.join(', ')}. 0원으로 계산하지 않았습니다.</p>}
   <p className="pl-doc-note">대표 키워드 {s.market?.term||'미확인'} · 월 검색량 {s.market?.status==='found'&&s.market.volume?`${s.market.volume}회 (${s.market.date} 조회)`:s.market?.status==='failed'?'조회 실패 · 미확인':'미확인'}{ad.rateBasis==='business-average'?` · 광고 공헌이익은 광고 상품의 공헌이익률을 사업 평균(${pct(ad.rate??0)})과 같다고 가정한 추정입니다.`:''}</p>
  </section>

  <section className="pl-doc-priority" aria-labelledby="pl-doc-04">
   <h4 id="pl-doc-04"><b>04</b> GROWTH DIAGNOSIS · 다음 성장을 위한 핵심 점검 사항</h4>
   {priorities.length===0?<p>현재 입력한 데이터에서는 손실, 자금 부족, 광고 손실처럼 먼저 점검할 문제가 확인되지 않았습니다.</p>:
   <ol>{priorities.map((f,i)=><li key={f.title} data-kind={f.kind}>
    <span className="pl-doc-rank">{i+1}</span>
    <div><strong>{f.title}{f.kind==='unverified'&&<small> · 추가 확인 필요</small>}</strong><FindingBasis f={f}/></div>
   </li>)}</ol>}
   {s.scale&&<StageStrategies scale={s.scale} strategies={s.results.strategies??[]} compact/>}
  </section>

  <section className="pl-doc-plan" aria-labelledby="pl-doc-05">
   <h4 id="pl-doc-05"><b>05</b> 90-DAY ACTION PLAN · 앞으로 90일간 집중할 과제</h4>
   {plan?<>
    <strong className="sr-lead">{plan.problem}</strong>
    <dl className="pl-doc-grid-3">
     <div><dt>최근 사례 또는 수치</dt><dd>{plan.evidence.trim()?plan.evidence:'미확인'}{plan.evidence.trim()&&<small> {plan.evidenceSource==='diagnosis'?'진단 결과':'직접 작성'}</small>}</dd></div>
     <div><dt>2주 내 첫 행동</dt><dd>{plan.firstAction.trim()||'미작성'}</dd></div>
     <div><dt>실행 책임자</dt><dd>{ownerLabel(plan)}</dd></div>
    </dl>
    <PlanTimeline plan={plan}/>
   </>:<p className="pl-plan-empty"><b>계획 미작성</b>{s.rules?'진단 화면의 ‘90일 실행 계획 작성하기’에서 나중에 작성할 수 있어요. 작성하면 새 진단서로 저장됩니다.':'이전 버전 진단서에는 실행 계획 항목이 없습니다.'}</p>}
  </section>

  <details className="pl-doc-details" open={open} onToggle={e=>setOpen((e.target as HTMLDetailsElement).open)}>
   <summary>세부 분석 보기</summary>
   <Waterfall p={p} compact/>
   <h5>성장 조건 (현재 판매 단가 유지 가정)</h5>
   <p>목표 월평균 매출 {won(gap.monthlyTarget)} · {gap.additionalUnits!==null&&gap.additionalUnits>0?`매월 약 ${count(ceilCount(gap.additionalUnits))}개 추가 판매 필요`:gap.requiredUnits!==null?`목표 월 판매량 약 ${count(ceilCount(gap.requiredUnits))}개`:'판매량 기준 미확인'}. 검색량은 검색 횟수이며 구매 고객 수나 시장 점유율이 아닙니다.</p>
   {s.results.findings.length>priorities.length&&<><h5>그 밖의 교차 분석</h5><ul>{s.results.findings.filter(f=>!priorities.some(x=>x.title===f.title)).map(f=><li key={f.title}><b>{f.title}</b> — {f.evidence.join(' / ')}. {f.check}</li>)}</ul></>}
   <h5>입력 기준</h5>
   <p>월평균 매출 {won(p.sales)} · 판매 수량 {p.units===null?'미확인':`${count(Math.round(p.units))}개${p.unitsBasis==='estimated'?' (추정)':''}`} · 평균 판매가 {p.price===null?'미확인':won(p.price)} · {p.lines.map(l=>`${l.label} ${l.value===null?'미확인':won(l.value)}${l.partial?' (일부 항목 미확인)':''}`).join(' · ')}{s.business.inventory!==null?` · 재고 ${count(s.business.inventory)}개`:''}{s.business.cash!==null?` · 운영자금 ${won(s.business.cash)}`:''}</p>
   {ad.status==='running'&&<p>광고 매출 {ad.revenue===null?'미확인':won(ad.revenue)} · 광고 주문 {ad.orders===null?'미확인':`${count(ad.orders)}건`} · CPA {ad.cpa===null?'—':won(ad.cpa)} · CPC {ad.cpc===null?'—':won(ad.cpc)} · CVR {ad.cvr===null?'—':pct(ad.cvr,2)}</p>}
   <p className="pl-doc-note">계산 로직 버전 {s.logic} · {discovery?`사업 이해 설문 버전 ${s.discovery!.version}`:`설문 버전 ${s.surveyVersion}`}{s.rules?` · 분석 규칙 ${s.rules}`:''}{s.strategyVersion?` · 전략 매핑 ${s.strategyVersion}`:''}. 저장된 진단서는 저장 당시의 입력값과 결과를 그대로 보관합니다.</p>
  </details>

  {previous!==undefined&&<section aria-labelledby="pl-doc-history">
   <h4 id="pl-doc-history"><b>+</b> 이전 진단과 비교</h4>
   {!diff?<p>같은 사업의 이전 진단서가 없어 비교할 데이터가 부족합니다.</p>:<>
    <p>{day(previous!.createdAt)} 진단과 비교</p>
    <table className="pl-history"><thead><tr><th>지표</th><th>이전</th><th>이번</th><th>변화</th></tr></thead><tbody>{diff.rows.map(r=><tr key={r.label}><th>{r.label}</th><td>{r.before===null?'—':r.unit==='won'?won(r.before):pct(r.before)}</td><td>{r.now===null?'—':r.unit==='won'?won(r.now):pct(r.now)}</td><td data-loss={r.delta!==null&&r.delta<0}>{r.delta===null?'—':(r.delta>0?'+':'')+(r.unit==='won'?won(r.delta):pct(r.delta)+'p')}</td></tr>)}
     {diff.styles?.map(st=><tr key={st.part}><th>{st.label} · {st.pole}</th><td>{st.before===null?'—':st.before+'%'}</td><td>{st.now===null?'—':st.now+'%'}</td><td>{st.now===null||st.before===null?'—':(st.now-st.before>0?'+':'')+(st.now-st.before)+'%p'}</td></tr>)}
    </tbody></table>
    {!diff.styles&&!discovery&&<p className="pl-doc-note">{diff.sameSurvey?'운영 스타일 비율을 계산할 수 없는 기록이 있어 비교하지 않았습니다.':'설문 버전이 달라 운영 스타일 비율은 같은 척도로 비교하지 않았습니다.'}</p>}
    {diff.changedAnswers!==null&&<p className="pl-doc-note">운영 방식 응답 변경 {diff.changedAnswers}문항</p>}
    {diff.plan&&<p className="pl-doc-note">이전 90일 계획 ‘{diff.plan.problem}’ · {diff.plan.metric||'지표 미정'} {diff.plan.before||'미확인'} → 목표 {diff.plan.target||'미정'}{diff.plan.now?` · 이번 진단의 현재값 ${diff.plan.now}`:' · 같은 지표의 이번 값이 없어 결과를 비교하지 않았습니다.'}</p>}
   </>}
  </section>}

  {actions}
  {onEdit&&<div className="sr-actions"><button type="button" className="mp-secondary" onClick={onEdit}>진단 조건 수정하기</button></div>}
  {consult&&<section className="pl-consult" aria-labelledby="pl-consult-title">
  <h4 id="pl-consult-title"><span>사업의 현재를 확인했습니다.</span><em>이제, 다음 성장을 함께 설계해 볼까요?</em></h4>
  <p>운영 방식과 실제 사업 데이터를 바탕으로,<br/>우리 사업에 필요한 전략을 더 깊이 살펴봅니다.</p>
  <div className="sr-actions">{applying?<a href={'#'+consultationId}>상담 신청으로 돌아가기</a>:<button type="button" className="mp-primary" onClick={()=>setApplying(true)}>전문가와 성장 전략 상담하기 →</button>}<Link href="/tools/">진단 종료하기</Link></div>
  </section>}
 </article>
 {consult&&applying&&<ConsultBlock titleId={consultationId} s={s} view={()=>{heading.current?.focus();heading.current?.scrollIntoView({block:'center'});}}/>}</>;
}
function ConsultBlock({s,view,titleId}:{titleId:string;s:PlayerSnapshot;view:()=>void}){
 const suggested=[...new Set([...s.results.priorities.map(f=>AREA_TO_CONSULT[f.area]),s.plan?.source==='strategy'?PART_TO_CONSULT[s.plan.ref]:undefined].filter((x):x is ConsultArea=>!!x))];
 const [areas,setAreas]=useState<string[]>([]);
 const details=consultationDetails(s);
 return <ConsultationForm titleId={titleId} diagnosis={consultationSummary(s)} details={details} support={areas} report={{
   name:s.goal.business,type:'PLAYER',view,metrics:[['월평균 매출',won(s.results.profit.sales)],['입력 비용 기준 월 이익',won(s.results.profit.profit)]],
   checks:s.results.priorities.map(f=>f.title),plan:details.pains,
 }}>
   <fieldset className="pl-consult-areas"><legend>상담 받고 싶은 분야 <small>선택</small></legend>
    {suggested.length>0&&<p>진단에서 확인된 분야 · {suggested.join(', ')}</p>}
    {CONSULT_AREAS.map(area=><label key={area}><input type="checkbox" checked={areas.includes(area)} onChange={e=>setAreas(e.target.checked?[...areas,area]:areas.filter(x=>x!==area))}/>{area}</label>)}
   </fieldset>
 </ConsultationForm>;
}
