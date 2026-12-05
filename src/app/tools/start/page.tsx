import type { Metadata } from "next";
import Link from "next/link";
import "./intro.css";
import { DiagnosisHeader } from "@/components/diagnosis-header";
import "../diagnosis-studio.css";
import "../selling-diagnosis.css";

export const metadata: Metadata = {
  title: "판매 진단 | 키츠노드",
  description: "판매가와 비용을 바탕으로 예상 이익과 재고 일정을 확인하세요.",
};

const features=[
 ["팔면, 얼마가 남을까요?","판매가에서 원가·수수료·배송비를 빼고 예상 이익을 확인합니다."],
 ["언제 다시 발주해야 할까요?","판매 목표와 재고를 기준으로 소진 시점과 재발주 일정을 봅니다."],
 ["내 상품을 찾는 사람은 얼마나 될까요?","네이버에서 관련 상품을 한 달에 몇 번 검색하는지 살펴봅니다."],
 ["광고비를 사용하면 얼마나 달라질까요?","광고비와 구매 조건에 따라 달라지는 이익을 비교합니다."],
];
const media=(process.env.NEXT_PUBLIC_BASE_PATH||"")+"/starter-media/";
const start=<Link className="mp-primary" href="/tools/starter/">내 상품 진단하기 →</Link>;
export default function Page(){
 return <div className="finance-dashboard mp-shell diagnosis-studio selling-diagnosis" data-kn=""><DiagnosisHeader active="profit"/>
 <main className="starter-intro"><section className="si-hero"><div><span>STARTER</span><h1>판매를 시작하기 전,<br/>숫자부터 확인하세요.</h1>
 <p>얼마에 팔고, 얼마나 팔아야 하는지.<br/>내 상품의 판매 계획을 미리 그려봅니다.</p>{start}</div>
 <figure><video autoPlay muted playsInline poster={media+"package.webp"} aria-label="아이보리 제품 패키지의 구조를 보여주는 영상"><source src={media+"package.mp4"} media="(prefers-reduced-motion: no-preference)" type="video/mp4"/></video>
 <div className="si-overlay" aria-hidden="true"><svg className="si-guides" viewBox="0 0 480 300" preserveAspectRatio="none"><g><path d="M65 50h50l44 45m211-42h-45l-32 32M72 227h70l28-37"/><circle cx="159" cy="95" r="3"/><circle cx="293" cy="85" r="3"/><circle cx="170" cy="190" r="3"/></g><path className="si-trend" d="M300 265l20-8 20-15 20-5 20-18 20-8 20-17"/></svg><span>판매가 · 상품 원가</span><span>예산 · 재고 · 추가 비용</span><span>예상 이익</span><span>판매 계획 ↗</span></div></figure></section>
 <section className="si-features"><h2>판매 전에 알고 싶었던 것,<br/>숫자로 확인합니다.</h2><p>예상 이익부터 재고 계획, 시장 수요, 광고비에 따른 수익 변화까지.</p>
 <div>{features.map(([title,body],index)=><article key={title}><svg viewBox="0 0 64 30" width="64" height="30" aria-hidden="true">{[0,1,2,3,4].map((i)=>{const height=[[24,18,12,8,5],[24,16,8,24,16],[7,14,24,12,6],[24,20,16,12,8]][index][i];return <rect key={i} x={i*12} y={30-height} width="7" height={height}/>})}</svg><h3>{title}</h3><p>{body}</p></article>)}</div><p>판매 조건 → 추가 비용 → 진단 결과</p>{start}</section></main></div>;
}
