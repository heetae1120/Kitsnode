/**
 * Player page copy: one day, told after the home hero's morning.
 * The service does not run unattended 24-hour monitoring today (automatic bidding is still
 * being prepared), so no line here promises round-the-clock checking, live response or results.
 */
export const playerStory = {
  limit: {
    lines: ['하루 24시간.', '당신의 브랜드에는 얼마나?'],
    note: '여러 브랜드에 나뉘는 관리 시간.',
  },
  market: {
    lines: ['업무는 끝나도,', '시장은 멈추지 않습니다.'],
    note: '검색도, 구매도, 경쟁도 계속됩니다.',
  },
  continuity: {
    lines: ['미처 살피지 못한', '시간까지.'],
    note: '브랜드의 하루 전체를 고려합니다.',
  },
  density: {
    lines: ['같은 하루,', '다른 관리의 밀도.'],
    note: '',
  },
  value: {
    lines: ['더 오래 보고,', '더 정확하게.'],
    note: '필요한 곳에 정확하게 투자할 수 있도록.',
    steps: [
      { word: '발견', text: '놓치고 있던 변화.' },
      { word: '판단', text: '필요한 투자의 구분.' },
      { word: '대응', text: '변화에 맞는 전략.' },
      { word: '성장', text: '지속적인 성장.' },
    ],
  },
  closing: {
    lines: ['당신의 성장에,', '더 많은 시간을.'],
    note: '상품부터 광고까지.',
    cta: { label: '브랜드 관리 상담하기', href: '/tools/consultation/' },
    start: '상품 진단 시작',
  },
} as const;
