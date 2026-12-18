import type { Metadata } from 'next';
import { AgencyHome } from '@/components/agency/agency-home';

const title = '키츠노드 — 광고비를 쓰고도 이익이 남을까요?';
const description = '제품 기획부터 광고 운영까지, 키츠노드는 하나를 팔고 남는 이익을 따집니다. 첫 판매에 필요한 예산과 손익분기점, 판매 중인 상품의 수익과 광고 효율을 확인하세요.';

export const metadata: Metadata = { title, description, openGraph: { title, description } };

export default function Page() {
  return <AgencyHome />;
}
