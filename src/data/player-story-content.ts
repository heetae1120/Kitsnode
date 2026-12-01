/**
 * Player page copy: one day, told after the home hero's morning.
 * The service does not run unattended 24-hour monitoring today (automatic bidding is still
 * being prepared), so no line here promises round-the-clock checking, live response or results.
 */
export const playerStory = {
  limit: {
    lines: ['하루는 모두에게 24시간.', '당신의 브랜드에', '집중하는 시간은', '얼마나 될까요?'],
    note: '여러 브랜드를 동시에 관리하는 대행사. 한정된 시간 안에서 당신의 상품에 집중할 수 있는 시간은 얼마나 될까요?',
  },
  market: {
    lines: ['업무는 끝나도,', '시장은 멈추지 않습니다.'],
    note: '고객의 검색과 구매, 경쟁 상품의 변화. 시장은 정해진 업무시간에 맞춰 움직이지 않습니다.',
  },
  continuity: {
    lines: ['당신이 미처 살피지 못한', '시간까지.'],
    note: '놓치기 쉬운 변화부터 새로운 가능성까지. 브랜드의 하루 전체를 고려합니다.',
  },
  density: {
    lines: ['같은 하루,', '다른 관리의 밀도.'],
    note: '얼마나 많은 시간을 쓰는가보다, 얼마나 지속적으로 변화를 살피고 정확하게 판단하는가.',
  },
  value: {
    lines: ['더 오래 바라보고,', '더 정확하게 판단합니다.'],
    note: '더 많은 시간을 고려하는 이유는 필요한 곳에 정확하게 투자하기 위해서입니다.',
    steps: [
      { word: '발견', text: '미처 발견하지 못한 상품의 변화를 살핍니다.' },
      { word: '판단', text: '불필요한 지출과 필요한 투자를 구분합니다.' },
      { word: '대응', text: '시장의 변화에 맞춰 다음 방향을 설계합니다.' },
      { word: '성장', text: '일시적인 성과보다 지속적인 성장을 바라봅니다.' },
    ],
  },
  closing: {
    lines: ['당신의 다음 성장에,', '더 많은 시간을.'],
    note: '상품부터 광고까지. 성공을 향한 전략적 파트너, Kitsnode.',
    cta: { label: '브랜드 관리 상담하기', href: '/tools/consultation/' },
    start: '상품 진단 시작',
  },
} as const;
