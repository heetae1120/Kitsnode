import type { Metadata } from 'next';
import { ServiceChoice } from '@/components/service-choice';

export const metadata: Metadata = {
  title: '상품 진단 · Liquid Glass 미리보기 | KITSNODE',
  robots: { index: false, follow: false },
};

export default function LiquidPreview() {
  return <ServiceChoice />;
}
