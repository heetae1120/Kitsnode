import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {collectShoppingAdRankDocument} from '../../browser-extension/shopping-capture/ad-rank-page.mjs';
import {bindShoppingAdRankObservation} from './autobid-shopping-rank-observation.mjs';
import {validateRankObservation,calculateObservedRankBid} from './autobid-keyword-operations.mjs';
const evidence=JSON.parse(readFileSync(new URL('../../tests/fixtures/shopping-ad-rank-dom-evidence.json',import.meta.url),'utf8'));
const first=evidence.anchors[1];
const args={expectedKeyword:evidence.query,expectedDevice:'PC',expectedSurface:'SHOPPING_SEARCH'};
const baseUrl='https://search.shopping.naver.com/search/all?query='+encodeURIComponent(evidence.query);
function collect(anchors=evidence.anchors,options={}){
 const context={URL,location:{href:options.url??baseUrl},navigator:{userAgent:options.userAgent??'Mozilla/5.0 Windows NT 10.0 Chrome/150'},document:{body:{innerText:options.body??''},querySelectorAll(selector){assert.equal(selector,'a[data-shp-contents-id][data-shp-area-id="title"]');return anchors.map(a=>({getAttribute:name=>a[name]??null,getBoundingClientRect:()=>({width:a.hidden?0:100,height:a.hidden?0:30}),get textContent(){throw Error('title must not be read to infer identity');}}));}},Date:{now:()=>200000}};
 // Serialized function executes in a fresh context without module closures.
 return JSON.parse(JSON.stringify(runInNewContext(`(${collectShoppingAdRankDocument.toString()})(${JSON.stringify(options.args??args)})`,context)));
}
const expected={connectionId:'00000000-0000-4000-8000-000000000001',campaignId:'cmp-test',groupId:'grp-test',productId:first['data-shp-contents-id'],keyword:evidence.query,device:'PC',surface:'SHOPPING_SEARCH'};
const bind=(capture,changes={})=>bindShoppingAdRankObservation({capture,expected,collectorId:'isolated-electron-pc-v1',nowMs:200000,...changes});
const synthetic=(adId,rank,slotRank)=>({...first,'data-shp-contents-id':adId,'data-shp-contents-rank':String(slotRank),'data-shp-contents-dtl':JSON.stringify([{key:'nv_mid',value:'10000000001'},{key:'ad_expose_order',value:String(rank)}])});

test('read-only page function is self-contained and uses ad_expose_order rather than mixed slot',()=>{
 const capture=collect();assert.equal(capture.ok,true);assert.equal(capture.ads.length,1);assert.equal(capture.ads[0].rank,1);assert.equal(capture.ads[0].slotRank,2);assert.equal(capture.ads[0].adId,expected.productId);assert.equal(capture.searchedThroughRank,1);assert.equal(capture.complete,false);assert.equal(capture.coverage,'rendered_dom_only');assert.equal(Object.hasOwn(capture,'sourceUrl'),false);
});
test('organic product at slot one never becomes a matching ad',()=>{
 const capture=collect(),result=bind(capture,{expected:{...expected,productId:'nad-our-absent-ad'}});assert.equal(result.ok,true);assert.equal(result.observation.status,'not_found');assert.equal(result.observation.searchedThroughRank,1);assert.equal(Object.hasOwn(result.observation,'rank'),false);
});
test('duplicate title/image DOM markers cannot change exact identity or rank',()=>{
 const capture=collect([first,{...first},synthetic('nad-another',2,3)]);assert.equal(capture.ok,true);assert.equal(capture.ads.length,2);
 assert.equal(bind(capture).observation.productId,first['data-shp-contents-id']);
});
test('conflicting repeated ad identity, duplicate ad ranks and missing metadata fail closed',()=>{
 assert.equal(collect([first,{...first,'data-shp-contents-rank':'9'}]).reason,'conflicting_ad_identity');
 assert.equal(collect([first,synthetic('nad-other',1,3)]).reason,'conflicting_ad_rank');
 assert.equal(collect([{...first,'data-shp-contents-dtl':null}]).reason,'missing_ad_metadata');
 assert.equal(collect([{...first,'data-shp-contents-dtl':'[]'}]).reason,'missing_ad_metadata');
 assert.equal(collect([{...first,'data-shp-inventory':'lst*N'}]).reason,'inconsistent_ad_markers');
});
test('hidden or organic-only cards do not count as verified ad observations',()=>{
 assert.equal(collect([{...first,hidden:true}]).reason,'no_verified_ad_markers');assert.equal(collect([evidence.anchors[0]]).reason,'no_verified_ad_markers');
});
test('only exact first-page PC shopping context is supported',()=>{
 assert.equal(collect(undefined,{url:baseUrl+'&pagingIndex=2'}).reason,'unsupported_page');
 assert.equal(collect(undefined,{url:baseUrl+'&cat_id=1'}).reason,'unsupported_filters');
 assert.equal(collect(undefined,{url:baseUrl+'&sort=price_asc'}).reason,'unsupported_filters');
 assert.equal(collect(undefined,{url:'https://search.naver.com/search.naver?query='+encodeURIComponent(evidence.query)}).reason,'unsupported_context');
 assert.equal(collect(undefined,{userAgent:'Mozilla/5.0 Android Mobile'}).reason,'unsupported_device');
 assert.equal(collect(undefined,{args:{...args,expectedDevice:'MOBILE'}}).reason,'unsupported_context');
 assert.equal(collect(undefined,{args:{...args,expectedSurface:'INTEGRATED_SEARCH'}}).reason,'unsupported_context');
 assert.equal(collect(undefined,{url:baseUrl+'&query='+encodeURIComponent(evidence.query)}).reason,'keyword_mismatch');
 assert.equal(collect(undefined,{args:{...args,expectedKeyword:'리큐엠 보조배터리'}}).reason,'keyword_mismatch');
});
test('restricted access pages are explicit unavailable and never treated as no rank',()=>{
 assert.equal(collect(undefined,{body:'접속이 일시적으로 제한되었습니다.'}).reason,'access_restricted');
});
test('exact provider ad ID binds authoritative group and passes rank observation contract',()=>{
 const result=bind(collect());assert.equal(result.ok,true);assert.equal(result.observation.groupAttribution,'exact_ad_id');assert.equal(result.observation.groupId,'grp-test');assert.equal(result.observation.rank,1);
 assert.equal(validateRankObservation({observation:result.observation,expected,nowMs:200000}).ok,true);
});
test('mapping does not trust title, product similarity or unknown collector capture shape',()=>{
 const capture=collect();capture.ads[0].shoppingProductId='91403238429';assert.equal(bind(capture,{expected:{...expected,productId:'nad-different'}}).observation.status,'not_found');
 assert.equal(bind({...capture,sourceContract:'renderer-anything'}).reason,'context_mismatch');
 assert.equal(bind({...capture,device:'MOBILE'}).reason,'context_mismatch');
 assert.equal(bind({...capture,complete:true}).reason,'context_mismatch');
});
test('capture freshness and claimed coverage are verified',()=>{
 const capture=collect();assert.equal(bind(capture,{nowMs:400000}).reason,'stale');assert.equal(bind(capture,{nowMs:100000}).reason,'stale');
 assert.equal(bind({...capture,searchedThroughRank:10}).reason,'invalid_coverage');
 assert.equal(bind({...capture,ads:[...capture.ads,...capture.ads]}).reason,'invalid_capture');
});
test('gaps can establish exact observed rank but cannot claim a missing leading prefix',()=>{
 const capture=collect([synthetic('nad-fourth',4,5)]);assert.equal(capture.searchedThroughRank,0);
 assert.equal(bind(capture).reason,'insufficient_coverage');
 const exact=bind(capture,{expected:{...expected,productId:'nad-fourth'}});assert.equal(exact.ok,true);assert.equal(exact.observation.rank,4);
});
test('not-found observations never trigger an automatic bid increase',()=>{
 const capture=collect(),e={...expected,productId:'nad-absent'},one=bind(capture,{expected:e}).observation;
 const result=calculateObservedRankBid({observations:[{...one,observedAtMs:180000},one],expected:e,nowMs:200000,currentBid:100,minBid:50,maxBid:1000,maxChange:50,targetRank:3,lastChangedAtMs:0,eligible:true});assert.equal(result.proposedBid,100);assert.equal(result.reason,'not_found');
});
