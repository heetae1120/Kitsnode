import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {AutobidLiveConsentCandidate,ConsentTerms,consentRequest,parseConsentView,sendBoundConsent} from '../src/components/store/autobid-live-consent-candidate';
const scope='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const data={ok:true,mode:'draft_only',execution:'disabled',terms:{scopeId:scope,revision:3,account:'계정 A',campaign:'캠페인',group:'광고그룹',product:'상품 A',minBid:50,maxBid:1000,maxChange:10,windows:[{day:0,startMinute:540,endMinute:1080,pcRank:2,mobileRank:3,maxBid:900}]},policy:{version:'draft-v1',hash:'a'.repeat(64),text:'실제 자동입찰 동의 문안 초안'}};
const session=(userId:string,accessToken='token')=>({userId,accessToken});
test('unmounted review UI is default OFF and enabled screen is labelled draft',()=>{
 const client={getSession:async()=>session('a'),send:async()=>data};
 assert.equal(renderToStaticMarkup(<AutobidLiveConsentCandidate userId="a" scopeId={scope} client={client}/>),'');
 const html=renderToStaticMarkup(<AutobidLiveConsentCandidate enabled userId="a" scopeId={scope} client={client}/>);
 assert.match(html,/검토용 초안/);assert.match(html,/조건 불러오기/);assert.doesNotMatch(html,/동의하기/);assert.match(html,/동의 철회 요청/);
});
test('accept sends exactly the displayed terms; revoke remains possible without a view',()=>{
 const view=parseConsentView(data,scope);assert.ok(view);
 assert.deepEqual(consentRequest('accept',scope,'operation',view),{action:'accept',scopeId:scope,operationId:'operation',accepted:true,terms:data.terms,version:data.policy.version,hash:data.policy.hash});
 assert.throws(()=>consentRequest('accept',other,'operation',view),/stale_terms/);
 assert.deepEqual(consentRequest('revoke',scope,'operation',null),{action:'revoke',scopeId:scope,operationId:'operation',accepted:false});
});
test('only disabled draft and matching valid terms are shown with every bound condition',()=>{
 const view=parseConsentView(data,scope);assert.ok(view);
 const html=renderToStaticMarkup(<ConsentTerms view={view}/>);
 for(const label of ['계정 A','캠페인','광고그룹','상품 A','50원','1,000원','10원','09:00','18:00','PC 2위','모바일 3위','900원','실제 자동입찰 동의 문안 초안'])assert.ok(html.includes(label),label);
 assert.equal(parseConsentView(data,other),null);
 assert.equal(parseConsentView({...data,execution:'enabled'},scope),null);
 assert.equal(parseConsentView({...data,terms:{...data.terms,windows:[{...data.terms.windows[0],maxBid:1010}]}},scope),null);
 assert.equal(parseConsentView({...data,terms:{...data.terms,revision:-1}},scope),null);
});
test('request rejects changed member or token after response and avoids sending for stale user',async()=>{
 let calls=0;const switched={getSession:async()=>session('b'),send:async()=>{calls++;return data}};
 await assert.rejects(sendBoundConsent(switched,'a',{}),/session_changed/);assert.equal(calls,0);
 let reads=0;const changed={getSession:async()=>session(++reads===1?'a':'b'),send:async()=>data};
 await assert.rejects(sendBoundConsent(changed,'a',{}),/session_changed/);
 reads=0;const refreshed={getSession:async()=>session('a',++reads===1?'old':'new'),send:async()=>data};
 await assert.rejects(sendBoundConsent(refreshed,'a',{}),/session_changed/);
 calls=0;const reauthenticated={getSession:async()=>session('a','new'),send:async()=>{calls++;return data}};
 await assert.rejects(sendBoundConsent(reauthenticated,'a',{},'old'),/session_changed/);assert.equal(calls,0);
});
