import './growth-chart.css';

const bars = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/kn-motion/growth-bars.webp';

export function GrowthChart() {
  return (
    <figure
      className="growthChart"
      aria-label="첫 판매 후 4년 만에 최고 연 매출 130억 원을 달성한 성장 흐름을 보여 주는 개념도"
    >
      <img src={bars} width={1500} height={1200} alt="" loading="lazy" decoding="async" />
      <strong aria-hidden="true">130억 원</strong>
      <figcaption aria-hidden="true">
        <span>첫 판매</span>
        <span>4년 후</span>
      </figcaption>
    </figure>
  );
}
