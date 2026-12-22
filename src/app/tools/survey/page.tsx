import type { Metadata } from 'next';
import { QuickSurvey } from '@/components/quick-survey';

export const metadata: Metadata = {
  title: '브랜드 설문 | 키츠노드',
  description: '판매 상황과 고민을 알려주시면 상품과 광고 운영에서 가장 먼저 점검할 한 가지를 짚어드립니다.',
};

export default function SurveyPage() {
  return <QuickSurvey />;
}
