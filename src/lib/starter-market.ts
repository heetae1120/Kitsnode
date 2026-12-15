import {normalizeKeyword} from './keyword-budget';
import type {CountRange} from './naver-keywords';

export type Product = {
  title: string;
  productId: string;
  brand: string;
  category: string;
  price: number | null;
  url: string | null;
};
export type PriceStats = {min: number; max: number; average: number; median: number; count: number};

export function priceStats(values: number[]): PriceStats | null {
  const prices = values.filter(n => Number.isSafeInteger(n) && n > 0).sort((a,b) => a-b);
  const count = prices.length;
  if (!count) return null;
  return {
    min: prices[0], max: prices[count-1], count,
    average: prices.reduce((sum,n) => sum+n, 0)/count,
    median: (prices[Math.floor((count-1)/2)] + prices[Math.floor(count/2)])/2,
  };
}

export function productLink(value: unknown) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { return null; }
  return null;
}

const brandKey = (brand: string) => brand.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');

/** Observations count placements. Coverage and prices count distinct products. */
export function summarizeProducts(items: Product[]) {
  const unique = new Map<string,Product>();
  const brands = new Map<string,{name: string; hits: number}>();
  let identified = 0;
  for (const item of items) {
    const key = item.productId || item.url?.split(/[?#]/)[0] || normalizeKeyword(item.title);
    const name = brandKey(item.brand);
    const known = name && !['없음','미상','기타','정보없음','미확인','unknown','na'].includes(name);
    if (known) {
      const previous = brands.get(name);
      brands.set(name,{name: previous?.name ?? item.brand.slice(0,60), hits: (previous?.hits ?? 0)+1});
      identified++;
    }
    const old = unique.get(key);
    if (!old) unique.set(key,{...item, brand: known ? item.brand : ''});
    else if (!old.brand && known) old.brand = item.brand;
  }
  const products = [...unique.values()];
  const missing = products.filter(p => !p.brand).length;
  const top = [...brands.values()].sort((a,b) => b.hits-a.hits).slice(0,3);
  const categories = products.map(p => p.category).filter(Boolean);
  const category = categories.find(c => products.length>=3 && categories.filter(v=>v===c).length>products.length/2) ?? null;
  return {
    observed: items.length, unique: products.length, missing, brands: brands.size, top, identified,
    coverage: products.length ? (products.length-missing)/products.length : null,
    concentration: identified ? top[0].hits/identified : null,
    category, prices: priceStats(products.map(p => p.price ?? 0)),
  };
}

type Peer = {term:string; volume:CountRange|null; count?:number};
export type Market = {
  term: string;
  demand: 'loading'|'found'|'missing'|'failed'|'unlinked';
  shopping: 'loading'|'found'|'failed'|'unlinked';
  volume: CountRange|null;
  pc: CountRange|null;
  mobile: CountRange|null;
  searchedAt?: string;
  shoppedAt?: string;
  peerDate?: string;
  related: Peer[];
  count: number|null;
  sample: ReturnType<typeof summarizeProducts>|null;
};

export function emptyMarket(term:string): Market {
  return {term, demand:'loading', shopping:'loading', volume:null, pc:null, mobile:null, related:[], count:null, sample:null};
}
