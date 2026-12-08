const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const stamp=x=>Number.isSafeInteger(x)&&x>=0;
const keyword=x=>typeof x==='string'&&x.trim().length>0&&x.trim().length<=100&&!/[\u0000-\u001f\u007f]/u.test(x);
const key=x=>x.trim().normalize('NFC').toLocaleUpperCase('en-US');

/** Structural validation of output from the trusted isolated collector host.
 * Caller MUST authenticate collector provenance and fetch the exact ad->group
 * mapping from server storage. A renderer JSON object is never proof of rank.
 * The provider-visible nad ID, not title or shopping product ID, binds a group. */
export function bindShoppingAdRankObservation({capture,expected,collectorId,nowMs,maxAgeMs=120000}={}){
 const fail=reason=>({ok:false,status:'unavailable',reason});
 if(!uuid(expected?.connectionId)||!id(expected.campaignId,'cmp')||!id(expected.groupId,'grp')||!id(expected.productId,'nad')||!keyword(expected.keyword)||expected.device!=='PC'||expected.surface!=='SHOPPING_SEARCH'||typeof collectorId!=='string'||!/^[A-Za-z0-9._:-]{1,100}$/.test(collectorId)||!stamp(nowMs)||!stamp(maxAgeMs)||maxAgeMs<1||maxAgeMs>300000)return fail('invalid_input');
 if(capture?.ok!==true||capture.status!=='observed')return fail('capture_unavailable');
 if(capture.sourceContract!=='naver_shopping_dom_shp_v1'||capture.device!=='PC'||capture.surface!=='SHOPPING_SEARCH'||capture.page!==1||capture.coverage!=='rendered_dom_only'||capture.complete!==false||!keyword(capture.keyword)||key(capture.keyword)!==key(expected.keyword))return fail('context_mismatch');
 if(!stamp(capture.observedAtMs)||capture.observedAtMs>nowMs||nowMs-capture.observedAtMs>maxAgeMs)return fail('stale');
 if(!Array.isArray(capture.ads)||capture.ads.length<1||capture.ads.length>100||!stamp(capture.searchedThroughRank)||capture.searchedThroughRank>100)return fail('invalid_capture');
 const ids=new Set(),ranks=new Set();
 for(const row of capture.ads){
  if(!id(row?.adId,'nad')||!Number.isSafeInteger(row.rank)||row.rank<1||row.rank>100||!Number.isSafeInteger(row.slotRank)||row.slotRank<1||row.slotRank>10000||typeof row.shoppingProductId!=='string'||!/^[1-9][0-9]{0,19}$/.test(row.shoppingProductId)||ids.has(row.adId)||ranks.has(row.rank))return fail('invalid_capture');
  ids.add(row.adId);ranks.add(row.rank);
 }
 let prefix=0;while(ranks.has(prefix+1))prefix++;
 if(prefix!==capture.searchedThroughRank)return fail('invalid_coverage');
 const exact=capture.ads.find(r=>r.adId===expected.productId);
 const common={connectionId:expected.connectionId,campaignId:expected.campaignId,groupId:expected.groupId,productId:expected.productId,keyword:expected.keyword.trim().normalize('NFC'),device:'PC',surface:'SHOPPING_SEARCH',placement:'AD',groupAttribution:'exact_ad_id',collectorId,observedAtMs:capture.observedAtMs,coverage:'rendered_dom_only',complete:false};
 if(exact)return {ok:true,observation:{...common,status:'observed',rank:exact.rank,searchedThroughRank:Math.max(prefix,exact.rank),slotRank:exact.slotRank,shoppingProductId:exact.shoppingProductId}};
 if(prefix<1)return fail('insufficient_coverage');
 // Absence refers only to this observed prefix, never the whole first page.
 return {ok:true,observation:{...common,status:'not_found',searchedThroughRank:prefix}};
}
