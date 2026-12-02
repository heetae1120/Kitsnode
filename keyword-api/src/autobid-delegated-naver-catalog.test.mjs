import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createDelegatedNaverReaderFactory, createAutobidDelegatedNaverCatalog} from './autobid-delegated-naver-catalog.mjs';

const ownerId='11111111-1111-4111-8111-111111111111', connectionId='22222222-2222-4222-8222-222222222222';
const actorId='33333333-3333-4333-8333-333333333333', sessionId='44444444-4444-4444-8444-444444444444';
const binding={ownerId, connectionId, customerId:'202', connectionRevision:1, delegationGeneration:'55555555-5555-4555-8555-555555555555', authorityGeneration:'66666666-6666-4666-8666-666666666666', readAllowed:true};
const credentials={apiKey:'operator-key', secretKey:'operator-secret', principalCustomerId:'101'};
const campaign={customerId:202,nccCampaignId:'cmp-one',name:'광고',status:'ELIGIBLE',campaignTp:'SHOPPING'};
function fixture() {
  const state={row:{...binding,adAccountId:'303'},credentials:{...credentials},requests:[],credentialLoads:0};
  const dependencies={enabled:true, now:()=>1000,
    verifySession:async()=>({id:actorId,sessionId}), authorize:async()=>binding,
    resolveConnection:async()=>state.row,
    getOperatorCredentials:async()=>{state.credentialLoads++;return state.credentials;},
    fetcher:async(url,options)=>{
      state.requests.push({url,options});
      if (url.pathname==='/ad-accounts') return Response.json({content:[{adAccountNo:303,roleName:'READ_ONLY',adAccount:{masterCustomerId:202}}],last:true});
      if (url.pathname==='/ncc/campaigns') return Response.json([campaign]);
      throw Error('Unexpected request');
    },
  };
  return {state,dependencies};
}

test('default disabled and explicit transport prevent accidental live calls',async()=>{
  assert.equal(await createDelegatedNaverReaderFactory()({}),null);
  assert.deepEqual(await createAutobidDelegatedNaverCatalog()('token',{}),{ok:false,reason:'disabled'});
  const {dependencies}=fixture(); delete dependencies.fetcher;
  assert.throws(()=>createAutobidDelegatedNaverCatalog(dependencies),/invalid_dependencies/);
});

test('catalog uses one operator key, principal account resolution and target customer headers',async()=>{
  const {state,dependencies}=fixture();
  const service=createAutobidDelegatedNaverCatalog(dependencies);
  const result=await service('token',{action:'campaigns',connectionId});
  assert.deepEqual(result,{ok:true,items:[{id:'cmp-one',name:'광고',status:'ELIGIBLE',type:'SHOPPING'}],complete:'unknown'});
  assert.deepEqual(state.requests.map(({url,options})=>[url.pathname,options.headers['X-Customer']]),[['/ad-accounts','101'],['/ncc/campaigns','202']]);
  for (const {url,options} of state.requests) {
    assert.equal(options.method,'GET'); assert.equal(options.headers['X-API-KEY'],'operator-key');
    assert.equal(options.headers['X-Signature'],createHmac('sha256','operator-secret').update(`1000.GET.${url.pathname}`).digest('base64'));
  }
  assert.equal(JSON.stringify(result).includes('operator-'),false);
  assert.equal('start' in (await createDelegatedNaverReaderFactory(dependencies)(binding)),false);
});

test('caller cannot inject credentials, customer ID or a different ad account',async()=>{
  const {state,dependencies}=fixture(),service=createAutobidDelegatedNaverCatalog(dependencies);
  for (const extra of [{customerId:'999'},{apiKey:'evil'},{adAccountId:'999'},{secretKey:'evil'}]) {
    assert.equal((await service('token',{action:'campaigns',connectionId,...extra})).reason,'invalid_input');
  }
  assert.equal(state.requests.length,0); assert.equal(state.credentialLoads,0);
});

test('missing local delegation, invalid IDs and changed generations cannot load credentials',async()=>{
  for (const row of [null,{...binding,adAccountId:'303',readAllowed:false},{...binding,adAccountId:'303',connectionRevision:2},{...binding,adAccountId:'303',authorityGeneration:'77777777-7777-4777-8777-777777777777'},{...binding,adAccountId:'303/evil'}]) {
    const {state,dependencies}=fixture();state.row=row;
    const reader=await createDelegatedNaverReaderFactory(dependencies)(binding);
    assert.deepEqual(await reader.campaigns(),{ok:false,code:'access_denied'});
    assert.equal(state.credentialLoads,0); assert.equal(state.requests.length,0);
  }
});

test('Naver access missing, rejected or mapped to another customer blocks target reads',async()=>{
  for (const scenario of ['absent','rejected','foreign_customer']) {
    const {dependencies}=fixture();const paths=[];dependencies.fetcher=async url=>{
      paths.push(url.pathname);assert.ok(['/ad-accounts','/manager-accounts'].includes(url.pathname));
      if(scenario==='rejected')return new Response('secret',{status:403});
      return Response.json({content:scenario==='foreign_customer'?[{adAccountNo:303,roleName:'MASTER',adAccount:{masterCustomerId:999}}]:[],last:true});
    };
    const reader=await createDelegatedNaverReaderFactory(dependencies)(binding);
    assert.equal((await reader.campaigns()).ok,false);
    assert.deepEqual(paths,scenario==='absent'?['/ad-accounts','/ad-accounts','/manager-accounts']:['/ad-accounts']);
  }
});

test('revocation during provider account resolution prevents the dependent target read',async()=>{
  const {state,dependencies}=fixture();const fetcher=dependencies.fetcher;
  dependencies.fetcher=async(...args)=>{const response=await fetcher(...args);state.row=null;return response;};
  const reader=await createDelegatedNaverReaderFactory(dependencies)(binding);
  assert.deepEqual(await reader.campaigns(),{ok:false,code:'access_denied'});
  assert.equal(state.requests.length,1);
});

test('revocation while reading discards results and stale readers are revalidated on every call',async()=>{
  const {state,dependencies}=fixture();const reader=await createDelegatedNaverReaderFactory(dependencies)(binding);
  assert.equal((await reader.campaigns()).ok,true);
  state.row=null;
  assert.deepEqual(await reader.campaigns(),{ok:false,code:'access_denied'});
  assert.equal(state.requests.length,2);
  state.row={...binding,adAccountId:'303'};
  const fetcher=dependencies.fetcher;
  // The factory captures transport; create a new one with the test race.
  dependencies.fetcher=async(url,options)=>{const result=await fetcher(url,options);if(url.pathname==='/ncc/campaigns')state.row=null;return result;};
  const racing=await createDelegatedNaverReaderFactory(dependencies)(binding);
  assert.deepEqual(await racing.campaigns(),{ok:false,code:'access_denied'});
});

test('credential rotation reloads the central key without advertiser secrets',async()=>{
  const {state,dependencies}=fixture();const reader=await createDelegatedNaverReaderFactory(dependencies)(binding);
  await reader.campaigns();state.credentials={...credentials,apiKey:'rotated-key',secretKey:'rotated-secret'};await reader.campaigns();
  assert.deepEqual(state.requests.map(x=>x.options.headers['X-API-KEY']),['operator-key','operator-key','rotated-key','rotated-key']);
  assert.equal(state.credentialLoads,2);
});

test('mutable connection rows cannot switch the account during credential loading',async()=>{
  const {state,dependencies}=fixture();
  dependencies.getOperatorCredentials=async()=>{state.row.adAccountId='999';return credentials;};
  const reader=await createDelegatedNaverReaderFactory(dependencies)(binding);
  assert.deepEqual(await reader.campaigns(),{ok:false,code:'access_denied'});
  assert.equal(state.requests.length,1);
});

test('dependency exceptions and upstream failures never leak key or raw response details',async()=>{
  const {dependencies}=fixture();dependencies.getOperatorCredentials=async()=>{throw Error('operator-secret');};
  const reader=await createDelegatedNaverReaderFactory(dependencies)(binding);
  assert.deepEqual(await reader.campaigns(),{ok:false,code:'unavailable'});
});

test('cancellation during account resolution aborts transport and prevents dependent reads',async()=>{
  const {dependencies}=fixture(),controller=new AbortController();let calls=0;
  dependencies.fetcher=async(url,options)=>{
    calls++; assert.notEqual(options.signal,controller.signal);
    controller.abort(); assert.equal(options.signal.aborted,true);
    return Response.json({content:[{adAccountNo:303,roleName:'MASTER',adAccount:{masterCustomerId:202}}],last:true});
  };
  const reader=await createDelegatedNaverReaderFactory(dependencies)(binding,{signal:controller.signal});
  assert.deepEqual(await reader.campaigns(),{ok:false,code:'cancelled'});assert.equal(calls,1);
});

test('catalog provider reads outlast the former deadline and retain the caller signal',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 t.mock.method(AbortSignal,'timeout',()=>{throw Error('catalog must not create a deadline')});
 const {dependencies}=fixture(),c=new AbortController(),fetcher=dependencies.fetcher;
 dependencies.fetcher=async(url,options)=>{
  assert.ok(options.signal instanceof AbortSignal);
  t.mock.timers.tick(9000);
  assert.equal(options.signal.aborted,false);
  return fetcher(url,options);
 };
 const result=await createAutobidDelegatedNaverCatalog(dependencies)('token',{action:'campaigns',connectionId},{signal:c.signal});
 assert.equal(result.ok,true);
});

test('one catalog request resolves the operator account once while every hierarchy read rechecks authority',async()=>{
 const {state,dependencies}=fixture();let checks=0;
 dependencies.resolveConnection=async()=>{checks++;return state.row;};
 const fetcher=dependencies.fetcher;
 dependencies.fetcher=async(url,options)=>{
  if(url.pathname==='/ncc/adgroups'){state.requests.push({url,options});return Response.json([{customerId:202,nccCampaignId:'cmp-one',nccAdgroupId:'grp-one',name:'그룹',adgroupType:'SHOPPING',bidAmt:300}]);}
  if(url.pathname==='/ncc/ads'){state.requests.push({url,options});return Response.json([{customerId:202,nccAdgroupId:'grp-one',nccAdId:'nad-one',type:'SHOPPING_PRODUCT_AD',referenceData:{productName:'상품'},adAttr:{useGroupBidAmt:false,bidAmt:600}}]);}
  return fetcher(url,options);
 };
 const service=createAutobidDelegatedNaverCatalog(dependencies),input={action:'products',connectionId,campaignId:'cmp-one',groupId:'grp-one'};
 assert.equal((await service('token',input)).items[0].id,'nad-one');
 assert.equal(state.requests.filter(x=>x.url.pathname==='/ad-accounts').length,1);
 assert.equal(state.credentialLoads,1);assert.equal(checks,7);
 state.credentials={...credentials,apiKey:'rotated-key',secretKey:'rotated-secret'};
 assert.equal((await service('token',input)).ok,true);
 assert.equal(state.requests.filter(x=>x.url.pathname==='/ad-accounts').length,2);assert.equal(state.credentialLoads,2);
 assert.ok(state.requests.slice(4).every(x=>x.options.headers['X-API-KEY']==='rotated-key'));
});

test('request-local account reuse cannot bypass revocation between hierarchy reads',async()=>{
 const {state,dependencies}=fixture();const fetcher=dependencies.fetcher;
 dependencies.fetcher=async(url,options)=>{const response=await fetcher(url,options);if(url.pathname==='/ncc/campaigns')state.row=null;return response;};
 const result=await createAutobidDelegatedNaverCatalog(dependencies)('token',{action:'products',connectionId,campaignId:'cmp-one',groupId:'grp-one'});
 assert.equal(result.ok,false);assert.deepEqual(state.requests.map(x=>x.url.pathname),['/ad-accounts','/ncc/campaigns']);
});
