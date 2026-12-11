import type { Metadata } from 'next';
import Link from 'next/link';
import styles from '../../../policy.module.css';

export const metadata: Metadata = { title: '회원 연락 정보 수집·이용 동의 | 키츠노드' };

export default function MemberContactConsentPage() {
  return <main data-policy-document="" className={styles.policy}>
    <h1>회원 연락 정보 수집·이용 동의</h1>
    <p>시행일: 2026년 12월 10일</p>
    <p>키츠노드는 아래와 같이 회원의 연락 정보를 수집하고 이용하고자 합니다.</p>
    <section><h2>수집 항목</h2><p>이름, 휴대전화번호, 연락 이메일 주소</p></section>
    <section><h2>이용 목적</h2><p>회원 정보 관리, 서비스 이용에 관한 안내 메일 발송, 회원이 요청한 상담에 관한 연락</p></section>
    <section><h2>보유 및 이용 기간</h2><p>회원 관계가 유지되는 동안 보유하며, 회원 탈퇴를 요청하면 확인 후 처리합니다. 관계 법령에 따라 보존할 필요가 있는 정보는 해당 목적과 기간에 맞춰 별도로 처리합니다.</p></section>
    <section><h2>동의 거부 권리 및 영향</h2><p>동의는 선택이며 거부할 수 있습니다. 동의하지 않거나 필요한 정보를 제공하지 않으면 해당 정보를 이용한 안내 메일 발송 또는 요청한 상담 연락이 제한될 수 있습니다.</p><p>네이버에서 제공하지 않은 정보는 이후 내 정보에서 입력할 수 있습니다. 연락 이메일은 안내를 받을 주소이며, 제공만으로 이메일 수신 가능 여부나 본인 확인이 검증되는 것은 아닙니다.</p></section>
    <p>자세한 내용과 문의처는 <Link href="/privacy/2026-11-23/">개인정보 처리방침</Link>을 확인해 주세요.</p>
  </main>;
}
