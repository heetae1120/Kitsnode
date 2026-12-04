/**
 * Home page copy, in the order a visitor meets it: the 24 hours, what we do, the brand we
 * grew, how we work with data, and the diagnosis. Copy lives here so the sections stay short.
 */

/**
 * The hero is three scenes, one per wheel gesture: midnight, dawn and morning. `at` is the
 * scene's place on the hero's clock, which runs from 00:00 (0) to 08:00 (2) in four-hour
 * steps; the moon at midnight turns into the sun of the morning along the way.
 */
export const heroMessages = [
  {id:'discover',at:0,lines:['고객이 당신의 상품을','발견하는 시간은','정해져 있지 않습니다.']},
  {id:'decide',at:1,lines:['당신이 잠든 순간에도,','고객은 검색하고 비교하며','구매를 결정합니다.']},
  {id:'follow',at:2,lines:['시장은 24시간 움직입니다.','우리의 분석도','그 흐름을 따라갑니다.']},
] as const;

/** The whole hero sentence, for the page's one heading. */
export const heroHeading = '고객이 당신의 상품을 발견하는 시간은 정해져 있지 않습니다. 당신이 잠든 순간에도, 고객은 검색하고 비교하며 구매를 결정합니다. 시장은 24시간 움직입니다. 우리의 분석도 그 흐름을 따라갑니다.';

/** Names of the moments the clock shows, one per scene: read to screen readers only. */
export const heroMoments = ['자정','새벽','아침'] as const;

/**
 * What we look at in a client's product, in three steps, right after the hero's hours:
 * its potential, where to invest, and how it is managed over time. (Our own brand appears later only as
 * a case study, in the growth and customer-proof sections.)
 */
export const services = {
  title:['끊임없이 변하는 시장,','우리는 무엇을 보고 있을까요?'],
  lede:['상품의 가능성을 발견하는 것부터','실제로 남는 이익까지.'],
  items:[
    {label:'Potential',title:['상품의 가능성.'],description:'시장의 수요와 경쟁 상품을 분석해 판매 가능성을 판단합니다.',image:'/about-gallery/product-packaging.webp',position:'58% 50%'},
    {label:'Investment',title:['투자의 방향.'],description:'상품의 수익 구조를 바탕으로 필요한 광고비와 전략을 설계합니다.',image:'/about-gallery/brand-making.webp',position:'50% 50%'},
    {label:'Management',title:['지속적인 관리.'],description:'광고 성과와 시장의 변화를 살피며 더 나은 효율을 찾아갑니다.',image:'/about-gallery/brand-people.webp',position:'50% 40%'},
  ],
} as const;

/**
 * The brand we grew. 130억원 is the brand's best single year of sales (annual, not
 * cumulative). The growth curve is a drawing of the four years, not a chart of them: we
 * publish no yearly figures, so the curve has no data points between 0원 and 130억원.
 */
export const growth = {
  // Our own brand, as evidence for the way of working the section before describes.
  title:['같은 방식으로,','직접 검증했습니다.'],
  lede:['직접 운영한 소형 전자제품 브랜드.','0원에서 연매출 130억원까지, 4년.'],
  from:'0원',
  to:{value:130,unit:'억원'},
  years:4,
  span:'4 YEARS OF GROWTH',
  basis:'*연 최고 매출 기준',
  note:'성장 과정을 표현한 그래픽이며, 실제 연도별 매출 데이터가 아닙니다.',
} as const;

/** What customers did with the brand's products: brand-wide totals, not one product's. */
export const customerProof = {
  title:['고객의 선택으로','증명된 성장.'],
  stats:[
    {id:'reviews',value:20,unit:'만+',label:'누적 리뷰 수',source:'네이버 기준'},
    {id:'units',value:130,unit:'만+',label:'누적 판매 수량'},
  ],
  scope:'리뷰와 판매 수량은 개별 상품이 아닌 브랜드 전체의 누적 성과입니다.',
  lede:['상품을 발견하고, 시장을 이해하고,','고객이 다시 찾는 브랜드를 만들기까지.','우리가 직접 만들어 온 결과입니다.'],
  store:{label:'브랜드 스토어 확인하기',href:'https://brand.naver.com/reqm'},
  // Read to screen readers only; the sketch itself carries no words.
  visualLabel:'브랜드의 보조배터리 전면·후면과 무선충전기를 선으로 그린 디자인 스케치',
} as const;

/**
 * The advertising work, as a row of cards. Every figure in the card graphics is an
 * example, labelled as such; nothing here bids or monitors for a visitor.
 */
export const technology = {
  title:['시장은 멈추지 않으니까,','우리의 분석도 멈추지 않습니다.'],
  lede:['24시간 움직이는 시장.','데이터로 기회를 발견하고, 기술로 성과를 최적화합니다.'],
  example:'카드 속 그래픽은 예시 데이터입니다.',
  cards:[
    {id:'roas',index:'01',name:'24H ROAS MONITORING',title:['광고가 움직이는 모든 순간.'],
      body:'24시간 광고 성과를 모니터링하고, 광고비 대비 매출과 실제 수익성을 분석합니다.',
      link:{label:'내 광고 성과 진단하기',href:'/tools/player/'}},
    {id:'bidding',index:'02',name:'AUTO BIDDING',title:['더 높은 순위보다,','더 나은 효율을.'],
      body:'광고 성과와 목표 조건에 따라 입찰가를 조정하고 광고비를 최적화합니다.'},
    {id:'cpc',index:'03',name:'NAVER CPC ANALYSIS',title:['고객이 검색하는 것에서,','시장의 답을 찾습니다.'],
      body:'네이버 검색광고 데이터를 기반으로 검색 수요, 키워드 경쟁도, 클릭당 광고비를 분석합니다.',
      link:{label:'키워드 직접 분석하기',href:'/tools/?view=ad-check'}},
    {id:'profit',index:'04',name:'PROFIT ANALYSIS',title:['매출보다 중요한 건,','실제로 남는 이익.'],
      body:'상품 원가부터 광고비, 수수료까지. 판매 이후 실제로 남는 이익을 분석합니다.',
      link:{label:'내 상품 이익 계산하기',href:'/tools/'}},
  ],
} as const;

/** The close of the page: one question and one way forward, to the /tools/ choice page. */
export const diagnosis = {
  title:['당신의 브랜드는','지금 어디에 있나요?'],
  lede:['시작하는 상품부터 성장하는 브랜드까지.','지금 필요한 것을 진단합니다.'],
  cta:{label:'진단하러 가기',href:'/tools/'},
} as const;
