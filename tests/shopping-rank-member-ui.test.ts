import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ShoppingRankEstimatePage from '../src/app/store/ads/rank-estimate/page';
import {createShoppingPreviewClient} from '../src/lib/shopping-preview-client.mjs';
import {shoppingItemOptions} from '../src/components/store/shopping-rank-estimate-panel';

test('unique names omit IDs, duplicate names retain IDs and unnamed items remain identifiable',()=>{
 assert.deepEqual(shoppingItemOptions([{id:'nad-one',name:'QP1000C'},{id:'nad-two',name:'동일 상품'},{id:'nad-three',name:' 동일 상품 '},{id:'nad-four',name:''},{id:'nad-five'}]),[
  {value:'nad-one',label:'QP1000C'},{value:'nad-two',label:'동일 상품 · nad-two'},{value:'nad-three',label:'동일 상품 · nad-three'},{value:'nad-four',label:'nad-four'},{value:'nad-five',label:'nad-five'},
 ]);
});

test('rank page is a read-only shopping estimate entry',()=>{
 const html=renderToStaticMarkup(React.createElement(ShoppingRankEstimatePage));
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
