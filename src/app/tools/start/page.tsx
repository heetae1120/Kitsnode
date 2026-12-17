import type { Metadata } from "next";
import Link from "next/link";
import { DiagnosisHeader } from "@/components/diagnosis-header";
import "../diagnosis-studio.css";
import "../selling-diagnosis.css";
import "./intro.css";

export const metadata: Metadata = {
  title: "판매 진단 | 키츠노드",
  description: "내 상품을 팔면 얼마가 남을지, 언제까지 얼마나 팔아야 할지. 판매 전에 미리 확인하세요.",
};

const features = [
  ["얼마가 남을까요?", "판매가와 원가, 수수료 및 추가 비용을 반영한 예상 이익."],
  ["몇 개부터 이익이 생길까요?", "손익분기 수량과 판매 비율별 손익, 남은 재고."],
  ["예산이 충분할까요?", "첫 매입과 제작, 인증에 쓸 돈을 뺀 뒤 남는 운영자금."],
  ["광고비를 사용한다면?", "직접 설정한 광고비와 전환율에 따른 수익 변화."],
];
const media = (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/starter-media/";

export default function Page() {
  return (
    <div className="finance-dashboard mp-shell diagnosis-studio selling-diagnosis" data-kn="">
      <DiagnosisHeader active="profit" />
      <main className="starter-intro">
        <section className="si-hero" aria-labelledby="si-title">
          <div className="si-copy">
            <p className="si-label">KITSNODE STARTER</p>
            <h1 id="si-title"><span><b>첫 판매,</b></span><span><b>숫자로 준비하세요.</b></span></h1>
            <p className="si-description">내 상품을 팔면 얼마가 남을지,<br />언제까지 얼마나 팔아야 할지.<br />판매 전에 미리 확인하세요.</p>
          </div>
          <video className="si-film" autoPlay muted loop playsInline poster={media + "package.webp"} aria-label="아이보리 패키지의 표면과 조립 구조를 보여주는 브랜드 필름">
            <source src={media + "package.mp4"} type="video/mp4" media="(prefers-reduced-motion: no-preference)" />
          </video>
          <Link className="si-start" href="/tools/starter/">내 상품 진단하기 <span aria-hidden="true">→</span></Link>
        </section>
        <section className="si-features" aria-labelledby="si-features-title">
          <h2 id="si-features-title">판매 전에 확인할 네 가지.</h2>
          <ol className="si-index">
            {features.map(([title, description], index) => (
              <li key={title}>
                <span className="si-number" aria-hidden="true">0{index + 1}</span>
                <h3>{title}</h3>
                <p>{description}</p>
              </li>
            ))}
          </ol>
          <ol className="si-steps" aria-label="진단 진행 순서">
            {["판매 조건", "추가 비용", "진단 결과"].map((label, index) => (
              <li key={label}><span aria-hidden="true">0{index + 1}</span>{label}</li>
            ))}
          </ol>
        </section>
      </main>
    </div>
  );
}
