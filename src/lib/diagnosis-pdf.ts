import {day,num} from './starter-document';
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
 const paper=!!(r.starter||r.player);
 const white=paper?rgb(.09,.09,.09):rgb(.96,.95,.92),muted=paper?rgb(.36,.35,.32):rgb(.74,.73,.7),orange=paper?rgb(.2,.28,.87):rgb(1,.353,.122),green=rgb(.28,.83,.58),red=paper?rgb(.71,.14,.2):rgb(1,.45,.48),black=paper?rgb(.96,.95,.92):rgb(.043,.043,.043),line=paper?rgb(.84,.82,.78):rgb(.21,.21,.21);
 const glyphWidths=new Map<string,number>();
 const width=595.28,height=841.89,margin=44;let page!:PDFPage,y=0;
 function newPage(label:string){page=doc.addPage([width,height]);page.drawRectangle({x:0,y:0,width,height,color:black});page.drawText('KITSNODE',{x:margin,y:height-46,size:17,font,color:white});page.drawText(label,{x:margin,y:height-70,size:9,font,color:muted});y=height-108;}
 function text(value:string,size=11,color=white){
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
 function section(label:string){y-=14;if(y<110)newPage('ANALYSIS / CONTINUED');page.drawLine({start:{x:margin,y},end:{x:width-margin,y},thickness:.6,color:line});y-=25;text(label,12,orange);y-=4;}
 if(r.player){
  const s=r.player,g=s.results.goal,p=s.results.profit,gap=s.results.gap,ad=s.results.ad,pos=rgb(.12,.42,.27);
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
   const barW=width-margin*2,strong=rgb(.2,.28,.87),soft=rgb(.74,.77,.95),even=rgb(.47,.53,.91);
   for(const part of PART_ORDER){
    const st=s.results.style![part],pp=SURVEY_PARTS[part];
    y-=8;if(y<120)newPage('ANALYSIS / CONTINUED');
    text(pp.label,11);
    if(st.a===null||st.b===null){text(`운영 스타일을 분석하기 위한 응답이 더 필요합니다. (유효 응답 ${st.valid}개)`,10,muted);y-=4;continue;}
    const left=`${pp.a} ${st.a}%`,right=`${pp.b} ${st.b}%`;
    page.drawText(left,{x:margin,y,size:10,font,color:white});
    page.drawText(right,{x:width-margin-font.widthOfTextAtSize(right,10),y,size:10,font,color:white});
    y-=14;
    const aw=barW*st.a/100,col=(side:'a'|'b')=>st.a===st.b?even:(side==='a'?st.a!>st.b!:st.b!>st.a!)?strong:soft;
    if(aw>0)page.drawRectangle({x:margin,y,width:aw,height:7,color:col('a')});
    if(barW-aw>0)page.drawRectangle({x:margin+aw,y,width:barW-aw,height:7,color:col('b')});
    page.drawLine({start:{x:margin+barW/2,y:y-2},end:{x:margin+barW/2,y:y+9},thickness:.6,color:white});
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
  else text(`현재 광고비 ${wn(ad.spend)}  /  ROAS ${ad.roas===null?'미확인':pct(ad.roas)}  /  손익분기 ROAS ${ad.breakEvenRoas===null?(ad.rateNonPositive?'계산 불가':'미확인'):pct(ad.breakEvenRoas)}  /  광고 공헌이익 ${wn(ad.contribution)}`,10,ad.contribution!==null&&ad.contribution<0?red:white);
  if(p.partial)text(`미확인 비용: ${p.unknownLabels.join(', ')}. 0원으로 계산하지 않았습니다.`,9,muted);
  text(`대표 키워드 ${s.market?.term||'미확인'} · 월 검색량 ${s.market?.status==='found'&&s.market.volume?`${s.market.volume}회 (조회일 ${s.market.date})`:s.market?.status==='failed'?'조회 실패 · 미확인':'미확인'}. 세금과 입력하지 않은 비용은 반영하지 않아 순이익이 아닙니다.`,9,muted);
  section('04  GROWTH DIAGNOSIS · 다음 성장을 위한 핵심 점검 사항');
  if(!s.results.priorities.length)text('현재 입력한 데이터에서는 손실, 자금 부족, 광고 손실처럼 먼저 점검할 문제가 확인되지 않았습니다.',11);
  s.results.priorities.forEach((f,i)=>{
   text(`${i+1}. ${f.title}${f.kind==='unverified'?' · 추가 확인 필요':''}`,12,orange);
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
   text(`90일 뒤 지표: ${plan.metric.trim()||'지표 미정'}  ·  현재 ${plan.current.trim()||'미확인'} → 목표 ${plan.target.trim()||'미정'}`,11,orange);
  }
  y-=8;if(y<120)newPage('ANALYSIS / CONTINUED');text(`계산 로직 버전 ${s.logic} · ${hasDiscovery(s)?`사업 이해 설문 버전 ${s.discovery!.version}`:`설문 버전 ${s.surveyVersion}`}${s.rules?` · 분석 규칙 ${s.rules}`:''}. 입력값을 바탕으로 한 계산이며 매출, 이익, 광고 성과를 보장하지 않습니다.`,8,muted);
  const pages=doc.getPages();pages.forEach((pg,i)=>pg.drawText(`KITSNODE PLAYER · ${i+1} / ${pages.length}`,{x:margin,y:30,size:8,font,color:muted}));
  return new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'});
 }
 if(r.starter){
  doc.setTitle(r.name+' · 상품 판매 종합 진단서');
  newPage('STARTER / PRODUCT SALES DIAGNOSTIC REPORT');
  text('상품 판매 종합 진단서',21);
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
    if(v)page.drawRectangle({x:260+(Math.min(0,v)-lo)*scale,y,width:Math.abs(v)*scale,height:6,color:v<0?red:orange});
    text(k+'   '+num(v)+(index===1?'개':'원'),10);
   }
   text(c.note,10,muted);
  });
  return new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'});
 }
 const money=(v:number)=>`${Math.round(v).toLocaleString('ko-KR')}원`,a=diagnosisAnalysis(r);
 newPage('BUSINESS DIAGNOSIS / 01 · 먼저 보는 결과');
 const o=a.outcome,resultColor=o.status==='positive'?green:o.status==='negative'?red:orange;
 text('현재 네이버 기준으로',27);
 text(o.status==='positive'?'플러스에 가까워요.':o.status==='negative'?'마이너스에 가까워요.':'판단을 보류해요.',30,resultColor);y-=10;
 text(r.name.slice(0,120),14);text(new Date(r.createdAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}),9,muted);y-=12;text(o.summary,11);
 if(o.afterProfit!==null){y-=10;text(`광고 후 전체 손익 · 계산상  ${money(o.afterProfit)}`,17,resultColor);text(`한 개당 남는 금액 · 계산상  ${money(o.perUnit!)}`,11,muted);}
 section('판매금액과 비용 비교 · 전량 판매 가정');
 const bars=[{label:'계획 판매금액',value:r.sales,color:white},{label:'입력한 판매 비용',value:r.costs,color:muted},...(o.adBudget!==null?[{label:'가정한 검색광고비',value:o.adBudget,color:orange},{label:'광고 후 손익 · 계산상',value:o.afterProfit!,color:resultColor}]:[])];
 const maxBar=Math.max(1,...bars.map(v=>Math.abs(v.value))),barWidth=width-2*margin;
 for(const bar of bars){if(y<110)newPage('BUSINESS DIAGNOSIS / 비교 계속');const amount=money(bar.value);page.drawText(bar.label,{x:margin,y,size:10,font,color:white});page.drawText(amount,{x:width-margin-font.widthOfTextAtSize(amount,11),y,size:11,font,color:bar.color});y-=17;page.drawRectangle({x:margin,y,width:barWidth,height:8,color:line});if(bar.value!==0)page.drawRectangle({x:margin,y,width:barWidth*Math.abs(bar.value)/maxBar,height:8,color:bar.color});y-=25;}
 text('막대 길이는 금액의 크기이며, 손익의 +/−는 금액으로 구분합니다.',8,muted);
 if(o.scenarios.length){section('클릭 비용이 달라진다면?');text('구매 비율과 판매수량을 고정하고 CPC만 바꾼 참고 계산',9,muted);y-=8;const column=barWidth/3;
  o.scenarios.forEach((v,i)=>{const x=margin+column*i;page.drawText(v.label,{x,y,size:9,font,color:muted});page.drawText(money(v.profit),{x,y:y-23,size:15,font,color:v.profit>0?green:red});});y-=46;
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


