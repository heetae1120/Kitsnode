import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createAutobidAdminService,createAutobidAdminSupabaseService} from './autobid-admin-service.mjs';
const require = createRequire(import.meta.url);
const {createAdminSessionClient} = require('../../desktop-admin/admin-session-client.cjs');
const {createSupabaseAuthProvider} = require('../../desktop-admin/supabase-auth-provider.cjs');
const actorId='11111111-1111-4111-8111-111111111111', sessionId='22222222-2222-4222-8222-222222222222';
const ownerId='33333333-3333-4333-8333-333333333333', connectionId='44444444-4444-4444-8444-444444444444';
const generation='55555555-5555-4555-8555-555555555555', changed='66666666-6666-4666-8666-666666666666';
const origin='https://admin.example', serverOrigin='https://server.example';
function fixture(overrides={}) {
  const state={active:true, admin:true, generation, fetches:[], throttled:false};
  const binding={ownerId,connectionId,customerId:'202',connectionRevision:1,delegationGeneration:generation,authorityGeneration:generation,readAllowed:true};
  const options={enabled:true,origin,trustedAdminActorId:actorId,
    verifySession:async token=>state.active && token === 'valid-token' ? {id:actorId,sessionId,expiresAtMs:5000000} : null,
    administratorState:async()=>({active:state.admin,generation:state.generation}),
    allowRequest:async()=>!state.throttled,
    authorize:async()=>binding, resolveConnection:async()=>({...binding,adAccountId:'303'}),
    getOperatorCredentials:async()=>({apiKey:'operator-key',secretKey:'operator-secret',principalCustomerId:'101'}),
    fetcher:async(url,request)=>{
      state.fetches.push([url.pathname,request]);
      if(url.pathname==='/ad-accounts') return Response.json({content:[{adAccountNo:303,roleName:'READ_ONLY',adAccount:{masterCustomerId:202}}],last:true});
      return Response.json([{customerId:202,nccCampaignId:'cmp-one',name:'테스트 광고',status:'ELIGIBLE',campaignTp:'SHOPPING'}]);
    }, now:()=>1000, ...overrides};
  const handle=createAutobidAdminService(options);
  const request=(path='/api/admin/session',body={},extra={})=>handle(new Request(`${serverOrigin}${path}`,{method:'POST',headers:{origin,authorization:'Bearer valid-token','content-type':'application/json',...extra.headers},body:typeof body==='string'?body:JSON.stringify(body),...extra}));
  return {state,options,handle,request};
}

test('service is default off and refuses missing trusted dependencies',async()=>{
  assert.equal((await createAutobidAdminService()()).status,404);
  const {options}=fixture();
  for(const extra of [{trustedAdminActorId:'kitsnode'},{administratorState:undefined},{fetcher:undefined},{origin:'http://admin.example'}]) assert.throws(()=>createAutobidAdminService({...options,...extra}),/invalid_configuration/);
});

test('main client verifies exact live identity through the assembled session endpoint',async()=>{
  const f=fixture();
  const client=createAdminSessionClient({enabled:true,serverOrigin,requestOrigin:origin,transport:async(url,init)=>f.handle(new Request(url,init))});
  const expected={ok:true,actorId,sessionId,administratorActive:true,sessionActive:true};
  assert.deepEqual(await client({actorId,sessionId,accessToken:'valid-token'}),expected);
  f.state.active=false;assert.equal(await client({actorId,sessionId,accessToken:'valid-token'}),null);
  f.state.active=true;f.state.admin=false;assert.equal(await client({actorId,sessionId,accessToken:'valid-token'}),null);
  assert.equal(f.state.fetches.length,0);
});

test('Supabase login and refresh use the main client and server admin verifier end to end',async()=>{
  const token=['e30',Buffer.from(JSON.stringify({sub:actorId,session_id:sessionId,exp:5000,aud:'authenticated'})).toString('base64url'),'sig'].join('.');
  const f=fixture({verifySession:async access=>access===token&&f.state.active?{id:actorId,sessionId,expiresAtMs:5000000}:null});
  let revocations=0,checks=0;
  const verifyAdminSession=createAdminSessionClient({enabled:true,serverOrigin,requestOrigin:origin,transport:async(url,init)=>{checks++;return f.handle(new Request(url,init));}});
  const provider=createSupabaseAuthProvider({enabled:true,origin:'https://example.supabase.co',trustedProjectRef:'example',trustedAdminActorId:actorId,
    publishableKey:'sb_publishable_abcdefghij',getCredentials:async()=>({email:'kitsnode@example.com',password:'SYNTHETIC-ONLY'}),verifyAdminSession,now:()=>1000,
    transport:async url=>{
      if(url.includes('/token?')) return Response.json({access_token:token,refresh_token:'refresh.fixture'});
      if(url.endsWith('/user')) return Response.json({id:actorId,email:'kitsnode@example.com',email_confirmed_at:'yes'});
      revocations++;return new Response(null,{status:204});
    }});
  const signedIn=await provider.signIn();assert.equal(signedIn.actorId,actorId);assert.equal(checks,1);
  f.state.admin=false;await assert.rejects(provider.renew(signedIn),/auth_unavailable/);
  assert.equal(checks,2);assert.equal(revocations,1);assert.equal(f.state.fetches.length,0);
});

test('assembled catalog signs with operator key while addressing delegated advertiser',async()=>{
  const f=fixture(),response=await f.request('/api/admin/catalog',{action:'campaigns',connectionId});
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  const data=await response.json();assert.equal(data.items[0].id,'cmp-one');
  assert.deepEqual(f.state.fetches.map(([path,init])=>[path,init.headers['X-Customer']]),[['/ad-accounts','101'],['/ncc/campaigns','202']]);
  assert.equal(JSON.stringify(data).includes('operator-'),false);
  assert.equal(f.state.fetches.every(([,init])=>init.method==='GET'),true);
});

test('unknown identity and inactive sessions cannot reach provider credentials',async()=>{
  for(const verifySession of [async()=>null,async()=>({id:ownerId,sessionId}),async()=>({id:actorId,sessionId:'bad'})]) {
    const f=fixture({verifySession,getOperatorCredentials:async()=>{throw Error('must not reach');}});
    assert.equal((await f.request('/api/admin/catalog',{action:'campaigns',connectionId})).status,401);assert.equal(f.state.fetches.length,0);
  }
});

test('authority changes while catalog reads discard the result',async()=>{
  const f=fixture();const fetcher=f.options.fetcher;
  const handle=createAutobidAdminService({...f.options,fetcher:async(...args)=>{const result=await fetcher(...args);f.state.generation=changed;return result;}});
  const response=await handle(new Request(`${serverOrigin}/api/admin/catalog`,{method:'POST',headers:{origin,authorization:'Bearer valid-token','content-type':'application/json'},body:JSON.stringify({action:'campaigns',connectionId})}));
  assert.equal(response.status,401);assert.deepEqual(await response.json(),{ok:false});
});

test('expiry during the final administrator RPC discards session and catalog results',async()=>{
  for(const path of ['/api/admin/session','/api/admin/catalog']) {
    let time=1000,proofs=0;const lastProof=path.endsWith('/session')?2:4;
    const f=fixture({now:()=>time,verifySession:async()=>({id:actorId,sessionId,expiresAtMs:2000}),
      administratorState:async()=>{if(++proofs===lastProof)time=2000;return {active:true,generation};}});
    const response=await f.request(path,path.endsWith('/session')?{}:{action:'campaigns',connectionId});
    assert.equal(response.status,401);assert.deepEqual(await response.json(),{ok:false});
  }
});

test('strict HTTP boundary rejects identity injection, duplicate keys and invalid methods',async()=>{
  const f=fixture();
  assert.equal((await f.request('/api/admin/session',{actorId})).status,400);
  assert.equal((await f.request('/api/admin/catalog',`{"action":"campaigns","action":"groups","connectionId":"${connectionId}"}`)).status,400);
  assert.equal((await f.request('/api/admin/catalog',{action:'campaigns',connectionId,secretKey:'injected'})).status,400);
  assert.equal((await f.request('/api/admin/session?x=1')).status,404);
  assert.equal((await f.request('/api/admin/start')).status,404);
  assert.equal((await f.handle(new Request(`${serverOrigin}/api/admin/session`,{headers:{origin}}))).status,405);
  assert.equal((await f.request('/api/admin/session',{}, {headers:{origin:'https://untrusted.example'}})).status,403);
  f.state.throttled=true;assert.equal((await f.request()).status,429);
  assert.equal(f.state.fetches.length,0);
});

test('transport and repository failures return generic failure without private details',async()=>{
  const f=fixture({administratorState:async()=>{throw Error('private-secret');}}),r=await f.request();
  assert.equal(r.status,503);assert.equal((await r.text()).includes('private-secret'),false);
});

test('concrete Supabase assembly checks real RPC contract and cannot override authority',async()=>{
  const token=['e30',Buffer.from(JSON.stringify({sub:actorId,session_id:sessionId,exp:5000,aud:'authenticated'})).toString('base64url'),'sig'].join('.');
  const f=fixture();let active=true;const calls=[];
  const handle=createAutobidAdminSupabaseService({...f.options,
    verifySession:async()=>{throw Error('must use concrete authority');},
    authClient:{auth:{getUser:async access=>({data:{user:access===token?{id:actorId,aud:'authenticated',is_anonymous:false}:null}})}},
    serviceClient:{rpc:async(name,args)=>{calls.push([name,args]);return {data:name==='kits_invite_active_session'?active:{ready:true,version:1,ids:[actorId]}};}}});
  const request=()=>new Request(`${serverOrigin}/api/admin/session`,{method:'POST',headers:{origin,authorization:`Bearer ${token}`,'content-type':'application/json'},body:'{}'});
  assert.equal((await handle(request())).status,200);
  assert.equal(calls.some(([name])=>name==='kits_operator_registry_snapshot'),true);
  assert.equal(calls.filter(([name])=>name==='kits_invite_active_session').every(([,args])=>args.p_user===actorId&&args.p_session===sessionId),true);
  active=false;assert.equal((await handle(request())).status,401);
  assert.equal((await createAutobidAdminSupabaseService()()).status,404);
});
