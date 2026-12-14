import {normalizeKeyword} from './keyword-budget';
import {priceStats,productLink} from './starter-market';

type Comparison = '동급'|'용량'|'구성'|'액세서리'|'렌탈'|'무관'|'판단 보류';
export type AdObservation = {
  keyword:string;
  targetProduct:string;
  device:'PC'|'MOBILE';
  observedAt:string;
  placement:'naver-shopping-ad';
  items:{
    ad:true; productId:string; title:string; brand:string|null; price:number;
    page:1|2; position:number; url:string; comparison:Comparison;
  }[];
};

// Administrator-reviewed captures only. Each entry is one device and one observation session.
export const verifiedObservations: readonly AdObservation[] = [];

export function reviewedPrices(product:string, term:string, records=verifiedObservations, now=Date.now()) {
  const matches = records.filter(record => record.placement==='naver-shopping-ad'
    && normalizeKeyword(record.keyword)===normalizeKeyword(term)
    && normalizeKeyword(record.targetProduct)===normalizeKeyword(product)
    && ['PC','MOBILE'].includes(record.device)
    && Date.parse(record.observedAt)<=now && now-Date.parse(record.observedAt)<=30*86400000);
  for (const record of matches.sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt))) {
    const slots = new Set<string>();
    const valid = record.items.every(row => {
      const slot = row.page+'-'+row.position;
      if (row.ad!==true || ![1,2].includes(row.page) || slots.has(slot) ||
          !Number.isInteger(row.position) || row.position<1 || !row.title.trim() ||
          !row.productId.trim() || !productLink(row.url) || !Number.isSafeInteger(row.price) || row.price<=0) return false;
      slots.add(slot);
      return true;
    });
    if (!valid || new Set(record.items.map(row=>row.page)).size!==2) continue;
    const distinct = new Map<string,number>();
    for (const row of record.items) {
      const id = row.productId.trim();
      if (row.comparison==='동급' && !distinct.has(id)) distinct.set(id,row.price);
    }
    return {
      source:'관리자 확인 · 네이버 쇼핑검색광고 1~2페이지', device:record.device, date:record.observedAt,
      observed:record.items.length, comparable:distinct.size, prices:priceStats([...distinct.values()]),
    };
  }
  return null;
}

export function reviewedObservationsFor(product:string,term:string,ad:NonNullable<ReturnType<typeof reviewedPrices>>) {
  return verifiedObservations.find(r=>r.observedAt===ad.date && r.device===ad.device &&
    normalizeKeyword(product)===normalizeKeyword(r.targetProduct) && normalizeKeyword(term)===normalizeKeyword(r.keyword)
    && reviewedPrices(product,term,[r],Date.parse(ad.date)));
}
