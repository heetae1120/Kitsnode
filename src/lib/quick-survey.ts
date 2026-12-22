export const concerns = {
   sell:[
    ['chart-no-axes-combined','광고비를 더 써도 될까요?','광고비와 주문당 이익','ads'],
    ['mouse-pointer-click','방문은 늘었는데 주문이 적어요','구매를 망설이는 지점','buy'],
    ['wallet','매출이 늘어도 돈이 안 남아요','상품별 비용과 판매 조건','profit'],
    ['fingerprint','우리 브랜드를 기억했으면 해요','구매 이유와 재구매','brand']
   ],
   prep:[
    ['package-open','어떤 상품부터 팔아야 할까요?','고객과 상품 기획','product'],
    ['badge-korean-won','얼마에 팔아야 할까요?','예상 판매가와 비용','profit'],
    ['search','찾는 사람이 있을까요?','검색어와 시장 수요','search'],
    ['fingerprint','브랜드를 어떻게 잡을까요?','고객과 차별점','brand']
   ]
} as const;
export const prompts = {
   buy:['고객이 어디까지 오나요?',[
     ['노출은 되지만 클릭이 적어요','검색 결과에서 보이는 첫인상','같은 검색 결과에서 대표 이미지와 상품명만 보고 용도와 가격 차이를 알 수 있는지 확인해 보세요.'],
     ['상세페이지까지 오지만 주문이 적어요','상세페이지 첫 화면의 구매 근거','고객이 검색한 표현이 첫 화면에 있는지, 옵션과 배송비를 포함한 최종 결제 금액이 보이는지 살펴보세요.'],
     ['장바구니에 담고 결제하지 않아요','결제 직전 달라지는 금액','대표 옵션 하나를 직접 담아 보세요. 첫 화면 가격과 배송비를 더한 결제 금액의 차이를 먼저 확인하세요.'],
     ['어디서 이탈하는지 모르겠어요','대표 상품 하나의 구매 흐름','같은 기간의 노출, 방문, 주문 건수를 나란히 놓고 방문 전과 방문 후를 나눠 보세요.']]],
   brand:['누구에게 어떤 이유로 선택받고 싶으세요?',[
     ['먼저 핵심 고객을 정하고 싶어요','상품이 필요한 한 가지 상황','고객의 나이보다 이 상품을 찾게 된 순간부터 정하세요. 그 상황이 상세페이지 첫 문장에 담겨 있는지 확인하세요.'],
     ['가격 말고 다른 구매 이유를 만들고 싶어요','가격 외에 기억할 한 가지 차이','비슷한 상품 두 개와 비교했을 때 고객이 직접 체감할 수 있는 차이를 하나 골라 대표 이미지에 담아보세요.'],
     ['다시 찾는 고객을 늘리고 싶어요','두 번째 구매로 이어지는 상품','첫 구매 상품별로 다시 주문한 고객이 무엇을 언제 샀는지 확인해 보세요. 반복 구매가 드문 상품은 함께 쓸 품목도 살펴보세요.']]],
   product:['지금 어디까지 정했나요?',[
     ['고객만 정했어요','고객이 반복해서 겪는 불편','후보 상품을 늘리기 전에 고객이 자주 겪는 불편과 지금 쓰는 대안을 한 가지씩 적어 보세요.'],
     ['비교 중인 상품이 있어요','첫 발주에 묶이는 금액','상품별 최소 주문 수량에 매입 단가를 곱해 보세요. 준비 예산에서 포장비와 판매 준비비를 뺀 금액과 비교하세요.'],
     ['샘플을 준비했어요','첫 판매 전에 검증할 구매 이유','샘플 한 개로 핵심 고객에게 보여줄 장면을 정하고 실제 판매 예정 가격에서도 구매할 이유가 있는지 물어보세요.']]],
   search:['대표 상품을 어떤 말로 찾을까요?',[
     ['구체적인 상품명이 있어요','구매 목적이 드러나는 검색어','상품명과 함께 용도 또는 규격이 붙는 검색어를 비교하세요. 같은 상품과 관계없는 표현은 제외하세요.'],
     ['품목만 정했어요','품목을 구체적인 용도로 좁히기','넓은 품목 하나보다 사용 상황이 다른 검색어 세 개를 정해 검색량을 비교하세요. 검색량은 실제 주문 수와 다릅니다.'],
     ['아직 키워드를 모르겠어요','고객이 검색창에 쓰는 말','고객이 제품을 찾기 직전에 겪는 불편을 검색어로 바꿔 보세요. 후보를 고른 뒤 실제 검색량을 확인하세요.']]]
} as const;

export type Stage = keyof typeof concerns;
export type Goal = (typeof concerns)[Stage][number][3];
export const emptyAmounts = {price: '', cost: '', budget: '', orders: ''};
export type Amounts = typeof emptyAmounts;
export type Field = keyof Amounts;

export function storeLink(input: string) {
  const raw = input.trim();
  if (!raw) return '';
  if (/\s|\\/.test(raw) || /^(?!https?:)[a-z][a-z0-9+.-]*:/i.test(raw)) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
    if (!/^(?:[a-z0-9](?:[\w-]*[a-z0-9])?\.)+[a-z][a-z0-9-]+$/i.test(url.hostname)
      || url.username || url.password || url.port || url.hostname.endsWith('.local')) return null;
    return url.origin + url.pathname;
  } catch { return null; }
}

export function itemIsSafe(text: string) {
  return !/[@\\]|:\/\/|www\.|\b[a-z0-9.-]+\.[a-z]{2,}\b|0\d{1,2}[ .-]?\d{3,4}[ .-]?\d{4}/i.test(text);
}

// An unanswered question is different from a reported zero.
export function readAmount(field: Field, input: string): number | null | 'invalid' {
  const raw = input.trim();
  if (!raw) return null;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw)) return 'invalid';
  const n = Number(raw.replaceAll(',', ''));
  if (n > (field === 'orders' ? 999999 : 999999999) || (!n && (field === 'price' || field === 'budget'))) return 'invalid';
  return n;
}

export function surveyTotals(amounts: Amounts, ads: boolean) {
  const price = readAmount('price', amounts.price);
  const cost = readAmount('cost', amounts.cost);
  const budget = ads ? readAmount('budget', amounts.budget) : null;
  const orders = ads ? readAmount('orders', amounts.orders) : null;
  const error = (Object.keys({price,cost,budget,orders}) as Field[])
    .find(key => ({price,cost,budget,orders})[key] === 'invalid');
  const margin = typeof price === 'number' && typeof cost === 'number' ? price-cost : null;
  const target = margin !== null && margin > 0 && typeof budget === 'number' ? Math.ceil(budget/margin) : null;
  const net = margin !== null && typeof orders === 'number' && typeof budget === 'number' ? orders*margin-budget : null;
  return { error, price: typeof price === 'number' ? price : null, margin, target, net };
}
