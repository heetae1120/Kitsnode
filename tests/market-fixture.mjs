// Synthetic observations exclusively for tests. Never import in app or server code.
export const now = Date.parse('2026-12-15T15:00:00+09:00');
export const source = {
  id: 'test',
  name: '가상 자료',
  grant: 'private-grant',
  scopes: ['research', 'display', 'storage', 'pdf', 'links'],
  hosts: ['example.org'],
  from: '2026-01-01T00:00:00+09:00',
  until: '2027-01-01T00:00:00+09:00',
};

export function fixture() {
  const context = {
    source: 'test',
    category: '생활가전 > 가습기',
    device: 'pc',
    sort: '기본순',
    method: '동급 단품',
    days: 30,
    observedAt: '2026-12-15T10:00:00+09:00',
  };
  const product = {family: '본품', spec: '초음파식 미니', kind: 'standard', priceType: 'sale'};
  const brands = ['구름', '솔바람', '푸른들', '이슬', '먼산', '새싹', '봄빛', '한강', '가을', '안개'];
  const products = Array.from({length: 40}, (_, i) => {
    const id = 'sku-' + i;
    const history = (at, reviews) => ({
      at: at + 'T10:00:00+09:00',
      reviews,
      id,
      unit: 'single',
      source: 'test',
      device: 'pc',
      stable: true,
    });
    return {
      ...product,
      id,
      rank: i + 1,
      channel: 'organic',
      title: '가상 미니 가습기 ' + (i + 1),
      brand: brands[i % 10],
      price: 46000 + i * 100,
      reviews: 100 + i,
      stable: true,
      unit: 'single',
      url: 'https://example.org/' + i,
      history: [history('2026-12-08', 86 + i), history('2026-11-15', 10 + i)],
    };
  });
  const ads = [39000, 47000, 55000].map((price, i) => ({
    ...product,
    id: 'ad-' + i,
    title: '테스트 광고 상품 ' + i,
    brand: brands[i],
    rank: i + 1,
    page: i < 2 ? 1 : 2,
    price,
    session: 'capture',
    channel: 'naver-shopping-ad',
    verified: true,
  }));
  const peers = Array.from({length: 20}, (_, i) => ({
    ...context,
    keyword: '비교어' + i,
    reference: 'private-' + i,
    searches: i < 19 ? 900 : 1100,
    results: i < 13 ? 100 : 50,
    products: 40,
    identified: 40,
    brands: i < 6 ? 10 : 5,
    reviewDays: 7,
    reviewMethod: 'net',
    reviewN: 10,
    reviewMedian: i < 17 ? 1 : 3,
  }));
  return {
    ...context,
    ...product,
    keyword: '가습기',
    aliases: ['미스트기'],
    reference: 'private-report',
    version: 'v1',
    expiresAt: '2026-12-31T00:00:00+09:00',
    searches: 1000,
    results: 100,
    registered: false,
    reviewMethod: 'net',
    session: 'capture',
    checkedPages: [1, 2],
    products,
    ads,
    peers,
  };
}
