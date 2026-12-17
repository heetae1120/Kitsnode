import type { Metadata } from 'next';
import { AgencyHome } from '@/components/agency/agency-home';

const title = '키츠노드 — 제품 기획부터 광고 운영까지';
const description = '소형 전자제품 브랜드를 직접 키운 키츠노드의 제품 기획, 팝업, 브랜딩과 광고 운영을 소개합니다. 내 상품의 예상 이익과 사업의 수익성을 진단해 보세요.';

export const metadata: Metadata = { title, description, openGraph: { title, description } };

export default function Page() {
  return <AgencyHome />;
}
