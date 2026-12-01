import test from 'node:test';import assert from 'node:assert/strict';import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {AdvertiserRequestPanel} from '../src/components/agency/advertiser-request-panel';
const scopeId='11111111-1111-4111-8111-111111111111',actorId='22222222-2222-4222-8222-222222222222',sessionId='33333333-3333-4333-8333-333333333333',loadId='44444444-4444-4444-8444-444444444444';
const identity={scopeId,actorId,sessionId}, props={...identity,advertiserName:'광고주 가'}, ready={...identity,status:'ready' as const,loadId,revision:1,preferences:{days:[0,4],startMinute:540,endMinute:1440,minBid:100,maxBid:500,dailyBudget:30000,notes:'기존 요청'}};
test('default off, loading, stale identity and malformed records cannot render editable form',()=>{
 assert.equal(renderToStaticMarkup(<AdvertiserRequestPanel {...props} view={ready}/>),'');
 for(const view of [{status:'loading' as const}, {...ready,sessionId:loadId}, {...ready,preferences:{days:[]}}]) { const html=renderToStaticMarkup(<AdvertiserRequestPanel enabled {...props} view={view}/>);assert.doesNotMatch(html,/<form/); }
});
test('restores validated existing preferences and disables save without adapter',()=>{
 const html=renderToStaticMarkup(<AdvertiserRequestPanel enabled {...props} view={ready}/>);
 assert.match(html,/저장된 요청사항/);assert.match(html,/기존 요청/);assert.match(html,/value="30000"/);assert.match(html,/value="24:00"/);assert.match(html,/변경사항 없음/);assert.match(html,/요청사항 저장소가 아직 연결되지 않았습니다/);assert.match(html,/<button type="submit" disabled=""/);
});
