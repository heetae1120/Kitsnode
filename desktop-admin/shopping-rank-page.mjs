/** Self-contained, read-only DOM function. It can be serialized into an isolated
 * browser context. It NEVER follows an ad link, reads cookies or makes requests.
 * The host must validate final URL and use its own trusted collection timestamp.
 * PC shopping first page only; mobile/integrated search are not verified. */
export function collectShoppingAdRankDocument({expectedKeyword,expectedDevice='PC',expectedSurface='SHOPPING_SEARCH'}={}){
 const fail=reason=>({ok:false,status:'unavailable',reason});
 const keywordKey=x=>x.trim().normalize('NFC').toLocaleUpperCase('en-US');
 const keywordValid=x=>typeof x==='string'&&x.trim().length>0&&x.trim().length<=100&&!/[\u0000-\u001f\u007f]/u.test(x);
 const positive=(x,max=100)=>typeof x==='string'&&/^[1-9][0-9]*$/.test(x)&&Number.isSafeInteger(Number(x))&&Number(x)<=max?Number(x):null;
 if(!keywordValid(expectedKeyword)||expectedDevice!=='PC'||expectedSurface!=='SHOPPING_SEARCH')return fail('unsupported_context');
 let source;try{source=new URL(location.href);}catch{return fail('unsupported_context');}
 if(source.origin!=='https://search.shopping.naver.com'||source.pathname!=='/search/all'||source.username||source.password||source.hash)return fail('unsupported_context');
 if(source.searchParams.getAll('query').length!==1||!keywordValid(source.searchParams.get('query'))||keywordKey(source.searchParams.get('query'))!==keywordKey(expectedKeyword))return fail('keyword_mismatch');
 if(source.searchParams.has('pagingIndex')&&(source.searchParams.getAll('pagingIndex').length!==1||source.searchParams.get('pagingIndex')!=='1'))return fail('unsupported_page');
 // Other filters can alter the auction context and must be supported explicitly.
 if([...source.searchParams.keys()].some(k=>!['query','pagingIndex','sort'].includes(k))||source.searchParams.has('sort')&&(source.searchParams.getAll('sort').length!==1||source.searchParams.get('sort')!=='rel'))return fail('unsupported_filters');
 if(typeof navigator==='undefined'||typeof navigator.userAgent!=='string'||/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent))return fail('unsupported_device');
 const body=typeof document.body?.innerText==='string'?document.body.innerText:'';
 if(/접속이 일시적으로 제한|자동입력 방지|비정상적인 접근|보안 확인/.test(body))return fail('access_restricted');
 const anchors=Array.from(document.querySelectorAll('a[data-shp-contents-id][data-shp-area-id="title"]'));
 if(anchors.length>2000)return fail('too_many_markers');
 const ads=new Map(),ranks=new Map();
 for(const anchor of anchors){
  const get=name=>anchor.getAttribute(name);
  const type=get('data-shp-contents-type'),group=get('data-shp-contents-grp'),inventory=get('data-shp-inventory'),adId=get('data-shp-contents-id');
  // Ignore organic cards even when the product ID or title matches our target.
  const shoppingAdInventory=inventory==='lst*A'||inventory==='img*A';
  if(type!=='SA_prod'&&group!=='ad'&&!shoppingAdInventory)continue;
  if(type!=='SA_prod'||group!=='ad'||!shoppingAdInventory||typeof adId!=='string')return fail('inconsistent_ad_markers');
  // PMax uses a shopping product identity, not a Search Ads material identity.
  // Never invent a nad-* mapping or count its rank as verified target coverage.
  if(/^pmax-[1-9][0-9]{0,19}$/.test(adId))continue;
  if(!/^nad-[A-Za-z0-9-]{1,100}$/.test(adId))return fail('inconsistent_ad_markers');
  if(typeof anchor.getBoundingClientRect!=='function')return fail('visibility_unverified');
  const rect=anchor.getBoundingClientRect();if(!Number.isFinite(rect.width)||!Number.isFinite(rect.height))return fail('visibility_unverified');
  if(rect.width<=0||rect.height<=0)continue;
  const slotRank=positive(get('data-shp-contents-rank'),10000);if(slotRank===null)return fail('missing_slot_metadata');
  const details=get('data-shp-contents-dtl');let data;
  if(typeof details!=='string'||details.length>8192)return fail('missing_ad_metadata');
  try{data=JSON.parse(details);}catch{return fail('invalid_ad_metadata');}
  if(!Array.isArray(data)||data.length>50)return fail('invalid_ad_metadata');
  const orders=data.filter(x=>x?.key==='ad_expose_order'),products=data.filter(x=>x?.key==='nv_mid');
  if(orders.length!==1||products.length!==1)return fail('missing_ad_metadata');
  const rank=positive(orders[0].value),shoppingProductId=products[0].value;
  if(rank===null||typeof shoppingProductId!=='string'||!/^[1-9][0-9]{0,19}$/.test(shoppingProductId))return fail('invalid_ad_metadata');
  const row={adId,rank,slotRank,shoppingProductId},prior=ads.get(adId);
  if(prior&&(prior.rank!==rank||prior.slotRank!==slotRank||prior.shoppingProductId!==shoppingProductId))return fail('conflicting_ad_identity');
  if(ranks.has(rank)&&ranks.get(rank)!==adId)return fail('conflicting_ad_rank');
  ads.set(adId,row);ranks.set(rank,adId);
 }
 if(!ads.size)return fail('no_verified_ad_markers');
 const rows=[...ads.values()].sort((a,b)=>a.rank-b.rank);let searchedThroughRank=0;
 while(ranks.has(searchedThroughRank+1))searchedThroughRank++;
 return {ok:true,status:'observed',sourceContract:'naver_shopping_dom_shp_v1',keyword:expectedKeyword.trim().normalize('NFC'),device:'PC',surface:'SHOPPING_SEARCH',page:1,observedAtMs:Date.now(),coverage:'rendered_dom_only',complete:false,searchedThroughRank,ads:rows};
}
