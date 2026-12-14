import {normalizeKeyword} from './keyword-budget';
import {rowVolume, validateKeywordResponse, type CountRange} from './naver-keywords';
import {selectProductKeywords} from './product-keywords';

export type Product = {
  title: string;
  productId: string;
  brand: string;
  category: string;
  price: number | null;
  url: string | null;
};
type ShoppingRow = {keyword: string; count: number; items: Product[]};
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

const clean = (v: unknown) => typeof v === 'string' ? v.trim().slice(0,250) : '';
const brandKey = (brand: string) => brand.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');

function readShopping(raw: unknown, term: string): ShoppingRow {
  if (!raw || typeof raw !== 'object') throw Error();
  const row = raw as Record<string,unknown>;
  if (normalizeKeyword(clean(row.keyword)) !== normalizeKeyword(term) ||
      typeof row.count !== 'number' || !Number.isSafeInteger(row.count) || row.count < 0) throw Error();
  const items: Product[] = [];
  for (const entry of Array.isArray(row.items) ? row.items.slice(0,10) : []) {
    if (!entry || !clean(entry.title) || !row.count) continue;
    items.push({
      title: clean(entry.title), productId: clean(entry.productId), brand: clean(entry.brand),
      category: clean(entry.category), url: productLink(entry.url),
      price: Number.isSafeInteger(entry.price) && entry.price>0 ? entry.price : null,
    });
  }
  return {keyword: term, count: row.count, items};
}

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

class Unlinked extends Error {}
async function request(terms: string[], signal:AbortSignal, shopping=false) {
  const url = new URL(process.env.NEXT_PUBLIC_KEYWORD_API_URL || 'https://kitsnode.vercel.app/api/keywords');
  url.searchParams.set('keywords',terms.join(','));
  if (shopping) {
    url.searchParams.set('mode','shopping');
    url.searchParams.set('details','1');
    url.searchParams.set('view','opportunity');
  }
  const response = await fetch(url,{signal,credentials:'omit',cache:'no-store'});
  if ([401,403,503].includes(response.status)) throw new Unlinked();
  const data = await response.json();
  if (!response.ok) {
    if (['NAVER_AUTH_ERROR','SHOPPING_AUTH_ERROR'].includes(data?.code)) throw new Unlinked();
    throw Error();
  }
  return data;
}

async function shoppingRows(terms:string[], signal:AbortSignal) {
  const data = await request(terms,signal,true);
  if (data.source!=='naver-shopping' || !Array.isArray(data.products) ||
      typeof data.fetchedAt!=='string' || !Number.isFinite(Date.parse(data.fetchedAt))) throw Error();
  const rows = terms.map(term => readShopping(data.products.find((p:ShoppingRow) =>
    normalizeKeyword(clean(p?.keyword))===normalizeKeyword(term)),term));
  return {rows, date:data.fetchedAt as string};
}

export async function fetchMarket(term:string, signal:AbortSignal): Promise<Market> {
  const market = emptyMarket(term);
  if (!term || /[,，\n]/.test(term)) return {...market,demand:'missing',shopping:'failed'};
  const [search, shop] = await Promise.allSettled([
    request([term],signal).then(validateKeywordResponse), shoppingRows([term],signal),
  ]);
  if (search.status==='fulfilled') {
    const {keywords,fetchedAt,queriedKeywords} = search.value;
    const key = normalizeKeyword(term);
    const rows = queriedKeywords.some(q => normalizeKeyword(q)===key) ? selectProductKeywords(term,keywords) : [];
    const exact = rows.find(r => normalizeKeyword(r.keyword)===key);
    market.searchedAt = fetchedAt;
    if (exact) {
      market.volume = rowVolume(exact,'all');
      market.pc = rowVolume(exact,'pc');
      market.mobile = rowVolume(exact,'mobile');
    }
    market.demand = market.volume ? 'found' : 'missing';
    const seen = new Set([key]);
    for (const row of rows) {
      const related = normalizeKeyword(row.keyword);
      if (seen.has(related) || /[,，\n]/.test(related)) continue;
      seen.add(related);
      market.related.push({term:row.keyword,volume:rowVolume(row,'all')});
    }
  } else market.demand = search.reason instanceof Unlinked ? 'unlinked' : 'failed';
  if (shop.status==='rejected') {
    market.shopping = shop.reason instanceof Unlinked ? 'unlinked' : 'failed';
    return market;
  }
  const main = shop.value.rows[0];
  market.count = main.count;
  market.shopping = 'found';
  market.shoppedAt = shop.value.date;
  market.sample = summarizeProducts(main.items);
  // Only compare supply densities where the same category dominates all samples.
  if (market.sample.category && main.count>0 && market.related.length>=3 && market.volume) {
    try {
      const peers = await shoppingRows(market.related.map(r=>r.term),signal);
      market.peerDate = peers.date;
      peers.rows.forEach((row,i) => {
        if (summarizeProducts(row.items).category===market.sample?.category) market.related[i].count=row.count;
      });
    } catch { /* The primary sample is still usable without peer counts. */ }
  }
  return market;
}
