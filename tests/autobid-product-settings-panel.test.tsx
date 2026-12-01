import test from 'node:test';import assert from 'node:assert/strict';import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {AutobidProductSettingsPanel,validProductSettings} from '../src/components/agency/autobid-product-settings-panel';import {validProductDraft} from '../keyword-api/src/autobid-product-draft-http.mjs';
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333',contextId='44444444-4444-4444-8444-444444444444',loadId='55555555-5555-4555-8555-555555555555',identity={actorId,sessionId,connectionId,contextId};
const settings={minBid:50,maxBid:1000,maxChange:100,dailyBudget:50000,windows:[{day:0,startMinute:540,endMinute:1080,pcRank:1,mobileRank:2,maxBid:800}]},preferences={days:[0,1],startMinute:600,endMinute:1200,minBid:100,maxBid:700,dailyBudget:30000,notes:'합성 요청'};
const props={...identity,productId:'nad-example',productName:'합성 상품',requestView:{...identity,status:'ready' as const,preferences},settingsView:{...identity,status:'ready' as const,productId:'nad-example',loadId,revision:2,settings}};
test('disabled, loading, stale scope or malformed settings never show another target draft',()=>{
 assert.equal(renderToStaticMarkup(<AutobidProductSettingsPanel {...props}/>),'');
 for(const settingsView of [{status:'loading' as const},{...props.settingsView,productId:'nad-other'},{...props.settingsView,sessionId:loadId},{...props.settingsView,settings:{...settings,maxBid:5}}]){const html=renderToStaticMarkup(<AutobidProductSettingsPanel {...props} enabled settingsView={settingsView}/>);assert.doesNotMatch(html,/<form/);}
});
test('shows requested values beside nonexecuting settings and blocks unsafe stale request',()=>{
 const html=renderToStaticMarkup(<AutobidProductSettingsPanel {...props} enabled/>);assert.match(html,/합성 상품/);assert.match(html,/광고주 요청사항/);assert.match(html,/합성 요청/);assert.match(html,/30,000원/);assert.match(html,/value="50000"/);assert.match(html,/집행 제한이나 경고에는 아직 연결되지 않았습니다/);assert.match(html,/자동입찰은 시작되지 않습니다/);assert.match(html,/<button type="submit" disabled=""/);
 const stale=renderToStaticMarkup(<AutobidProductSettingsPanel {...props} enabled requestView={{...props.requestView,contextId:loadId}}/>);assert.match(stale,/요청사항을 확인하지 못했습니다/);assert.doesNotMatch(stale,/합성 요청/);assert.match(stale,/<button type="submit" disabled=""/);
});
test('client and server reject the same malformed settings',()=>{
 for(const value of [settings,{...settings,dailyBudget:null},{...settings,dailyBudget:0},{...settings,windows:[]},{...settings,windows:[settings.windows[0],settings.windows[0]]},{...settings,maxChange:11},{...settings,dailyBudget:-1},{...settings,unexpected:true}])assert.equal(validProductSettings(value),validProductDraft(value));
});
