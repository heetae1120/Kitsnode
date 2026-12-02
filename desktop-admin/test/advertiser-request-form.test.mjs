import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseRequestForm,requestFormPreferences,storedRequestForm,requestFormMatchesTarget,requestFormText} from '../../src/lib/advertiser-request-form.mjs';
import {validAdvertiserPreferences} from '../../keyword-api/src/advertiser-request-http.mjs';
const doc=()=>({kind:'kitsnode-advertiser-request',version:1,advertiser:{name:'합성 광고주',scopeId:null},target:{campaign:{name:'캠페인',id:'cmp-one'},group:{name:'그룹',id:'grp-one'},product:{name:'상품',id:'nad-one'}},goal:{objective:'roas',targetRoas:400,targetCpa:5000,pcRank:2,mobileRank:3},preferences:{days:[2,0],startMinute:540,endMinute:1080,minBid:100,maxBid:700,dailyBudget:30000,notes:'원가를 고려해 주세요.'}});
test('portable form retains target and goals in the existing validated preference contract',()=>{
 const parsed=parseRequestForm(JSON.stringify(doc()));assert.ok(parsed);assert.deepEqual(parsed.preferences.days,[0,2]);
 const preferences=requestFormPreferences(parsed);assert.equal(validAdvertiserPreferences(preferences),true);assert.deepEqual(storedRequestForm(preferences),parsed);
 assert.match(requestFormText(parsed),/목표 ROAS: 400/);assert.match(requestFormText(parsed),/쇼핑 상품: 상품 \(nad-one\)/);
 assert.equal(requestFormMatchesTarget(parsed,{campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',productName:'상품'}),true);
 assert.equal(requestFormMatchesTarget(parsed,{campaignId:'cmp-other',groupId:'grp-one',productId:'nad-one',productName:'상품'}),false);
});
test('names only must match all three current hierarchy names and never become execution fields',()=>{
 const input=doc();for(const item of Object.values(input.target))item.id=null;const parsed=parseRequestForm(input);
 assert.equal(requestFormMatchesTarget(parsed,{campaignName:'캠페인',groupName:'그룹',productId:'nad-one',productName:'상품'}),true);
 assert.equal(requestFormMatchesTarget(parsed,{campaignName:'캠페인',groupName:'다른 그룹',productId:'nad-one',productName:'상품'}),false);
 assert.equal(requestFormMatchesTarget(parsed,{productId:'nad-one',productName:'상품'}),false);
 const malicious=doc();malicious.executionEnabled=true;assert.equal(parseRequestForm(malicious),null);
});
test('invalid payloads, mixed identities, unsafe numbers and oversized notes are rejected',()=>{
 for(const change of [x=>x.advertiser.scopeId='not-a-uuid',x=>x.target.product.id='grp-other',x=>x.goal.pcRank=4,x=>x.preferences.days=[0,0],x=>x.preferences.endMinute=100,x=>x.preferences.dailyBudget=Infinity,x=>x.preferences.minBid=900,x=>x.preferences.notes='a'.repeat(201),x=>x.target.campaign.extra='ignore',x=>x.preferences.notes='\u0000']){const x=doc();change(x);assert.equal(parseRequestForm(x),null);}
 assert.equal(parseRequestForm('x'.repeat(16385)),null);assert.equal(parseRequestForm('{'),null);assert.equal(storedRequestForm({...doc().preferences,notes:'이전 일반 메모'}),null);
 const stored=requestFormPreferences(parseRequestForm(doc()));assert.equal(storedRequestForm({...stored,notes:stored.notes.replace('"pcRank":2','"pcRank":99')}),null);
});
