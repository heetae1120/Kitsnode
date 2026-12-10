import test from 'node:test';
import assert from 'node:assert/strict';
import {createNaverAgreementHandler} from '../supabase/functions/_shared/naver-agreement-handler.mjs';

const config={origin:'https://example.test',clientId:'app',requiredTermCodes:['terms','privacy'],termsVersion:'v1',privacyVersion:'v1'};
const agreement={result:'success',agreementInfos:['terms','privacy'].map(termCode=>({termCode,clientId:'app',agreeDate:'10:30:00.000 AM 11/23/2026'}))};
const request=(body,options={})=>new Request('https://edge.test/agreement',{method:'POST',headers:{origin:'https://example.test',authorization:'Bearer session-token','content-type':'application/json',...options},body:JSON.stringify(body)});
function setup({subject='naver-id',id='naver-id',store=true}={}){
  const writes=[];const calls=[];
  const handler=createNaverAgreementHandler({...config,authenticate:async token=>token==='session-token'?{userId:'user',sessionId:'session',naverSubject:subject}:null,recordEvidence:async evidence=>{writes.push(evidence);return store},fetchImpl:async (url,options)=>{calls.push(url);assert.equal(options.redirect,'error');return Response.json(url.endsWith('/me')?{resultcode:'00',response:{id}}:agreement)}});
  return {handler,writes,calls};
}
test('verified identity and required terms record evidence scoped to authenticated user and session',async()=>{
  const {handler,writes}=setup();const result=await handler(request({providerToken:'naver-token'}));assert.equal(result.status,200);assert.deepEqual(await result.json(),{ok:true});assert.equal(writes.length,1);assert.equal(writes[0].userId,'user');assert.equal(writes[0].sessionId,'session');assert.equal(writes[0].termsVersion,'v1');assert.ok(!JSON.stringify(writes).includes('naver-token'));
});
test('untrusted identity fields and mismatched accounts never record consent',async()=>{
  let x=setup();assert.equal((await x.handler(request({providerToken:'naver-token',subject:'other'}))).status,400);assert.equal(x.writes.length,0);
  x=setup({id:'different'});assert.equal((await x.handler(request({providerToken:'naver-token'}))).status,403);assert.equal(x.writes.length,0);assert.equal(x.calls.length,1);
});
test('session, origin, bounds, and persistence failure are fail-closed',async()=>{
  let x=setup();assert.equal((await x.handler(request({providerToken:'n'},{authorization:'Bearer bad'}))).status,401);assert.equal((await x.handler(request({providerToken:'n'},{origin:'https://other.test'}))).status,403);assert.equal((await x.handler(request({providerToken:'n'.repeat(12000)}))).status,400);assert.equal(x.writes.length,0);
  x=setup({store:false});assert.equal((await x.handler(request({providerToken:'naver-token'}))).status,503);
});
test('one-screen consent accepts absent optional contact without saving supplied profile',async()=>{
  for(const selected of [false,true]){
    const date='10:30:00.000 AM 12/10/2026',writes=[],calls=[];
    const terms=[...agreement.agreementInfos,{termCode:'age',clientId:'app',agreeDate:date},...(selected?[{termCode:'contact',clientId:'app',agreeDate:date}]:[])];
    const handler=createNaverAgreementHandler({...config,signupTerms:{age:'age',contact:'contact'},authenticate:async()=>({userId:'user',sessionId:'session',naverSubject:'naver-id'}),recordEvidence:async x=>(writes.push(x),true),fetchImpl:async(url)=>{calls.push(url);return Response.json(url.endsWith('/me')?{resultcode:'00',response:{id:'naver-id',name:'Name',mobile:'010-1234-5678',email:'test@example.test'}}:{result:'success',agreementInfos:terms})}});
    assert.equal((await handler(request({providerToken:'token'}))).status,200);
    assert.equal(writes.length,1);assert.equal(writes[0].ageDate,date);assert.equal(writes[0].contactDate,selected?date:null);
    assert.deepEqual(writes[0].profile,selected?{name:'Name',phone:'01012345678',email:'test@example.test'}:{name:'',phone:'',email:''});
    assert.equal(calls.filter(x=>x.endsWith('/me')).length,selected?2:1);
  }
});
test('one-screen missing age evidence and failed persistence never complete signup',async()=>{
  let writes=0;
  const handler=createNaverAgreementHandler({...config,signupTerms:{age:'age',contact:'contact'},authenticate:async()=>({userId:'user',sessionId:'session',naverSubject:'naver-id'}),recordEvidence:async()=>{writes++;return true},fetchImpl:async url=>Response.json(url.endsWith('/me')?{resultcode:'00',response:{id:'naver-id'}}:agreement)});
  assert.equal((await handler(request({providerToken:'token'}))).status,409);assert.equal(writes,0);
});

test('verification diagnostics contain only safe fixed categories and never affect auth',async()=>{
 for(const scenario of ['identity_mismatch','missing_agreement','unavailable']){
  const reports=[];
  const handler=createNaverAgreementHandler({...config,authenticate:async()=>({userId:'private-user',sessionId:'private-session',naverSubject:'private-subject'}),recordEvidence:async()=>{throw Error('must not record')},reportVerificationFailure:code=>{reports.push(code);throw Error('logger unavailable')},fetchImpl:async url=>{
    if(scenario==='unavailable')throw Error('private-provider-token');
    if(url.endsWith('/me'))return Response.json({resultcode:'00',response:{id:scenario==='identity_mismatch'?'other-subject':'private-subject'}});
    return Response.json({result:'success',agreementInfos:[]});
  }});
  assert.equal((await handler(request({providerToken:'private-provider-token'}))).status,scenario==='missing_agreement'?409:403);
  assert.deepEqual(reports,scenario==='missing_agreement'?['first_absent',scenario]:[scenario]);
  assert.doesNotMatch(JSON.stringify(reports),/private|token|subject|user|session/);
 }
});
test('malformed or other-client agreement does not ask the browser to reprompt',async()=>{
 for(const bad of [
  {...agreement.agreementInfos[0],clientId:'other'},
  {...agreement.agreementInfos[0],agreeDate:'bad-date'},
 ]){
  const handler=createNaverAgreementHandler({...config,authenticate:async()=>({userId:'user',sessionId:'session',naverSubject:'naver-id'}),recordEvidence:async()=>{throw Error('not allowed')},fetchImpl:async url=>Response.json(url.endsWith('/me')?{resultcode:'00',response:{id:'naver-id'}}:{result:'success',agreementInfos:[bad,agreement.agreementInfos[1]]})});
  assert.equal((await handler(request({providerToken:'synthetic'}))).status,403);
 }
});
