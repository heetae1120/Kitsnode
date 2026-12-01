import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AutobidProductBudgetStatus } from '../src/components/agency/autobid-product-budget-status';

const identity={actorId:'00000000-0000-4000-8000-000000000001',sessionId:'00000000-0000-4000-8000-000000000002',connectionId:'00000000-0000-4000-8000-000000000003',contextId:'00000000-0000-4000-8000-000000000004'};
const now=Date.parse('2026-12-01T03:00:00Z');
const view={...identity,status:'ready' as const,productId:'nad-example',loadId:'00000000-0000-4000-8000-000000000005',serverNowMs:now,dayKst:'2026-12-01',budgetWon:1000,running:true,stopReason:null,stoppedOn:null,dataStatus:'current' as const,spendWon:950,asOfMs:now-60000,observedAtMs:now};
const render=(changes:Record<string,unknown>={},outer:Record<string,unknown>={})=>renderToStaticMarkup(<AutobidProductBudgetStatus {...identity} enabled latestLoadId={view.loadId} clock={()=>now} productId="nad-example" productName="합성 상품" view={{...view,...changes} as typeof view} {...outer}/>);
test('disabled and context mismatches never render budget',()=>{assert.equal(render({}, {enabled:false}),'');for(const [key,value] of Object.entries({actorId:identity.sessionId,sessionId:identity.actorId,connectionId:identity.actorId,contextId:identity.actorId,productId:'nad-other'})){const html=render({[key]:value});assert.match(html,/확인하지 못했습니다/);assert.doesNotMatch(html,/950원/);}});
test('same day stale data stays visible with warning, but previous day cannot be displayed as today',()=>{const html=render({dataStatus:'stale'});assert.match(html,/950원/);assert.match(html,/오늘의 마지막 확인 비용을 기준으로 사용할 예정/);assert.match(render({asOfMs:Date.parse('2026-11-30T10:00:00Z')}),/확인하지 못했습니다/);assert.match(render({observedAtMs:now+1}),/확인하지 못했습니다/);});
test('zero and unavailable are distinct and inconsistent running state warns',()=>{const zero=render({budgetWon:0,spendWon:0});assert.match(zero,/0원/);assert.match(zero,/중지가 기록되지 않았습니다/);const absent=render({dataStatus:'unavailable',spendWon:null,asOfMs:null,observedAtMs:null,budgetWon:null});assert.match(absent,/설정되지 않음/);assert.match(absent,/확인 불가/);assert.match(absent,/오늘 확인된 광고비가 없어/);assert.doesNotMatch(absent,/0원/);});
test('budget stop requires manual restart and offers no enabled action',()=>{const html=render({running:false,stopReason:'budget',stoppedOn:'2026-11-30'});assert.match(html,/다음 날 이후/);assert.match(html,/자동 재시작하지 않습니다/);assert.match(html,/<button type="button" disabled="">/);});

test('request identity and KST clock prevent old responses and midnight snapshots',()=>{assert.match(render({}, {latestLoadId:'00000000-0000-4000-8000-000000000009'}),/확인하지 못했습니다/);assert.match(render({}, {clock:()=>Date.parse('2026-12-01T15:00:00Z')}),/확인하지 못했습니다/);assert.match(render({}, {clock:()=>now-1}),/확인하지 못했습니다/);const aged=render({}, {clock:()=>now+600001});assert.match(aged,/10분이 지났습니다/);assert.match(aged,/950원/);});
