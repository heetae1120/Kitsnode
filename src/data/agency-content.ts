/**
 * Home page copy, in the order a visitor meets it: the 24 hours, what we do, the brand we
 * grew, how we work with data, and the diagnosis. Copy lives here so the sections stay short.
 */

/**
 * The hero follows one day from midnight to midnight. `at` is the scene index on the
 * 0–4 clock (00:00, 06:00, 12:00, 18:00, 24:00); each message holds until the next one.
 */
export const heroMessages = [
  {id:'asleep',from:0,lines:['당신이 잠든 순간에도,']},
  {id:'search',from:.5,lines:['누군가는 상품을 검색하고,','새로운 브랜드를 발견합니다.']},
  {id:'core',from:2.5,lines:['당신의 브랜드가','발견되는 시간은','멈추지 않습니다.'],note:'24시간, 고객과 브랜드가 만나는 모든 순간.\n우리는 상품의 가능성을 분석하고 진단합니다.',heading:true},
  {id:'analyse',from:3.5,lines:['24시간,','브랜드와 상품의','가능성을 분석합니다.'],cta:{label:'상품 진단하기',href:'#diagnosis'}},
] as const;

/** Names of the five moments the clock passes through, read by screen readers with the time. */
export const heroMoments = ['자정','아침','한낮','저녁','다시 자정'] as const;

export const services = {
  title:'우리가 잘하는 것.',
  lede:['상품의 가능성을 발견하고,','브랜드의 가치로 완성합니다.'],
  items:[
    {label:'Product',title:['팔리는 상품에는','이유가 있습니다.'],description:'상품의 시장 가능성, 경쟁력, 가격 구조, 수익성, 판매 전략을 분석합니다.',image:'/about-gallery/product-packaging.webp',position:'58% 50%'},
    {label:'Pop-up',title:['브랜드를 경험하는','순간을 만듭니다.'],description:'고객이 상품과 브랜드를 직접 경험하고 기억할 수 있는 공간과 접점을 기획합니다.',image:'/about-gallery/brand-making.webp',position:'50% 50%'},
    {label:'Branding',title:['한 번의 구매를 넘어,','다시 찾는 브랜드를 만듭니다.'],description:'상품의 본질과 차별점을 발견하고 지속 가능한 브랜드 가치로 발전시킵니다.',image:'/about-gallery/brand-people.webp',position:'50% 40%'},
  ],
} as const;

/**
 * The brand we grew. 130억원 is the brand's best single year of sales (annual, not
 * cumulative); the rule beside it counts years only and shows no yearly figures.
 */
export const proof = {
  title:['하나의 브랜드,','4년간의 성장.'],
  from:'0원',
  to:{value:130,unit:'억원'},
  basis:'연 최고 매출 기준',
  years:4,
  body:['하나의 소형 전자제품 브랜드를','4년 만에 연매출 130억원 규모로 성장시킨 경험.'],
  close:['상품의 시작부터 브랜드의 성장까지,','우리가 직접 만들어 온 결과입니다.'],
  store:{label:'브랜드스토어에서 확인하기',href:'https://brand.naver.com/reqm'},
  image:'/about-gallery/brand-people.webp',
  imageAlt:'REQM 팝업 매장에서 상품을 살펴보는 고객들',
} as const;

export const technology = {
  title:['감각으로 발견하고,','데이터로 성장시킵니다.'],
  lede:['상위노출과 매출만으로는','브랜드의 성장을 설명할 수 없습니다.'],
  detail:['실제로 얼마를 쓰고,','얼마를 남기며,','어디에서 성장할 수 있는지 분석합니다.'],
  items:[
    {id:'roas',index:'01',name:'24H ROAS Monitoring',title:'24시간 광고 성과 모니터링',
      points:['광고비 대비 매출 분석','광고 효율 변화 확인','상품별 및 광고별 성과 분석','광고비를 포함한 실제 수익성 점검'],
      note:'ROAS라는 숫자 하나가 아니라, 광고 성과와 실제로 남는 이익이 함께 움직이는지 봅니다.',
      link:{label:'내 광고 성과 진단하기',href:'/tools/player/'}},
    {id:'bidding',index:'02',name:'Auto Bidding',title:'데이터 기반 자동입찰',
      points:['키워드별 광고 성과 분석','입찰 조건 및 목표 설정','성과에 따른 입찰가 조정','불필요한 광고비 지출 최소화'],
      note:'순위를 올리는 것이 목표가 아닙니다. 정해진 예산과 목표 안에서 광고비가 일하도록 입찰을 설계합니다.',
      link:{label:'운영 방식 상담하기',href:'/tools/about/#survey'}},
    {id:'cpc',index:'03',name:'NAVER CPC Analysis',title:'네이버 검색광고 분석',
      points:['키워드별 검색 수요','클릭당 광고비','키워드 경쟁도','상품과 검색 키워드의 적합성','예상 광고비 및 수익성 분석'],
      note:'상품이 팔릴 수 있는 검색어인지, 그 검색어에 쓰는 광고비가 남는 구조인지 확인합니다.',
      link:{label:'키워드 직접 분석하기',href:'/tools/?view=ad-check'}},
  ],
  close:{lines:['매출보다 중요한 건,','실제로 남는 이익.'],question:['그렇다면,','당신의 상품은 준비되어 있나요?']},
} as const;

export const diagnosis = {
  title:['당신의 브랜드는','지금 어디에 있나요?'],
  lede:['시작하는 상품부터 성장하는 브랜드까지.','지금 필요한 것을 진단합니다.'],
  options:[
    {id:'starter',name:'STARTER',label:'스타터',title:'첫 판매를 준비하고 있어요.',description:'판매 전에 필요한 비용과 판매 가격, 예상 이익, 광고 가능성을 확인합니다.',cta:'내 상품 진단하기',href:'/tools/starter/',image:'/hero-menu/starter-wax.webp'},
    {id:'player',name:'PLAYER',label:'플레이어',title:'이미 상품을 판매하고 있어요.',description:'판매 중인 상품의 광고 효율, 수익 구조, 성장 가능성을 확인합니다.',cta:'내 브랜드 진단하기',href:'/tools/player/',image:'/hero-menu/player-wax.webp'},
  ],
  more:[
    {label:'광고·키워드 분석',href:'/tools/?view=ad-check'},
    {label:'브랜드 상담 · 설문',href:'/tools/about/#survey'},
  ],
} as const;
