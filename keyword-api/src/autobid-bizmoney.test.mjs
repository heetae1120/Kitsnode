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
test('Bizmoney uses the selected customer, rechecks authority and exposes only the KRW balance',async()=>{
 for(const amount of [0,157000,'38000',1.3,237.100003,'52.105',null,{},'',false]){
  const {state,dependencies}=fixture();
  const fetcher=dependencies.fetcher;
  dependencies.fetcher=async(url,options)=>{
   if(url.pathname!=='/billing/bizmoney')return fetcher(url,options);
   assert.equal(options.method,'GET');
   assert.equal(options.headers['X-Customer'],'202');
   return Response.json({bizmoney:amount,unrelated:'private'});
  };
  const read=createAutobidDelegatedNaverCatalog(dependencies);
  const result=await read('test',{action:'bizmoney',connectionId});
  if([0,157000,'38000',1.3,237.100003,'52.105'].includes(amount))assert.deepEqual(result,{ok:true,amount:Number(amount)});
  else assert.equal(result.ok,false);
 }
});

test('A changed binding while the balance is being read suppresses the response',async()=>{
 const {dependencies}=fixture();
 const fetcher=dependencies.fetcher;
 let revoked=false;
 dependencies.authorize=async()=>revoked?null:binding;
 dependencies.fetcher=async(url,options)=>{
  if(url.pathname!=='/billing/bizmoney')return fetcher(url,options);
  revoked=true;
  return Response.json({bizmoney:5000});
 };
 const read=createAutobidDelegatedNaverCatalog(dependencies);
 const answer=await read('test',{action:'bizmoney',connectionId});
 assert.equal(answer.ok,false);
 assert.equal(Object.hasOwn(answer,'amount'),false);
});
