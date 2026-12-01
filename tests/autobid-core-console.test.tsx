import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {AutobidCoreConsole,coreBoundRequest,coreMutationRequest,parseCoreDashboard,validCoreRule} from '../src/components/store/autobid-core-console';
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const product={id,account:'계정 A',campaign:'캠페인',group:'광고그룹',product:'상품 A'};
const rule={revision:1,minBid:50,maxBid:1000,maxChange:100,windows:[{day:0,startMinute:0,endMinute:1440,pcRank:2,mobileRank:3,maxBid:800}]};
const value={ok:true,mode:'review',execution:'disabled',product,rule,controlVersion:8,status:'stopped',running:false,inFlight:false,testControls:false,canStart:false,result:{at:1800000000000,currentBid:600,proposedBid:700,outcome:'calculated',reason:'',afterStop:false,attemptRuleRevision:1,attemptControlVersion:8,attemptProduct:'상품 A',matchesCurrentRule:true}};
test('review console is hidden unless explicitly enabled',()=>{
 const client={getSession:async()=>null,request:async()=>null};
 assert.equal(renderToStaticMarkup(<AutobidCoreConsole userId="member" products={[product]} client={client}/>),'');
 const html=renderToStaticMarkup(<AutobidCoreConsole enabled userId="member" products={[product]} client={client}/>);
 assert.match(html,/검토용 화면/);assert.match(html,/상품 A/);assert.doesNotMatch(html,/시작<\/button>/);
});
test('dashboard is bound to selected product and accepts only explicitly disabled review results',()=>{
 assert.deepEqual(parseCoreDashboard(value,id)?.rule,rule);
 for(const v of [{...value,canStart:true},{...value,testControls:undefined},{...value,execution:'enabled'},{...value,mode:'live'},{...value,controlVersion:undefined},{...value,controlVersion:-1},{...value,product:{...product,id:other}},{...value,rule:{...rule,maxBid:805}},{...value,result:{...value.result,at:Infinity}},{...value,result:{...value.result,outcome:'unknown'}}])assert.equal(parseCoreDashboard(v,id),null);
});
test('start binds both revisions while stop does not depend on control version',()=>{
 const dashboard=parseCoreDashboard(value,id);assert.ok(dashboard);
 assert.deepEqual(coreMutationRequest('start',id,other,dashboard),{action:'start',productId:id,operationId:other,expectedRevision:1,expectedControlVersion:8});
 assert.deepEqual(coreMutationRequest('stop',id,other,dashboard),{action:'stop',productId:id,operationId:other});
});
test('time windows and amount limits reject overlap, invalid steps and bounds',()=>{
 assert.equal(validCoreRule(rule),true);
 assert.equal(validCoreRule({...rule,maxChange:5}),false);
 assert.equal(validCoreRule({...rule,windows:[rule.windows[0],{...rule.windows[0],startMinute:100}]}),false);
 assert.equal(validCoreRule({...rule,windows:[{...rule.windows[0],maxBid:1010}]}),false);
});
test('requests discard changed user or token and refuse stale loaded sessions',async()=>{
 let calls=0;const old={userId:'member',accessToken:'old'};
 const stale={getSession:async()=>({...old,accessToken:'new'}),request:async()=>{calls++;return {}}};
 await assert.rejects(coreBoundRequest(stale,'member',{},'old'),/session_changed/);assert.equal(calls,0);
 let reads=0;const changed={getSession:async()=>++reads===1?old:{...old,userId:'another'},request:async()=>({})};
 await assert.rejects(coreBoundRequest(changed,'member',{}),/session_changed/);
 reads=0;const changedToken={getSession:async()=>++reads===1?old:{...old,accessToken:'new'},request:async()=>({})};
 await assert.rejects(coreBoundRequest(changedToken,'member',{}),/session_changed/);
});

test('only explicit isolated control enables the review start button contract',()=>{assert.equal(parseCoreDashboard({...value,testControls:true,canStart:true},id)?.canStart,true);assert.equal(parseCoreDashboard({...value,testControls:true,canStart:true,inFlight:true},id),null)});
