import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {AutobidMemberConsent,parseConsentScopes,requestConsentEndpoint} from '../src/components/store/autobid-member-consent';
const id='11111111-1111-4111-8111-111111111111';
const row={scopeId:id,account:'계정',campaign:'캠페인',group:'그룹',product:'상품'};
const data={ok:true,mode:'draft_only',execution:'disabled',scopes:[row]};
test('member page is hidden by default and login is checked before showing targets',()=>{
 assert.equal(renderToStaticMarkup(<AutobidMemberConsent enabled={false}/>),'');
 const html=renderToStaticMarkup(<AutobidMemberConsent enabled/>);assert.match(html,/로그인 상태를 확인/);assert.doesNotMatch(html,/동의 대상 확인/);
});
test('scope list accepts only bounded unique server responses for disabled draft',()=>{
 assert.deepEqual(parseConsentScopes(data),[row]);assert.deepEqual(parseConsentScopes({...data,scopes:[]}),[]);
 for(const value of [{...data,execution:'enabled'},{...data,mode:'live'},{...data,scopes:[row,row]},{...data,scopes:[{...row,scopeId:'bad'}]},{...data,scopes:[{...row,product:'\n'}]},{...data,scopes:Array.from({length:101},()=>row)}])assert.equal(parseConsentScopes(value),null);
});
test('requests use a fixed endpoint and do not send cookies or follow redirects',async()=>{
 let seen:RequestInit|undefined;let target='';
 const fake:typeof fetch=async(input,init)=>{target=String(input);seen=init;return new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}})};
 assert.deepEqual(await requestConsentEndpoint('member-token',{action:'list'},fake),data);
 assert.equal(new URL(target).hostname,'bjpguxwqxlsteektkhwf.supabase.co');assert.equal(new URL(target).pathname,'/functions/v1/kitsnode-autobid-live-consent');
 assert.equal(seen?.credentials,'omit');assert.equal(seen?.redirect,'error');assert.equal(seen?.cache,'no-store');
 assert.equal((seen?.headers as Record<string,string>).authorization,'Bearer member-token');
 await assert.rejects(requestConsentEndpoint('x',{},async()=>new Response(null,{status:403})),/unavailable/);
});
