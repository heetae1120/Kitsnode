import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSearchTermCsv,recommendRepresentativeKeywords,planCrossExclusions,validateRankObservation,calculateObservedRankBid,deriveAdvertisingStatus,buildSupervisorReport} from './autobid-keyword-operations.mjs';

const connectionId='00000000-0000-4000-8000-000000000001';
const scope={connectionId,campaignId:'cmp-test',groupId:'grp-a',productId:'nad-a'};
const period={from:'2026-11-04',to:'2026-12-03'};
const header='검색어,노출수,클릭수,총비용,직접전환율(%)';
const parse=csv=>parseSearchTermCsv({csv,scope,period});
const groups=[{...scope,exclusions:[]},{...scope,groupId:'grp-b',productId:'nad-b',exclusions:[]}];
const term=(keyword,impressions)=>({keyword,impressions,clicks:0,cost:0,directConversionRate:0});
const datasets=groups.map((g,i)=>({scope:g,period,source:'naver_search_term_csv',terms:[term('리큐엠',100-i),term(`대안${i}`,50-i)]}));
const assignments=groups.map((g,i)=>({...g,keyword:i?'미니보조배터리':'리큐엠',confirmed:true,profileId:`profile-${i}`,profileRevision:1}));
const expected={...scope,keyword:'리큐엠',device:'PC',surface:'SHOPPING_SEARCH'};
const obs=(rank,observedAtMs)=>({...expected,rank,observedAtMs,status:'observed',placement:'AD',groupAttribution:'exact_ad_id',collectorId:'trusted-test-fixture',searchedThroughRank:10});
const rankInput={expected,nowMs:240000,currentBid:200,minBid:50,maxBid:500,maxChange:50,targetRank:3,lastChangedAtMs:0,cooldownMs:60000,eligible:true,observations:[obs(6,180000),obs(5,240000)]};

test('CSV handles BOM, CRLF, quoted Korean search terms and formatted currency',()=>{
 const result=parse(`\uFEFF${header}\r\n"리큐엠,배터리","1,200",16,"5,728원",25.00 %\r\n"인용""검색어",0,1,0원,0%\r\n`);
 assert.equal(result.ok,true);assert.equal(result.dataset.aggregation,'group');assert.deepEqual(result.dataset.terms[0],{keyword:'리큐엠,배터리',impressions:1200,clicks:16,cost:5728,directConversionRate:25});
 assert.equal(result.dataset.terms[1].keyword,'인용"검색어');assert.equal(result.dataset.terms[1].clicks,1);
});
test('CSV fails closed on duplicated terms, malformed numbers, columns and missing metadata',()=>{
 assert.equal(parse(`${header}\n리큐엠,1,0,0,0\n 리큐엠 ,2,0,0,0`).reason,'duplicate_keyword');
 assert.equal(parse(`${header}\n리큐엠,"1,20",0,0,0`).reason,'invalid_metrics');
 assert.equal(parse(`${header}\n리큐엠,1,0,0`).reason,'invalid_columns');
 assert.equal(parse(`${header}\n"리큐엠,1,0,0,0`).reason,'invalid_csv');
 assert.equal(parseSearchTermCsv({csv:header,scope,period:{from:'2026-02-30',to:'2026-12-03'}}).reason,'invalid_input');
 assert.equal(parseSearchTermCsv({csv:header,scope}).reason,'invalid_input');
});
test('recommendations use impressions, retain performance and require confirmation',()=>{
 const result=recommendRepresentativeKeywords({datasets,groups});assert.equal(result.ok,true);
 assert.equal(result.recommendations[0].suggestedKeyword,'리큐엠');
 assert.equal(result.recommendations[1].suggestedKeyword,'대안1');
 assert.equal(result.recommendations[0].requiresHumanConfirmation,true);assert.equal(result.execution,'disabled');
 const conflict=recommendRepresentativeKeywords({datasets:datasets.map(d=>({...d,terms:[term('리큐엠',10)]})),groups});
 assert.equal(conflict.recommendations[1].status,'assignment_conflict');
});
test('recommendations reject mixed periods and unknown group datasets',()=>{
 assert.equal(recommendRepresentativeKeywords({datasets:[datasets[0],{...datasets[1],period:{...period,from:'2026-12-01'}}],groups}).reason,'period_mismatch');
 assert.equal(recommendRepresentativeKeywords({datasets:[{...datasets[0],scope:{...scope,groupId:'grp-foreign'}}],groups}).reason,'invalid_dataset');
});
test('PC/mobile duplicate keyword requires verified disjoint scopes',()=>{
 const deviceGroups=groups.map((g,i)=>({...g,devices:[i?'MOBILE':'PC'],deviceScopeVerified:true}));
 assert.equal(recommendRepresentativeKeywords({datasets,groups:deviceGroups}).recommendations[1].suggestedKeyword,'리큐엠');
 assert.equal(recommendRepresentativeKeywords({datasets,groups:deviceGroups.map(g=>({...g,deviceScopeVerified:false}))}).recommendations[1].suggestedKeyword,'대안1');
 const same=assignments.map(a=>({...a,keyword:'리큐엠'}));
 assert.equal(planCrossExclusions({groups:deviceGroups,assignments:same}).status,'ready_for_review');
 assert.deepEqual(planCrossExclusions({groups:deviceGroups,assignments:same}).plans.map(p=>p.add),[[],[]]);
 assert.equal(planCrossExclusions({groups,assignments:same}).status,'blocked');
});
test('cross exclusion plan removes only its managed obsolete rows and preserves manual rows',()=>{
 const manual={keyword:'수동제외',matchType:'EXACT'};
 const obsolete={keyword:'옛대표',matchType:'EXACT',managedBy:'representative_keyword_plan'};
 const result=planCrossExclusions({groups:[{...groups[0],exclusions:[manual,obsolete]},groups[1]],assignments});
 assert.equal(result.status,'ready_for_review');assert.deepEqual(result.plans[0].preserve,[manual]);
 assert.deepEqual(result.plans[0].remove,[obsolete]);assert.equal(result.plans[0].add[0].keyword,'미니보조배터리');assert.equal(result.plans[0].add[0].matchType,'EXACT');
 assert.equal(result.execution,'disabled');
 const conflict=planCrossExclusions({groups:[{...groups[0],exclusions:[{keyword:'리큐',matchType:'PHRASE'}]},groups[1]],assignments});
 assert.equal(conflict.conflicts[0].reason,'representative_blocked_by_existing_exclusion');
 assert.equal(planCrossExclusions({groups,assignments:assignments.map(a=>({...a,confirmed:false}))}).reason,'unconfirmed_assignment');
});
test('rank contract rejects product-only attribution, scope mismatch, stale and unavailable',()=>{
 assert.equal(validateRankObservation({observation:obs(6,200000),expected,nowMs:240000}).rank,6);
 assert.equal(validateRankObservation({observation:{...obs(6,200000),groupAttribution:'product_only'},expected,nowMs:240000}).reason,'ambiguous_group_attribution');
 assert.equal(validateRankObservation({observation:{...obs(6,200000),groupId:'grp-b'},expected,nowMs:240000}).reason,'scope_mismatch');
 assert.equal(validateRankObservation({observation:obs(6,1),expected,nowMs:240000}).reason,'stale');
 assert.equal(validateRankObservation({observation:{...obs(6,200000),status:'not_found'},expected,nowMs:240000}).reason,'not_found');
});
test('observed bid proposal changes only for settled, fresh consistent observations',()=>{
 assert.equal(calculateObservedRankBid(rankInput).proposedBid,250);
 assert.equal(calculateObservedRankBid({...rankInput,observations:[obs(1,180000),obs(2,240000)]}).proposedBid,150);
 assert.equal(calculateObservedRankBid({...rankInput,currentBid:500}).proposedBid,500);
 assert.equal(calculateObservedRankBid({...rankInput,observations:[obs(1,180000),obs(5,240000)]}).proposedBid,200);
 assert.equal(calculateObservedRankBid({...rankInput,lastChangedAtMs:210000}).reason,'cooldown');
 assert.equal(calculateObservedRankBid({...rankInput,observations:[obs(6,240000),obs(5,240000)]}).reason,'unsettled_observations');
 assert.equal(calculateObservedRankBid({...rankInput,observations:[obs(6,180000),{...obs(5,240000),status:'not_found'}]}).proposedBid,200);
 assert.equal(calculateObservedRankBid({...rankInput,eligible:false}).reason,'not_eligible');
 assert.equal(calculateObservedRankBid(rankInput).execution,'disabled');
});

test('two fresh contiguous-prefix absences permit bounded increase without inventing a rank',()=>{
 const absence=(at,prefix=3)=>{const {rank,...o}=obs(6,at);return {...o,status:'not_found',coverage:'rendered_dom_only',complete:false,searchedThroughRank:prefix};};
 const observations=[absence(180000),absence(240000)];
 const result=calculateObservedRankBid({...rankInput,observations});
 assert.equal(result.reason,'consistent_bounded_absence');assert.equal(result.proposedBid,250);assert.equal(result.rankGuaranteed,false);
 assert.equal(Object.hasOwn(validateRankObservation({observation:observations[0],expected,nowMs:240000,allowBoundedAbsence:true}),'rank'),false);
 for(const changed of [o=>({...o,searchedThroughRank:0}),o=>({...o,searchedThroughRank:1.5}),o=>({...o,rank:4}),o=>({...o,complete:true}),o=>({...o,coverage:'unknown'}),o=>({...o,groupId:'grp-other'}),o=>({...o,observedAtMs:1}),o=>({...o,status:'unavailable'})]){
  assert.equal(calculateObservedRankBid({...rankInput,observations:observations.map(changed)}).proposedBid,200);
 }
 assert.equal(calculateObservedRankBid({...rankInput,targetRank:4,observations}).proposedBid,200);
 assert.equal(calculateObservedRankBid({...rankInput,observations:[observations[1],observations[1]]}).proposedBid,200);
 assert.equal(calculateObservedRankBid({...rankInput,currentBid:500,observations}).proposedBid,500);
 assert.equal(calculateObservedRankBid({...rankInput,observations:[observations[0],obs(6,240000)]}).proposedBid,200);
});
const advertising={campaign:{enabled:true,withinPeriod:true,budgetState:'available'},group:{enabled:true,budgetState:'not_used'},ad:{enabled:true,eligible:true},observedAtMs:240000,nowMs:240000};
test('ON AIR composes campaign period and budget rather than group switch alone',()=>{
 assert.equal(deriveAdvertisingStatus(advertising).status,'ON_AIR');
 assert.equal(deriveAdvertisingStatus(advertising).impressionConfirmed,false);
 assert.equal(deriveAdvertisingStatus({...advertising,campaign:{...advertising.campaign,withinPeriod:false}}).reason,'outside_campaign_period');
 assert.equal(deriveAdvertisingStatus({...advertising,campaign:{...advertising.campaign,budgetState:'exhausted'}}).reason,'budget_exhausted');
 assert.equal(deriveAdvertisingStatus({...advertising,ad:{enabled:true}}).status,'CHECK_REQUIRED');
 assert.equal(deriveAdvertisingStatus({...advertising,nowMs:1000000}).status,'CHECK_REQUIRED');
});
test('supervisor export is tenant bounded, folder safe, whitelisted and uses KST day',()=>{
 const nowMs=Date.parse('2026-12-03T16:00:00Z');
 const group={...scope,name:'그룹1',automationStatus:'running',keyword:'리큐엠',profileId:'profile-1',profileRevision:2,secretKey:'must-not-export',advertising:{...advertising,campaign:{...advertising.campaign,budgetState:'exhausted'},observedAtMs:nowMs}};
 const result=buildSupervisorReport({connectionId,companyName:'../A\\B',nowMs,groups:[group]});
 assert.equal(result.ok,true);assert.equal(result.report.day,'2026-12-04');assert.equal(result.relativePath.includes('..'),false);assert.equal(result.report.alerts.length,1);assert.equal(JSON.stringify(result).includes('must-not-export'),false);
 assert.equal(buildSupervisorReport({connectionId,companyName:'A',nowMs,groups:[{...group,connectionId:'00000000-0000-4000-8000-000000000002'}]}).reason,'invalid_group');
});
