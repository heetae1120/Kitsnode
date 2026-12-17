import {keys as entryKeys,labels as entryLabels,indicators,observation,reviewLabel,change,notices,type Rival} from './starter-entry';
import {metricText,saleScenario} from './starter-finance';
import {day,num,won as amount} from './starter-document';
import {scoreKeys,scoreLabels} from './starter-opportunity';
import {formatRange,type CountRange} from './naver-keywords';
import {PDFDocument,rgb,type PDFPage} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import {diagnosisAnalysis} from './diagnosis-analysis';
import type {DiagnosisDocument} from './diagnosis-document';
import {won,pct,count,ceilCount,koreanAmount} from './player/analysis';
import * as v1 from './player/survey-v1';
import {SURVEY_PARTS,SURVEY_PERIODS,PART_ORDER,styleSummary} from './player/survey';
import {hasStyle,hasDiscovery} from './player/document';
import {discoverySummary} from './player/discovery';
import {scaleLabel,isRevenueStage,STAGES} from './player/strategies';
import {ownerLabel,PLAN_PHASES} from './player/plan';

/** Compose a selectable-text document from the calculated evidence, never a page image. */
export async function createDiagnosisPdf(r:DiagnosisDocument,fontBytes:Uint8Array){
 const doc=await PDFDocument.create();doc.registerFontkit(fontkit);
 const font=await doc.embedFont(fontBytes);
 doc.setTitle(`${r.name} · 판매 및 광고 운영 진단서`);doc.setAuthor('KITSNODE');
 const ink=rgb(23/255,43/255,77/255), muted=rgb(73/255,97/255,126/255);
 const accent=rgb(184/255,63/255,21/255),positive=rgb(32/255,60/255,112/255),red=rgb(173/255,35/255,65/255);
 const paper=rgb(1,1,1),line=rgb(208/255,220/255,234/255);
 const glyphWidths=new Map<string,number>();
 const width=595.28,height=841.89,margin=44;let page!:PDFPage,y=0;
 function newPage(label:string){page=doc.addPage([width,height]);page.drawRectangle({x:0,y:0,width,height,color:paper});page.drawText('KITSNODE',{x:margin,y:height-46,size:17,font,color:ink});page.drawText(label,{x:margin,y:height-70,size:9,font,color:muted});y=height-108;}
 function text(value:string,size=11,color=ink){
  const maxWidth=width-margin*2;let current='',currentWidth=0;
  const output=()=>{if(y<65)newPage('ANALYSIS / CONTINUED');page.drawText(current,{x:margin,y,size,font,color});y-=size*1.65;current='';currentWidth=0;};
  const advance=(ch:string)=>{const key=size+':'+ch;let value=glyphWidths.get(key);if(value===undefined){value=font.widthOfTextAtSize(ch,size);glyphWidths.set(key,value);}return value;};
  for(const token of value.replace(/[\r\t]/g,' ').split(/(\n|[ ]+)/)){
   if(token==='\n'){output();continue;}if(!token)continue;
   const spaces=/^[ ]+$/.test(token),chunk=spaces?' ':token;
   if(spaces&&!current)continue;
   const measure=Array.from(chunk).reduce((sum,ch)=>sum+advance(ch),0);
   if(currentWidth+measure>maxWidth&&current){output();if(spaces)continue;}
   for(const ch of chunk){const w=advance(ch);if(currentWidth+w>maxWidth)output();current+=ch;currentWidth+=w;}
  }
  if(current)output();
 }
 function section(label:string){y-=14;if(y<110)newPage('ANALYSIS / CONTINUED');page.drawLine({start:{x:margin,y},end:{x:width-margin,y},thickness:.6,color:line});y-=25;text(label,12,accent);y-=4;}
 if(r.player){
  const s=r.player,g=s.results.goal,p=s.results.profit,gap=s.results.gap,ad=s.results.ad,pos=positive;
  const ko=(v:number)=>koreanAmount(v),wn=(v:number|null)=>v===null?'미확인':won(v),pc=(v:number|null)=>v===null?'—':pct(v);
  const scope=p.partial?'입력 비용 기준 ':'';
  doc.setTitle(s.goal.business+' · 사업 성장 종합 진단서');
  newPage('PLAYER / BUSINESS GROWTH DIAGNOSTIC REPORT');
  text('사업 성장 종합 진단서',21);
  text(s.goal.business+' · 진단일 '+day(r.createdAt),13);
  text(`분석 기준 최근 ${s.business.periodMonths}개월 월평균${s.business.scope==='product'?' · 대표 상품 기준':''} · 현재 연매출 ${ko(g.current)}${s.goal.basis==='annualized'?' (월평균 × 12)':''} · 목표 ${ko(g.target)} · ${g.months}개월`,9,muted);
  const v2=hasStyle(s);
  section('01  BUSINESS OVERVIEW · 현재와 목표');
  text(g.growthRate===null?`목표까지 연매출 ${ko(g.gap)} 증가`:`목표 성장률 ${pct(g.growthRate)}`,19);
  text(`현재 연매출 ${won(g.current)}${s.goal.basis==='annualized'?' (월평균 × 12)':''}  /  목표 연매출 ${won(g.target)}  /  목표 기간 ${g.months}개월`,10);
  text(`매출 단계 ${s.scale?scaleLabel(s.scale):'이전 버전 · 미수집'}  /  추가 필요 월매출 ${won(Math.max(0,gap.monthlyGap))}`,10);
  text(g.pathKind==='compound'?`목표 경로는 매월 ${pct(g.monthlyCompound??0,2)}씩 일정하게 성장한다고 가정한 값이며 예상 매출이 아닙니다.`:'목표 경로는 같은 금액씩 늘어난다고 가정한 값이며 예상 매출이 아닙니다.',9,muted);
  if(hasDiscovery(s)){
   // Step 1 was 사업 이해: its short summary, current → wished direction, never a score.
   section('02  BUSINESS DISCOVERY · 사업의 현재와 원하는 방향');
   for(const group of discoverySummary(s.discovery!.answers)){
    y-=4;text(group.title,11);
    for(const row of group.rows)text(row.next===undefined?`${row.label}: ${row.value}`:`${row.label}: 현재 ${row.value} → 희망 ${row.next}`,10,muted);
   }
   text('사업 이해 단계의 응답을 정리한 내용이며 점수나 평가가 아닙니다.',9,muted);
   if(v2){y-=4;text('이전 운영 스타일 설문 응답',11);for(const part of PART_ORDER)text(styleSummary(s.results.style![part]),10,muted);}
  }else{
  section('02  BUSINESS STYLE · 우리 회사의 운영 스타일');
  if(v2){
   text(`응답 기준 ${SURVEY_PERIODS[s.surveyPeriod??'recent-3m']} · 응답이 어느 쪽에 가까운지 나타내는 비율이며 점수나 우열이 아닙니다.`,9,muted);
   const barW=width-margin*2,strong=accent,soft=line,even=muted;
   for(const part of PART_ORDER){
    const st=s.results.style![part],pp=SURVEY_PARTS[part];
    y-=8;if(y<120)newPage('ANALYSIS / CONTINUED');
    text(pp.label,11);
    if(st.a===null||st.b===null){text(`운영 스타일을 분석하기 위한 응답이 더 필요합니다. (유효 응답 ${st.valid}개)`,10,muted);y-=4;continue;}
    const left=`${pp.a} ${st.a}%`,right=`${pp.b} ${st.b}%`;
    page.drawText(left,{x:margin,y,size:10,font,color:ink});
    page.drawText(right,{x:width-margin-font.widthOfTextAtSize(right,10),y,size:10,font,color:ink});
    y-=14;
    const aw=barW*st.a/100,col=(side:'a'|'b')=>st.a===st.b?even:(side==='a'?st.a!>st.b!:st.b!>st.a!)?strong:soft;
    if(aw>0)page.drawRectangle({x:margin,y,width:aw,height:7,color:col('a')});
    if(barW-aw>0)page.drawRectangle({x:margin+aw,y,width:barW-aw,height:7,color:col('b')});
    page.drawLine({start:{x:margin+barW/2,y:y-2},end:{x:margin+barW/2,y:y+9},thickness:.6,color:ink});
    y-=16;
    text(st.line,9,muted);
    if(st.na)text(`해당 경험 없음 ${st.na}문항은 계산에서 제외했습니다.`,8,muted);
    y-=4;
   }
  }else{
   const parts=(Object.keys(v1.SURVEY_PARTS) as v1.SurveyPart[]).map(part=>v1.summarizePart(part,s.answers as unknown as v1.SurveyAnswers)).filter(x=>x!==null);
   if(!parts.length)text('설문 응답이 없습니다.',10);
   parts.forEach(part=>{text(v1.SURVEY_PARTS[part.part].label,11);text(part.sentence,10,muted);y-=4;});
   text(`이전 설문(${s.surveyVersion})으로 진단한 기록입니다. 최신 설문과 문항·분석 축이 달라 퍼센트로 변환하지 않았습니다.`,9,muted);
  }
  }
  section('03  PERFORMANCE · 현재 사업의 실제 성과');
  text(`${scope}월평균 이익 ${won(p.profit)}`,19,p.profit<0?red:pos);
  text(`월평균 매출 ${won(p.sales)}  /  ${p.partial?'확인된 ':''}월평균 총비용 ${won(p.knownCosts)}  /  ${scope}이익률 ${pc(p.profitRate)}`,10);
  if(ad.status==='none')text('광고 미운영',10);
  else if(ad.status==='skipped')text(`현재 광고비 ${wn(s.business.adSpend)}  /  광고 분석 미진행`,10);
  else text(`현재 광고비 ${wn(ad.spend)}  /  ROAS ${ad.roas===null?'미확인':pct(ad.roas)}  /  손익분기 ROAS ${ad.breakEvenRoas===null?(ad.rateNonPositive?'계산 불가':'미확인'):pct(ad.breakEvenRoas)}  /  광고 공헌이익 ${wn(ad.contribution)}`,10,ad.contribution!==null&&ad.contribution<0?red:ink);
  if(p.partial)text(`미확인 비용: ${p.unknownLabels.join(', ')}. 0원으로 계산하지 않았습니다.`,9,muted);
  text(`대표 키워드 ${s.market?.term||'미확인'} · 월 검색량 ${s.market?.status==='found'&&s.market.volume?`${s.market.volume}회 (조회일 ${s.market.date})`:s.market?.status==='failed'?'조회 실패 · 미확인':'미확인'}. 세금과 입력하지 않은 비용은 반영하지 않아 순이익이 아닙니다.`,9,muted);
  section('04  GROWTH DIAGNOSIS · 다음 성장을 위한 핵심 점검 사항');
  if(!s.results.priorities.length)text('현재 입력한 데이터에서는 손실, 자금 부족, 광고 손실처럼 먼저 점검할 문제가 확인되지 않았습니다.',11);
  s.results.priorities.forEach((f,i)=>{
   text(`${i+1}. ${f.title}${f.kind==='unverified'?' · 추가 확인 필요':''}`,12,accent);
   text('실제 데이터: '+f.evidence.join(' / '),10);
   const st=[...(f.style??[]),...f.answers];if(st.length)text('설문 기반 해석: '+st.join(' / '),10);
   if(f.assumptions?.length)text('가정 기반 계산: '+f.assumptions.join(' / '),10);
   text('추가 확인: '+f.check,10,muted);y-=6;
  });
  const stage=s.scale?.stage;
  if(isRevenueStage(stage)&&(s.results.strategies?.length??0)>0){
   text(`${STAGES[stage].label} · 운영 스타일별 참고 전략`,11);
   s.results.strategies!.forEach(st=>text(`${SURVEY_PARTS[st.part].label} (${st.leanLabel}) — ${st.text}`,10));
   text('함께 검토할 만한 과제이며 문제를 확정한 결과가 아닙니다. 단계별 전략 문구는 최신 설문에 맞춰 새로 구성한 초안입니다.',8,muted);
  }
  section('05  90-DAY ACTION PLAN · 앞으로 90일간 집중할 과제');
  const plan=s.plan;
  if(!plan)text(s.rules?'계획 미작성 · 진단 화면에서 나중에 작성할 수 있습니다.':'이전 버전 진단서에는 실행 계획 항목이 없습니다.',11,muted);
  else{
   text(plan.problem,14);
   text(`최근 사례 또는 수치: ${plan.evidence.trim()||'미확인'}`,10);
   text(`2주 내 첫 행동: ${plan.firstAction.trim()||'미작성'}  /  실행 책임자: ${ownerLabel(plan)}`,10);
   PLAN_PHASES.forEach(ph=>text(`${ph.range} ${ph.label}: ${plan.phases[ph.key].trim()||'세부 내용 미작성'}`,10,muted));
   text(`90일 뒤 지표: ${plan.metric.trim()||'지표 미정'}  ·  현재 ${plan.current.trim()||'미확인'} → 목표 ${plan.target.trim()||'미정'}`,11,accent);
  }
  y-=8;if(y<120)newPage('ANALYSIS / CONTINUED');text(`계산 로직 버전 ${s.logic} · ${hasDiscovery(s)?`사업 이해 설문 버전 ${s.discovery!.version}`:`설문 버전 ${s.surveyVersion}`}${s.rules?` · 분석 규칙 ${s.rules}`:''}. 입력값을 바탕으로 한 계산이며 매출, 이익, 광고 성과를 보장하지 않습니다.`,8,muted);
  const pages=doc.getPages();pages.forEach((pg,i)=>pg.drawText(`KITSNODE PLAYER · ${i+1} / ${pages.length}`,{x:margin,y:30,size:8,font,color:muted}));
  return new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'});
 }
 if(r.starter?.finance){
  const {finance:f,input:p,chapters}=r.starter;
  const value=(v:number)=>v<0?amount(-v)+' 손실':amount(v);
  doc.setTitle(r.name+' · 수익 구조 진단서');
  newPage('STARTER / PROFITABILITY');
  text('지금 조건으로 판매를 시작해도 될까요?',20);
  text(r.name+' · '+day(r.createdAt)+' · '+f.version+' · 판매가 '+amount(p.price)+' × '+num(p.quantity)+'개',10,muted);
  section('종합 진단 결과');
  text(f.grade+'등급    '+f.score+' / 100점',23,positive);
  text(f.message,13);
  for(const risk of f.risks.slice(1))text(risk,11,red);
  if(f.explanation)text('계산점수 기준 '+f.original+'등급 · '+f.explanation,10,red);
  text('먼저 할 일 · '+f.advice[0].title,11,positive);
  y-=8;
  for(const [i,m] of f.metrics.entries()){
   const {points,ratio}=metricText(m);
   const basis=['개당 이익률','손익분기 판매 비율','잔여 자금 비율'][i];
   text(m.label+'   '+m.grade+'    '+num(m.earned)+' / '+m.weight+'점    ·    '+points+' / 100    ·    '+basis+' '+ratio,11);
   page.drawRectangle({x:margin,y:y+6,width:width-2*margin,height:4,color:line});
   page.drawRectangle({x:margin,y:y+6,width:(width-2*margin)*m.score/100,height:4,color:positive});
   y-=12;
  }
  text('키츠노드 자체 기준입니다. 점수는 성공 확률이나 수요 예측을 의미하지 않습니다.',9,muted);
  section('그래서, 얼마를 벌 수 있을까요?');
  text('전량 판매 예상 이익 '+value(f.profit)+' · 최종 이익률 '+num(f.netRate)+'%',16,f.profit<0?red:positive);
  text('총매출 '+amount(f.revenue)+' · 매입비 '+amount(f.purchase)+' · 판매 관련 비용 '+amount(f.selling)+' · 고정비 '+amount(f.fixed));
  text('한 개 판매 후 '+value(f.contribution)+' · 제작비와 인증비 배분 후 개당 '+value(f.unit));
  text('개당 변동비 '+amount(f.variable)+' · 원가 '+amount(p.cost)+' · 수수료 '+amount(f.fee)+' ('+num(p.feePercent)+'%)',10,muted);
  text('개당 배송·물류비 '+amount(p.logistics)+' · 포장비 '+amount(p.packaging)+' · 예상 반품비 '+amount(p.returns)+(p.returnRate!==undefined?' ('+num(p.returnRate)+'% × '+amount(p.returnHandling!)+')':''),10,muted);
  text('광고비와 입력하지 않은 세금 등은 제외했습니다.'+(r.examples?' 추가 비용에 참고값이 포함되어 있습니다.':''),10,muted);
  section('판매를 시작하고 얼마가 남을까요?');
  text('총예산 '+amount(p.available)+' · 초기 필수 지출 '+amount(f.initial)+' · '+(f.shortfall?'부족 자금 '+amount(f.shortfall):'잔여 운영자금 '+amount(f.remaining)),12);
  text('상품 매입비 '+amount(f.purchase)+' · 제작비 '+amount(p.fixed)+' · 인증비 '+amount(p.certification)+(f.shortfall?' · 최대 매입 '+num(f.capacity!)+'개':''),10);
  text('반품, 정산 지연과 재발주에 대비한 운영자금을 남겨 두세요.',10,muted);
  newPage('STARTER / BREAK-EVEN');
  text('몇 개부터 이익이 생길까요?',19);
  text('손익분기 '+(f.breakEven===null?'도달 불가':num(f.breakEven)+'개')+' · '+(f.firstProfit===null?'보유 재고 내 이익 없음':num(f.firstProfit)+'개부터 이익 발생'),13,positive);
  text('고정비를 회수하는 수량입니다. 미판매 재고와 정산 시차에 따라 현금 회수 시점은 달라집니다.',10,muted);
  section('판매 비율별 비교 가정 · 실제 판매량 예측과 구분');
  for(const portion of [25,50,75,100]){
   const row=saleScenario(f,p,portion);
   text(portion+'% · 판매 '+num(row.sold)+'개 · 누적 손익 '+value(row.result)+' · 남은 재고 '+num(row.left)+'개 ('+amount(row.stock)+')',11);
  }
  section('지금 가장 먼저 바꿔야 할 것은?');
  for(const [i,a] of f.advice.entries()){
   text((i+1)+'. '+a.title,13,positive);
   text(a.detail,10,muted);
   if(a.after!==null)text('전량 판매 이익 '+value(f.profit)+' → '+value(a.after)+' · '+(a.delta!>=0?'증가 ':'감소 ')+amount(Math.abs(a.delta!)),11);
   y-=10;
  }
  text('각 개선안은 한 가지 조건만 변경한 가정이며 실제 판매 가능 가격은 별도로 확인하세요.',10,muted);
  section('재고 및 재발주 일정');
  text([chapters[1].headline,...chapters[1].items.map(([k,v])=>k+' '+v)].join(' / '),10);
  const pages=doc.getPages();
  pages.forEach((pg,i)=>pg.drawText('KITSNODE STARTER · '+(i+1)+' / '+pages.length,{x:margin,y:30,size:8,font,color:muted}));
  return new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'});
 }
 if(r.starter?.entry){
  const {entry:e,chapters,input}=r.starter;
  const s=e.sample,ads=s?.ads,c=e.comparison;
  const earnings=(n:number)=>n<0?amount(-n)+' 손실':amount(n);
  doc.setTitle(r.name+' · 시장 진입 진단서');
  newPage('STARTER / MARKET ENTRY REPORT');
  text(e.term+', 지금 진입해도 될까요?',20);
  text(r.name+' · '+day(r.createdAt)+' 진단 · '+e.version,10,muted);
  section(e.state+(e.grade?' · '+e.grade+' '+e.total+' / 100점':''));
  text(e.verdict,16);
  text(e.reason);
  if(notices[e.status])text(notices[e.status]);
  text('광고비 제외 개당 예상 이익 '+earnings(e.unit),14);
  text('먼저 할 일 · '+e.action);
  if(s){
   section('시장 수요와 경쟁 여건');
   text((e.previous?'이전 승인 자료 · ':'')+observation(s),10);
   text('표본 '+s.sample+' · '+s.method+' · 기한 '+s.expiresAt.slice(0,10),9,muted);
   for(const k of entryKeys)text(entryLabels[k]+' ('+e.weights[k]+'%)   '+
     (e.scores[k]===null?e.reasons[k]:e.grades[k]+' '+e.scores[k]+'점')+
     (k==='price'?'':'   / 비교어 '+s.metrics[k].n+'개'),11);
   text(indicators(s).map(([label,value])=>label+' '+value).join('   /   '));
   text('검색 횟수는 관심의 규모입니다. 키츠노드의 등급은 성공 확률과 별개입니다.',9,muted);
  }
  section('가격과 비용');
  text('내 판매가 '+amount(e.price)+' · 전량 판매 이익 '+earnings(r.profit),13);
  if(ads && c && s){
   text('네이버 쇼핑검색광고 '+ads.count+'개 · '+(s.pages?'1~2페이지 확인':'페이지 확인 미완료')+' · 중앙값 '+amount(ads.median));
   text('최저가 '+amount(ads.low.price)+' · '+(ads.low.brand||'')+' '+ads.low.title);
   text('최고가 '+amount(ads.high.price)+' · '+(ads.high.brand||'')+' '+ads.high.title);
   text('평균가 '+amount(c.averagePrice)+' · 내 가격은 '+(c.difference===0?'평균과 동일':'평균보다 '+amount(Math.abs(c.difference))+' ('+num(Math.abs(c.percent))+'%) '+(c.difference>0?'높음':'낮음'))+' · 평균가 적용 시 개당 '+earnings(c.averageProfit));
  }else if(s?.organic)text('일반 상품 참고가 '+s.organic.count+'개 · 최저 '+amount(s.organic.low.price)+' · 평균 '+amount(s.organic.average)+' · 최고 '+amount(s.organic.high.price));
  if(!ads && e.pricing){
   const p=e.pricing;
   text('손실을 피하는 최저 판매가 '+(p.minimum===null?'산정 불가':amount(p.minimum))+' · 개당 판매 수수료 '+amount(p.fee)+' · 이익률 '+num(p.rate)+'%',11,positive);
   text('내 상품 가격별 예상 이익 · 광고비 제외',10,muted);
   for(const row of p.cases){
    const label=row.percent===0?'현재 가격':num(Math.abs(row.percent))+'% '+(row.percent<0?'인하':'인상');
    text(label+' · 판매가 '+amount(row.price)+' · 개당 '+earnings(row.unit),10);
   }
  }
  text('재고 '+num(r.quantity)+'개 · 상품 원가 '+amount(input.cost)+' · 수수료 '+num(input.feePercent)+'% · 물류 '+amount(input.logistics)+' · 포장 '+amount(input.packaging)+' · 반품 '+amount(input.returns)+' · 고정비 합계 '+amount(input.fixed+input.certification),10);
  text('총매출 '+amount(r.sales)+' · 총비용 '+amount(r.costs)+(r.examples?' · 비용에 참고값 포함':''),10);
  text([chapters[1].headline,...chapters[1].items.map(([k,v])=>k+' '+v)].join(' / '),10,muted);
  function printPeriods(row:Pick<Rival,'week'|'month'>){
    const periods=[row.week,row.month].map((v,i)=>v?(i?'30일 ':'7일 ')+change(v.delta)+'건 · 하루 평균 '+change(v.daily)+'건':'').filter(Boolean);
    if(periods.length)text(periods.join('     /     '),10,muted);
  }
  if(s?.rivals.length){
   newPage('STARTER / COMPETITORS');
   text('어떤 브랜드에 리뷰가 쌓일까요?',19);
   text(observation(s),10);
   text('일반 검색 '+s.products+'개 중 브랜드 식별 '+s.identified+'개 · 상위 3개 브랜드 비중 '+num(100*s.concentration!)+'%',10);
   text(reviewLabel(s)+' · 7일 표본 '+s.rivals.filter(v=>v.week).length+'개 · 30일 표본 '+s.rivals.filter(v=>v.month).length+'개',10);
   text('표본 내 고유 상품 수 순입니다. 각 브랜드의 첫 번째 노출 상품만 비교합니다.',9,muted);
   for(const row of s.rivals){
    if(y<128)newPage('STARTER / COMPETITORS');
    y-=7;
    text(row.brand+' · '+row.title,11,positive);
    text(amount(row.price)+(row.total===null?'':' · 누적 리뷰 '+num(row.total)+'건')+' · 최초 관측 '+row.first,10);
    printPeriods(row);
   }
  }
  if(s?.reviewLeaders?.length){
   newPage('STARTER / REVIEWS');
   section('누적 리뷰가 많은 상품 · 브랜드별 1개');
   text(observation(s),10,muted);
   text('동급 상품 '+s.products+'개 중 브랜드별 누적 리뷰 최다 상품 기준입니다. 집계 방식 · '+reviewLabel(s),10);
   for(const [index,row] of s.reviewLeaders.entries()){
    if(y<112)newPage('STARTER / REVIEWS');
    y-=7;
    text((index+1)+'. '+row.brand+' · '+row.title,11,positive);
    text('누적 리뷰 '+num(row.total)+'건 · 판매가 '+amount(row.price)+' · 최초 관측 '+row.first,10);
    printPeriods(row);
   }
  }
  const pages=doc.getPages();
  pages.forEach((pg,i)=>pg.drawText('KITSNODE STARTER · '+(i+1)+' / '+pages.length,{x:margin,y:30,size:8,font,color:muted}));
  return new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'});
 }
 if(r.starter?.opportunity){
  const {input,chapters,opportunity:o}=r.starter;
  const {market:m,brand,ad,ads}=o;
  const earnings=(value:number)=>value<0?amount(-value)+' 손실':amount(value);
  const balance=ad.remaining<0?'예산 초과 '+amount(-ad.remaining):'잔여 '+amount(ad.remaining);
  const s=m.sample;
  const ratio=(range:CountRange|null)=>{
   if(!range)return '미확인';
   const format=(v:number)=>v.toLocaleString('ko-KR',{maximumSignificantDigits:5});
   return (range.min===range.max?format(range.min):format(range.min)+'~'+format(range.max))+'회';
  };
  const percentage=(n?:number|null)=>n==null?'미확인':num(n*100)+'%';
  doc.setTitle(r.name+' · 종합 상품 진단서');
  newPage('STARTER / PRODUCT OPPORTUNITY REPORT');
  text('이 상품으로 돈을 벌 수 있을까요?',21);
  text(r.name+' · 대표 키워드 '+(m.term||'미설정')+' · '+day(r.createdAt),12);
  section('판매 판단 · '+o.version);
  text(o.verdict,18);
  text(o.reason);
  text(o.total===null?'종합 점수 보류 · 평가 항목 '+o.earned+' / '+o.possible+'점':'종합 점수 '+o.total+' / 100점',14);
  for(const key of scoreKeys){
   text(scoreLabels[key]+'    '+(o.scores[key]??'미평가')+' / '+o.weights[key],10);
   page.drawRectangle({x:260,y:y+16,width:260,height:6,color:line});
   if(o.scores[key])page.drawRectangle({x:260,y:y+16,width:260*o.scores[key]/o.weights[key],height:6,color:positive});
  }
  text('키츠노드 자체 잠정 평가입니다. 미평가 항목은 0점으로 합산하지 않습니다.',9,muted);
  section('수익성 · '+num(r.quantity)+'개 전량 판매 가정');
  text('광고 전 '+earnings(r.profit)+'   /   광고 후 '+earnings(ad.result.totalProfit),16);
  text('개당 '+earnings(ad.unit)+' · '+(ad.marginRate<0?'손실률 ':'이익률 ')+percentage(Math.abs(ad.marginRate))+' · 광고 판매 시 개당 '+earnings(ad.paidUnit));
  text('판매가 '+amount(input.price)+' · 매입 원가 '+amount(input.cost)+' · 수수료 '+num(input.feePercent)+'%',10);
  text('개당 배송 '+amount(input.logistics)+' · 포장 '+amount(input.packaging)+' · 반품 '+amount(input.returns)+' / 제작비 '+amount(input.fixed)+' · 인증비 '+amount(input.certification),10);
  text('총매출 '+amount(r.sales)+' · 총비용 '+amount(r.costs)+' · 초기 예산 '+amount(input.available)+(r.examples?' · 참고값 포함':''),10);
  section('광고 수익성 · '+ad.source);
  text('CPC '+amount(ad.cpc)+' · 전환율 '+num(ad.rate)+'% · 주문당 '+num(ad.units)+'개 · 주문당 광고비 '+amount(ad.orderCost));
  text('손익분기 CPC '+(ad.breakCpc===null?'산출 불가':num(ad.breakCpc)+'원')+' · 손익분기 전환율 '+(ad.breakRate===null?'산출 불가':num(ad.breakRate)+'%'));
  text('매입·고정비 차감 후 가용액 '+amount(Math.max(0,ad.available))+' · 광고비 '+amount(ad.result.spend)+' · '+balance,10);
  text((ad.mode==='share'?'광고 판매 비중 '+num(ad.value)+'%':'정액 광고비')+' 가정입니다. 운영자금은 별도로 확인하세요.',9,muted);
  newPage('STARTER / MARKET & BRAND');
  section('시장 수요와 경쟁 강도');
  text('최근 30일 '+(m.volume?formatRange(m.volume)+'회':'미확인')+' · PC '+(m.pc?formatRange(m.pc):'미확인')+' / 모바일 '+(m.mobile?formatRange(m.mobile):'미확인'));
  text('상품 수 '+(m.count===null?'미확인':num(m.count)+'개')+' · 상품당 검색량 '+ratio(o.density));
  text('네이버 검색광고 '+(m.searchedAt?day(m.searchedAt):'미확인')+' · 일반 쇼핑 검색 '+(m.shoppedAt?day(m.shoppedAt):'미확인')+' · 검색 횟수와 구매자 수는 다릅니다.',9,muted);
  section('시장 판매 가격');
  text('내 판매가 '+amount(input.price)+' · '+(ads?ads.source+' '+ads.device+' '+day(ads.date):'쇼핑검색광고 자료 미확인'));
  const prices=ads?.prices??s?.prices;
  if(prices)text((ads?.prices?'동급 광고':'일반 쇼핑 참고용')+' '+prices.count+'개 · 최저 '+amount(prices.min)+' · 평균 '+amount(prices.average)+' · 최고 '+amount(prices.max)+' · 중앙 '+amount(prices.median),10);
  text(o.marketAction,10,muted);
  section('브랜드화 가능성 · 별도 참고 지표');
  text(brand.verdict,15);
  if(s)text('조사 '+s.observed+'건 · 고유 상품 '+s.unique+'개 · 관측 브랜드 '+s.brands+'개 · 브랜드 누락 '+s.missing+'개',10);
  text('확인율 '+percentage(s?.coverage)+' · 상위 브랜드 집중도 '+percentage(s?.concentration)+' · 관측 브랜드당 검색량 '+ratio(brand.perBrand),10);
  if(s?.top.length)text(s.top.map(row=>row.name+' '+row.hits+'회').join(' · '),10);
  text(brand.action,10,muted);
  section('재고 일정과 판매 계획');
  text(chapters[1].headline,13);
  for(const [key,value] of chapters[1].items)text(key+'   '+value,10);
  text('입력한 비용과 비교 가정에 따른 결과입니다. 실제 수익이나 판매 성공을 보장하지 않습니다.',9,muted);
  return new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'});
 }
 if(r.starter){
  doc.setTitle(r.name+' · 상품 판매 종합 진단서');
  newPage('STARTER / PRODUCT SALES DIAGNOSTIC REPORT');
  text('상품 판매 종합 진단서',21);
  text('종합 점수 · 경쟁 강도 · 가격 경쟁력 · 브랜드화 가능성 미분석',9,muted);
  text(r.name+' · '+day(r.createdAt)+' · '+r.months+'개월 / '+num(r.quantity)+'개',13);
  r.starter.chapters.forEach((c,index)=>{
   if(index===2)newPage('STARTER / 시장 수요와 종합 진단');
   section('0'+(index+1)+'  '+c.title);
   text(c.headline,index===0?19:14);
   for(let i=0;i<c.items.length;i+=2)text(c.items.slice(i,i+2).map(([k,v])=>k+'  '+v).join('     /     '),10);
   const bars=c.bars??[];
   const lo=Math.min(0,...bars.map(b=>b[1])),hi=Math.max(0,...bars.map(b=>b[1]));
   const scale=280/(hi-lo||1);
   for(const [k,v] of bars){
    if(y<75)newPage('STARTER');
    page.drawRectangle({x:260,y,width:280,height:6,color:line});
    if(v)page.drawRectangle({x:260+(Math.min(0,v)-lo)*scale,y,width:Math.abs(v)*scale,height:6,color:v<0?red:accent});
    text(k+'   '+num(v)+(index===1?'개':'원'),10);
   }
   text(c.note,10,muted);
  });
  return new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'});
 }
 const money=(v:number)=>`${Math.round(v).toLocaleString('ko-KR')}원`,a=diagnosisAnalysis(r);
 newPage('BUSINESS DIAGNOSIS / 01 · 먼저 보는 결과');
 const o=a.outcome,resultColor=o.status==='positive'?positive:o.status==='negative'?red:accent;
 text('현재 네이버 기준으로',27);
 text(o.status==='positive'?'플러스에 가까워요.':o.status==='negative'?'마이너스에 가까워요.':'판단을 보류해요.',30,resultColor);y-=10;
 text(r.name.slice(0,120),14);text(new Date(r.createdAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}),9,muted);y-=12;text(o.summary,11);
 if(o.afterProfit!==null){y-=10;text(`광고 후 전체 손익 · 계산상  ${money(o.afterProfit)}`,17,resultColor);text(`한 개당 남는 금액 · 계산상  ${money(o.perUnit!)}`,11,muted);}
 section('판매금액과 비용 비교 · 전량 판매 가정');
 const bars=[{label:'계획 판매금액',value:r.sales,color:ink},{label:'입력한 판매 비용',value:r.costs,color:muted},...(o.adBudget!==null?[{label:'가정한 검색광고비',value:o.adBudget,color:accent},{label:'광고 후 손익 · 계산상',value:o.afterProfit!,color:resultColor}]:[])];
 const maxBar=Math.max(1,...bars.map(v=>Math.abs(v.value))),barWidth=width-2*margin;
 for(const bar of bars){if(y<110)newPage('BUSINESS DIAGNOSIS / 비교 계속');const amount=money(bar.value);page.drawText(bar.label,{x:margin,y,size:10,font,color:ink});page.drawText(amount,{x:width-margin-font.widthOfTextAtSize(amount,11),y,size:11,font,color:bar.color});y-=17;page.drawRectangle({x:margin,y,width:barWidth,height:8,color:line});if(bar.value!==0)page.drawRectangle({x:margin,y,width:barWidth*Math.abs(bar.value)/maxBar,height:8,color:bar.color});y-=25;}
 text('막대 길이는 금액의 크기이며, 손익의 +/−는 금액으로 구분합니다.',8,muted);
 if(o.scenarios.length){section('클릭 비용이 달라진다면?');text('구매 비율과 판매수량을 고정하고 CPC만 바꾼 참고 계산',9,muted);y-=8;const column=barWidth/3;
  o.scenarios.forEach((v,i)=>{const x=margin+column*i;page.drawText(v.label,{x,y,size:9,font,color:muted});page.drawText(money(v.profit),{x,y:y-23,size:15,font,color:v.profit<0?red:positive});});y-=46;
 }
 newPage('BUSINESS DIAGNOSIS / 02 · 판단 근거와 다음 행동');
 text(o.status==='positive'?'플러스 여유를 확인하는 순서':o.status==='negative'?'마이너스 가능성을 줄이는 점검':'판단에 필요한 자료부터 확인',23,resultColor);y-=14;
 section('01 · 계산 조건과 출처');o.conditions.forEach(v=>{text(v,10,muted);y-=5;});
 text('미입력 비용과 실제 광고비를 반영하면 결과가 달라집니다. 매출·광고 성과를 보장하지 않습니다.',9,muted);
 if(r.examples)text('참고 비용이 포함되어 있습니다. 실제 계약 비용으로 재진단하세요.',9,muted);
 text(`${r.months>0?r.months+'개월':'기간 미설정'} · ${r.quantity.toLocaleString('ko-KR')}개 전량 판매 가정`,10,muted);
 text(`총 판매금액 ${money(r.sales)} / 판매 비용 ${money(r.costs)}`,12);
 text(`광고 전 이익 ${money(r.profit)} / 고정비 배분 개당 이익 ${money(r.profit/r.quantity)}`,12);
 text(`계산상 광고비 상한 ${money(r.marketing)} · 판매 후 이익 기준`,11,muted);
 section('02 · 판단 근거');a.findings.forEach((v,i)=>{text(`${i+1}. ${v}`,11);y-=7;});
 const k=r.analysis?.keyword;
 if(k){text(`CPC 출처: ${k.source}`,9,muted);text(`검색량: ${k.volume?(k.volume.min===k.volume.max?k.volume.min.toLocaleString('ko-KR'):`${k.volume.min.toLocaleString('ko-KR')}~${k.volume.max.toLocaleString('ko-KR')}`)+'회 / 월 · '+k.device:'미확인'}`,9,muted);}
 section('03 · 우선 실행안');a.actions.forEach((v,i)=>{text(`${i+1}. ${v}`,11);y-=6;});
 newPage('BUSINESS DIAGNOSIS / 03 · 경쟁 상품과 확인 과제');
 text('광고 시장 비교와 다음 행동',24);y-=10;
 a.market.forEach(v=>{text(v,11);y-=6;});
 const ads=r.analysis?.ads,snapshot=ads?.status==='ready'?ads.snapshot:undefined;
 section('04 · 확인된 광고 상품');
 if(snapshot){text(`검색어: ${snapshot.keyword} · PC 통합검색 · 조회 당시 노출 순서`,10,muted);text(`확인 시각: ${new Date(snapshot.observedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}`,9,muted);y-=8;
  for(const item of snapshot.items){text(`광고 ${item.rank} · ${item.title.slice(0,160)}`,12);text(`리뷰 ${item.reviewCount||'확인 불가'} / 별점 ${item.rating??'확인 불가'}`,10,muted);text(`구매 ${item.purchaseCount||'확인 불가'} / 찜 ${item.wishCount||'확인 불가'}`,10,muted);text(item.dailySales!=null?`일간 판매 ${item.dailySales.toLocaleString('ko-KR')}개`:item.weeklySales!=null?`주간 판매 ${item.weeklySales.toLocaleString('ko-KR')}개`:'일간·주간 판매량 확인 안 됨',10,muted);y-=14;}
 }else{text(ads?.status==='loading'?'광고 상품 조회가 완료되지 않은 상태의 진단서입니다. 조회 완료 후 다시 다운로드하세요.':'광고 상품을 확보하지 못해 경쟁 비교를 보류했습니다.',11);if(ads?.error)text(ads.error.slice(0,200),10,muted);}
 section('05 · 추가로 확인할 사항');
 text('실제 CPC와 구매 비율, 광고 후 개당 이익을 같은 기간으로 측정해야 합니다. 가격만으로 경쟁력을 판단하지 말고 리뷰의 구매 근거와 상품 차별점도 함께 확인하세요.',11);
 if(snapshot&&!snapshot.items.some(v=>v.dailySales!=null||v.weeklySales!=null))text('기간별 판매량이 공개되지 않아 경쟁 상품의 판매 속도와 시장 점유율은 판단하지 않았습니다. 누적 구매 수를 일간·주간 수치로 환산하지 않습니다.',11);
 const pages=doc.getPages();pages.forEach((p,i)=>p.drawText(`KITSNODE · ${i+1} / ${pages.length}`,{x:margin,y:30,size:8,font,color:muted}));
 const bytes=await doc.save();return new Blob([new Uint8Array(bytes)],{type:'application/pdf'});
}


