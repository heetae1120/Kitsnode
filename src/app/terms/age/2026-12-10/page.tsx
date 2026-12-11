import type { Metadata } from 'next';
import styles from '../../../policy.module.css';

export const metadata: Metadata = { title: '만 14세 이상 확인 | 키츠노드' };

export default function AgeConfirmationPage() {
  return <main data-policy-document="" className={styles.policy}>
    <h1>만 14세 이상 확인</h1>
    <p>시행일: 2026년 12월 10일</p>
    <p>키츠노드는 만 14세 이상의 이용자에게 서비스를 제공합니다.</p>
    <p>이 항목을 확인하면 본인이 만 14세 이상임을 확인하는 것입니다.</p>
  </main>;
}
