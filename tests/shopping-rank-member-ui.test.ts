import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {existsSync, readFileSync} from 'node:fs';
import {createShoppingPreviewClient} from '../src/lib/shopping-preview-client.mjs';
import {ShoppingRankEstimatePanel,RankEstimateResult,shoppingItemOptions,pcPositionOptions,mobilePositionOptions} from '../src/components/store/shopping-rank-estimate-panel';

test('PC supports ranks 1–3 while mobile supports ranks 1–4',()=>{
 assert.deepEqual(pcPositionOptions.map(x=>x.value),['1','2','3']);
 assert.deepEqual(mobilePositionOptions.map(x=>x.value),['1','2','3','4']);
});

test('unique names omit IDs, duplicate names retain IDs and unnamed items remain identifiable',()=>{
 assert.deepEqual(shoppingItemOptions([{id:'nad-one',name:'QP1000C'},{id:'nad-two',name:'동일 상품'},{id:'nad-three',name:' 동일 상품 '},{id:'nad-four',name:''},{id:'nad-five'}]),[
  {value:'nad-one',label:'QP1000C'},{value:'nad-two',label:'동일 상품 · nad-two'},{value:'nad-three',label:'동일 상품 · nad-three'},{value:'nad-four',label:'nad-four'},{value:'nad-five',label:'nad-five'},
 ]);
});

test('rank estimate is archived and has no public route or entry',()=>{
 assert.equal(existsSync(new URL('../src/app/store/ads/rank-estimate/page.tsx',import.meta.url)),false);
 for(const path of ['../src/components/agency/agency-home.tsx','../src/components/store/store-pages.tsx']){
  assert.doesNotMatch(readFileSync(new URL(path,import.meta.url),'utf8'),/RankEstimatePopup|rank-estimate/);
 }
 const html=renderToStaticMarkup(React.createElement(ShoppingRankEstimatePanel));
 assert.match(html,/목표 순위 예상 입찰가/);assert.match(html,/조회 전용/);
 assert.doesNotMatch(html,/유니킴|QP1000C|입찰가 변경하기/);
});

test('rank estimate accepts the deployed response without optional timestamps',async()=>{
 const expected={status:'comparison_available',execution:'disabled',pc:{position:1,bid:610,withinCap:true},mobile:{position:2,bid:730,withinCap:true},bothEstimatesWithinCap:true,simultaneousRank:'unverified',rankGuaranteed:false};
 let body:Record<string,unknown>|undefined;
 const client=createShoppingPreviewClient({enabled:true,fetcher:async(_url,init)=>{body=JSON.parse(String(init?.body));return Response.json({result:expected})}})!;
 const request={connectionId:'11111111-1111-4111-8111-111111111111',kind:'product',campaignId:'cmp-example',groupId:'grp-example',targetId:'nad-example',pcPosition:1,mobilePosition:2,maxBid:100000};
 const actual=await client.rankEstimate('test.token',request,new AbortController().signal);
 assert.deepEqual(body,request);assert.deepEqual(actual,expected);
});

test('provider minimum is unchanged and clearly distinguished from keyword-specific estimate',()=>{
 const estimate={status:'comparison_available' as const,execution:'disabled' as const,pc:{position:1,bid:50,withinCap:true},mobile:{position:2,bid:60,withinCap:true}};
 const html=renderToStaticMarkup(React.createElement(RankEstimateResult,{estimate}));
 assert.match(html,/50원/);assert.match(html,/60원/);assert.match(html,/특정 검색어의 입찰가가 아닙니다/);assert.match(html,/네이버에서 반환한 값/);assert.match(html,/단독으로 사용하지 마세요/);
 const unavailable=renderToStaticMarkup(React.createElement(RankEstimateResult,{estimate:{status:'unavailable',execution:'disabled'}}));
 assert.match(unavailable,/확인하지 못했습니다/);assert.doesNotMatch(unavailable,/50원|0원/);
 const regular=renderToStaticMarkup(React.createElement(RankEstimateResult,{estimate:{...estimate,pc:{...estimate.pc,bid:60}}}));
 assert.doesNotMatch(regular,/50원은 네이버/);
});
