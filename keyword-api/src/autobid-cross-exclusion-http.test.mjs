import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidCrossExclusionHttp} from './autobid-cross-exclusion-http.mjs';
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const origin='https://admin.example',actor={id:uuid(1),sessionId:uuid(2),expiresAtMs:1000000},scope={connectionId:uuid(3),campaignId:'cmp-one'};
const prepare={action:'prepare',...scope,operationId:uuid(4),groups:[{groupId:'grp-one',productId:'nad-one'}]};
const review={ok:true,status:'review_required',planId:uuid(5),planVersion:1,planHash:'a'.repeat(64),expiresAtMs:300000,groups:[{groupId:'grp-one',profileId:uuid(6),profileRevision:2,profileName:'평일',representativeKeyword:'리큐엠',add:[],remove:[],preserve:[{keyword:'기존수동',matchType:'PHRASE'}]}]};
const request=(body=prepare,headers={})=>new Request(origin+'/api/autobid-cross-exclusions',{method:'POST',headers:{origin,authorization:'Bearer test-token','content-type':'application/json',...headers},body:JSON.stringify(body)});
function fixture(overrides={}){const calls=[];const store={prepare:async x=>{calls.push(x);return {...review,secretKey:'not-returned'};},confirm:async x=>{calls.push(x);return {...review,status:'confirmed'};},read:async x=>{calls.push(x);return review;},...overrides.store};return {calls,handle:createAutobidCrossExclusionHttp({enabled:true,origin,verifySession:async()=>actor,verifyOperator:async()=>true,allowRequest:async()=>true,now:()=>100000,...overrides,store,provider:{apply:async()=>({ok:false,status:'blocked',reason:'writes_disabled'}),...overrides.provider}})};}
test('cross boundary defaults OFF and rejects foreign origins and client-supplied exclusion rows',async()=>{
 assert.equal((await createAutobidCrossExclusionHttp()(request())).status,404);
 const f=fixture();assert.equal((await f.handle(request(prepare,{origin:'https://foreign.example'}))).status,403);
 assert.equal((await f.handle(request({...prepare,rows:[{keyword:'injected'}]}))).status,400);
 assert.equal((await f.handle(request({...prepare,groups:[{...prepare.groups[0],representativeKeyword:'injected'}]}))).status,400);assert.equal(f.calls.length,0);
});
test('prepared review has only allowed fields and authenticated server actor',async()=>{
 const f=fixture(),response=await f.handle(request());assert.equal(response.status,200);assert.deepEqual(await response.json(),review);assert.deepEqual(f.calls[0].actor,actor);assert.equal(f.calls[0].groups[0].productId,'nad-one');
});
test('direct review accepts one exact group and a normalized keyword without allowing caller-supplied rows',async()=>{
 const received=[],f=fixture({store:{prepare_direct:async input=>{received.push(input);return review;}}});
 const direct={...prepare,action:'prepare_direct',anchorGroupId:'grp-one',keyword:'직접제외'};
 for(const requestBody of [{...direct,anchorGroupId:'grp-two'},{...direct,keyword:' 직접제외'},{...direct,remove:[]},{...direct,groups:[...direct.groups,{groupId:'grp-two',productId:'nad-two'}]}]){
  assert.equal((await f.handle(request(requestBody))).status,400);
 }
 assert.equal(received.length,0);
 assert.equal((await f.handle(request(direct))).status,200);
 assert.deepEqual(received[0].actor,actor);
 assert.equal(received[0].keyword,'직접제외');
});
test('confirm requires exact plan hash/version and apply remains independently disabled',async()=>{
 const f=fixture(),base={...scope,planId:review.planId,planVersion:review.planVersion,planHash:review.planHash,operationId:uuid(7)};
 assert.equal((await f.handle(request({action:'confirm',...base,planHash:'x'}))).status,400);
 assert.equal((await f.handle(request({action:'confirm',...base}))).status,200);
 const result=await f.handle(request({action:'apply',...base}));assert.equal(result.status,409);assert.equal((await result.json()).reason,'writes_disabled');
});
test('operator/session/rate changes do not disclose review or invoke unauthenticated store',async()=>{
 const f=fixture({verifyOperator:async()=>false});assert.equal((await f.handle(request())).status,403);assert.equal(f.calls.length,0);
 const g=fixture({allowRequest:async()=>false});assert.equal((await g.handle(request())).status,429);assert.equal(g.calls.length,0);
 let n=0;const h=fixture({verifySession:async()=>++n===1?actor:{...actor,sessionId:uuid(9)}});assert.equal((await h.handle(request())).status,401);
});
test('provider results are validated and no arbitrary raw error is returned',async()=>{
 const base={action:'apply',...scope,planId:review.planId,planVersion:1,planHash:review.planHash,operationId:uuid(7)};
 const f=fixture({provider:{apply:async()=>({ok:true,status:'observed_applied',planId:review.planId,planVersion:1,writeCount:1,secretKey:'not-returned',groups:[{groupId:'grp-one',targetId:'tgt-one',fingerprint:'b'.repeat(64),rawError:'not-returned'}]})}});
 const response=await f.handle(request(base));assert.equal(response.status,200);assert.equal(JSON.stringify(await response.json()).includes('not-returned'),false);
 const g=fixture({provider:{apply:async()=>({ok:false,reason:'raw provider secret'})}});assert.deepEqual(await (await g.handle(request(base))).json(),{ok:false});
});

test('preview accepts enabled groups but returns no executable proof or arbitrary data',async()=>{
 const groups=review.groups.map(g=>({...g,productId:'nad-one',groupEnabled:true,credential:'must-not-return'}));
 const f=fixture({store:{preview:async x=>({ok:true,status:'preview',expiresAtMs:300000,groups})}});
 const response=await f.handle(request({...prepare,action:'preview',anchorGroupId:'grp-one'}));assert.equal(response.status,200);
 const result=await response.json();assert.equal(result.status,'preview');assert.equal(result.groups[0].groupEnabled,true);assert.equal(result.groups[0].productId,'nad-one');assert.equal(result.planHash,undefined);assert.equal(result.planId,undefined);assert.equal(result.groups[0].credential,undefined);
 assert.equal((await f.handle(request({...prepare,action:'preview',rows:[]}))).status,400);
});

test('inspection exposes only current keyword rows and cannot accept an internal read-only bypass flag',async()=>{
 const g={groupId:'grp-one',productId:'nad-one',profileId:review.groups[0].profileId,profileRevision:2,profileName:'평일',representativeKeyword:'메인',rows:[{keyword:'제외',matchType:'PHRASE'}],secret:'hidden'};
 const f=fixture({store:{inspect:async()=>({ok:true,status:'inspection',observedAtMs:100000,groups:[g]})}});
 const response=await f.handle(request({...prepare,action:'inspect'}));assert.equal(response.status,200);const result=await response.json();assert.equal(result.groups[0].rows[0].keyword,'제외');assert.equal(result.groups[0].secret,undefined);assert.equal(result.planId,undefined);
 assert.equal((await f.handle(request({...prepare,action:'inspect',readOnlySnapshot:true}))).status,400);
});
