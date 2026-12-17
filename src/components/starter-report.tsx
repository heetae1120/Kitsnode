'use client';
import {useId,useRef,useState,type ReactNode} from 'react';
import Link from 'next/link';
import type {DiagnosisDocument} from '@/lib/diagnosis-document';
import {day,num,won} from '@/lib/starter-document';
import {ConsultationForm} from './consultation-form';
import {FinanceView} from './starter-finance-view';
import {EntryView} from './starter-entry-view';
import {OpportunityView} from './starter-opportunity-view';
import './starter-report.css';

export function handoff(record:DiagnosisDocument,resume=false){
 sessionStorage.setItem('starter-transfer',JSON.stringify({record,resume,at:Date.now()}));
}
export function Rediagnose({record,label='다시 진단하기'}:{record:DiagnosisDocument;label?:string}){
 const [failed,setFailed]=useState(false);
 return <><button type="button" className="mp-secondary" onClick={()=>{
  try{handoff(record);location.assign((process.env.NEXT_PUBLIC_BASE_PATH||'')+'/tools/starter/');}
  catch{setFailed(true);}
 }}>{label}</button>{failed&&<p role="alert">브라우저 임시 저장 권한을 확인해 주세요.</p>}</>;
}
export function StarterReport({record:r,children,back,market}:{record:DiagnosisDocument;children?:ReactNode;back?:()=>void;market?:(search?:boolean)=>void}){
 const [consult,setConsult]=useState(false);
 const consultationId=useId();
 const heading=useRef<HTMLHeadingElement>(null);
 const data=r.starter;
 if(!data)return <section><h2>{r.name}</h2><p>이전 형식의 진단서 · 상품 기회 점수 미분석 · 예상 이익 {won(r.profit)}</p><p>{r.priority} · {r.action}</p>{children}</section>;
 if(data.finance)return <FinanceView record={r}>{children}<Rediagnose record={r} label="입력 조건 변경하기"/></FinanceView>;
 if(data.entry)return <EntryView record={r}>{children}<Rediagnose record={r}/></EntryView>;
 if(data.opportunity)return <OpportunityView record={r}>{children}<Rediagnose record={r}/></OpportunityView>;
 const {chapters,input}=data;
 const summary=[r.name,'판매가 '+won(input.price),'원가 '+won(input.cost),'예산 '+won(input.available),...chapters.map(c=>c.headline),data.market?.term,data.ad&&'광고비 '+won(data.ad.result.spend),chapters[4].note].filter(Boolean).join(' · ').slice(0,500);
 return <><section className="sr-doc">
  <b>kitsnode®　 KITSNODE STARTER</b>
  <h2 ref={heading} tabIndex={-1}>상품 판매 종합 진단서</h2>
  <small>PRODUCT SALES DIAGNOSTIC REPORT</small>
  <p>종합 점수 · 경쟁 강도 · 가격 경쟁력 · 브랜드화 가능성 미분석</p>
  <h3>{r.name}</h3><p>진단일 {day(r.createdAt)}　 판매 목표 {r.months>0?r.months+'개월':'미설정'} · {num(r.quantity)}개</p>
  {chapters.map((chapter,i)=>{
   const bars=chapter.bars??[];
   const min=Math.min(0,...bars.map(b=>b[1])),max=Math.max(0,...bars.map(b=>b[1]));
   const scale=100/(max-min||1);
   return <section key={i}>
    <h4><b>0{i+1}</b> {chapter.title}</h4>
    <strong className={i===0?'sr-hero':'sr-lead'} data-loss={i===0?r.profit<0:i===3&&!!data.ad&&data.ad.result.totalProfit<0}>{chapter.headline}</strong>
    {i===0&&r.profit>=0?<figure><figcaption>비용 {num(r.costs/r.sales*100)}% · 이익 {chapter.items[2][1]}</figcaption><div className="sr-stack"><i style={{width:r.costs/r.sales*100+'%'}}/></div></figure>:bars.length>0&&<figure>{bars.map(([key,value])=><div key={key} className="sr-chart"><span>{key}</span><b>{i===1?num(value)+'개':won(value)}</b><div><i data-loss={value<0} style={{left:(Math.min(0,value)-min)*scale+'%',width:Math.abs(value)*scale+'%'}}/><em style={{left:-min*scale+'%'}}/></div></div>)}</figure>}
    <dl>{chapter.items.map(([label,value])=><div key={label}><dt>{label}</dt><dd data-loss={value.startsWith('-')}>{value}</dd></div>)}</dl>
    <p>{chapter.note}</p>
    {i===0&&<details><summary>비용 구성과 계산 기준</summary><p>개당 원가 {won(input.cost)} · 수수료 {input.feePercent}% · 물류 {won(input.logistics)} · 포장 {won(input.packaging)} · 예상 반품 {won(input.returns)}</p><p>제작비 {won(input.fixed)}와 인증비 {won(input.certification)}는 전체 수량에 배분했습니다.{r.examples&&' 참고값 포함.'}</p></details>}
    {i===2&&!data.market?.volume&&market&&<button className="mp-secondary" onClick={()=>market(true)}>검색 수요 확인하기 →</button>}
   </section>;
  })}
  {children}
  <div className="sr-actions"><Rediagnose record={r} label={back?'진단 조건 수정하기':'다시 진단하기'}/>
   {back&&<button className="mp-secondary" data-diagnosis-back onClick={back}>판매 계획으로 돌아가기</button>}
   {market&&<button className="mp-secondary" onClick={()=>market()}>광고비 시뮬레이션</button>}
  </div>
  <section><h4>숫자로 확인한 가능성. 이제, 더 깊이 살펴볼까요?</h4><p>상품의 경쟁력부터 판매 전략, 브랜딩까지. 혼자 판단하기 어려운 부분은 키츠노드와 함께 고민해 보세요.</p>
   <div className="sr-actions">{consult?<a href={'#'+consultationId}>상담 신청으로 돌아가기</a>:<button type="button" className="mp-secondary" onClick={()=>setConsult(true)}>내 상품 상담하기 →</button>}<Link href="/tools/">진단 종료하기</Link></div>
  </section>
 </section>
 {consult&&<ConsultationForm titleId={consultationId} diagnosis={summary} report={{name:r.name,type:'STARTER',metrics:[['판매가',won(input.price)],['상품 원가',won(input.cost)],['예상 이익',won(r.profit)]],checks:[r.priority,r.action].filter(Boolean),view:()=>{heading.current?.focus();heading.current?.scrollIntoView({block:'center'});}}}/>}</>;
}
