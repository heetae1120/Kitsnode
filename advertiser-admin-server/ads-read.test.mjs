import test from 'node:test';
import assert from 'node:assert/strict';
import {createAdvertiserAdsReader} from './ads-read.mjs';
import {createAdsGetHandler} from './ads-http.mjs';
const user='00000000-0000-4000-8000-000000000001', company='00000000-0000-4000-8000-000000000002', connection='00000000-0000-4000-8000-000000000003';
const fp='a'.repeat(64), input={accessToken:'valid',companyId:company,connectionId:connection,since:'2026-12-01',until:'2026-12-02'};
const auth={actorId:user,companyId:company,connectionId:connection,companyStatus:'active',membershipStatus:'active',canReadAds:true,approvalStatus:'approved',approvalProofId:user,approvalProofExpiresAt:'2030-01-01T00:00:00Z',sourceActive:true,sourceReadAllowed:true,expiresAt:null,bindingFingerprint:fp,revision:1};
const row={connection_id:connection,binding_fingerprint:fp,metric_date:'2026-12-01',product_id:'nad-123',observed_at_ms:1796126400000,payload:{status:'observed',private_secret:'do not return',hours:[{hour:1,impressions:20,clicks:5,spendWon:100,purchases:1,purchaseRevenue:500,conversionType:'purchase'}]}};
const make=(override={})=>createAdvertiserAdsReader({verifySession:async()=>({id:user}),getAuthorization:async()=>({...auth}),readRows:async()=>[structuredClone(row)],now:()=>0,...override});
test('approved company receives selected metrics and never raw payload, fingerprint, or unverified ROAS', async()=>{
 const r=await make()(input);assert.equal(r.status,'ok');assert.equal(r.coverage,'unverified');assert.equal(r.rows[0].hours[0].purchaseRevenue,500);assert.equal(r.rows[0].hours[0].roas,null);assert.doesNotMatch(JSON.stringify(r),/private_secret|fingerprint|do not return/);
});
test('different company, suspended member, no ad permission or unapproved mapping is denied before any source read',async()=>{
 for (const change of [{companyId:user},{membershipStatus:'suspended'},{canReadAds:false},{approvalStatus:'pending'},{sourceActive:false},{sourceReadAllowed:false}]) {
  let read=0;const f=make({getAuthorization:async()=>({...auth,...change}),readRows:async()=>{read++;return []}});assert.equal((await f(input)).reason,'access_denied');assert.equal(read,0);
 }
});
test('revocation, user identity change or source binding revision during query denies results',async()=>{
 let calls=0;assert.equal((await make({getAuthorization:async()=>++calls===1?auth:{...auth,approvalStatus:'revoked'}})(input)).reason,'access_denied');
 calls=0;assert.equal((await make({verifySession:async()=>++calls===1?{id:user}:{id:company}})(input)).reason,'access_denied');
 calls=0;assert.equal((await make({getAuthorization:async()=>++calls===1?auth:{...auth,revision:2}})(input)).reason,'access_denied');
});
test('malicious adapter rows cannot cross companies or stale fingerprint; null connection is never exposed',async()=>{
 for(const change of [{connection_id:company},{connection_id:null},{binding_fingerprint:'b'.repeat(64)},{metric_date:'2026-11-30'}]) assert.equal((await make({readRows:async()=>[{...row,...change}]})(input)).status,'unavailable');
});
test('missing conversion data remains null; unknown conversion fields are not presented as purchase data',async()=>{
 const v=structuredClone(row);v.payload.hours[0]={hour:0,impressions:2,clicks:1,spendWon:20,purchases:null,purchaseRevenue:null,conversionType:'unknown'}; const r=await make({readRows:async()=>[v]})(input);assert.equal(r.rows[0].hours[0].purchaseRevenue,null);assert.equal(r.rows[0].hours[0].roas,null);
});
test('HTTP endpoint requires bearer, limits params, and disables caching',async()=>{
 const handler=createAdsGetHandler(make(),{allowedOrigins:['https://admin.example'],allowRequest:async()=>true});const url='https://local.test/?companyId='+company+'&connectionId='+connection+'&since=2026-12-01&until=2026-12-02';assert.equal((await handler(new Request(url))).status,401);const r=await handler(new Request(url,{headers:{Authorization:'Bearer valid'}}));assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal((await handler(new Request(url+'&companyId='+user,{headers:{Authorization:'Bearer valid'}}))).status,400);
});

test('database adapters require verified mapping and parameterize both project queries', async()=>{
 const {createSupabaseAdsAdapters}=await import('./ads-supabase-adapters.mjs');const calls=[];
 const db=(kind,rows)=>({query:async(sql,params)=>{calls.push({kind,sql,params});return {rows};}});
 const adminRow={company_id:company,company_status:'active',user_id:user,member_status:'active',role:'ads',can_read_ads:true,external_connection_id:connection,approval_status:'approved',verified_at:'2026-01-01',approved_by:user,revoked_at:null,proof_id:user,proof_revision:'1',proof_connection_generation:user,proof_delegation_generation:company,proof_expires_at:'2030-01-01T00:00:00Z'};
 const sourceRow={id:connection,revision:'1',connection_generation:user,delegation_generation:company,active:true,read_allowed:true,delegation_expires_at:null};
 const adapters=createSupabaseAdsAdapters({authClient:{auth:{getUser:async()=>({data:{user:{id:user}}})}},adminDb:db('admin',[adminRow]),sourceDb:db('source',[sourceRow]),resolveFingerprint:async()=>fp});
 const binding=await adapters.getAuthorization({actorId:user,companyId:company,connectionId:connection});assert.equal(binding.bindingFingerprint,fp);assert.deepEqual(calls[0].params,[company,user,connection]);assert.deepEqual(calls[1].params,[connection]);
 let sourceCalled=false;const unapproved=createSupabaseAdsAdapters({authClient:{auth:{getUser:async()=>({})}},adminDb:db('admin',[{...adminRow,verified_at:null}]),sourceDb:{query:async()=>{sourceCalled=true}},resolveFingerprint:async()=>fp});assert.equal(await unapproved.getAuthorization({actorId:user,companyId:company,connectionId:connection}),null);assert.equal(sourceCalled,false);
});

test('CORS permits only configured origins and preflight headers; limiter can deny',async()=>{
 const handler=createAdsGetHandler(make(),{allowedOrigins:['https://admin.example'],allowRequest:async()=>false});
 const headers={origin:'https://admin.example','access-control-request-method':'GET','access-control-request-headers':'authorization'};
 const pre=await handler(new Request('https://api.example/',{method:'OPTIONS',headers}));assert.equal(pre.status,204);assert.equal(pre.headers.get('access-control-allow-origin'),'https://admin.example');
 assert.equal((await handler(new Request('https://api.example/',{method:'OPTIONS',headers:{...headers,origin:'https://evil.example'}}))).status,403);
 assert.equal((await handler(new Request('https://api.example/',{method:'OPTIONS',headers:{...headers,'access-control-request-headers':'authorization,x-unsafe'}}))).status,403);
 assert.equal((await handler(new Request('https://api.example/',{headers:{origin:'https://admin.example',authorization:'Bearer valid'}}))).status,429);
 assert.throws(()=>createAdsGetHandler(make(),{allowedOrigins:['https://admin.example']}),/invalid_dependencies/);
});

test('account listing requires an active authorized member and independently checks approved source binding',async()=>{
 const {createAdvertiserAdsConnections}=await import('./ads-connections.mjs');const {createAdsConnectionsHandler}=await import('./ads-http.mjs');
 const companyAuth={actorId:user,companyId:company,companyStatus:'active',membershipStatus:'active',canReadAds:true};
 const deps={verifySession:async()=>({id:user}),getCompanyAuthorization:async()=>companyAuth,listConnections:async()=>[{companyId:company,connectionId:connection}],getAuthorization:async()=>auth,now:()=>0};
 const list=createAdvertiserAdsConnections(deps);assert.deepEqual(await list({accessToken:'valid',companyId:company}),{status:'ok',connections:[{connectionId:connection}]});
 let calls=0;const revoked=createAdvertiserAdsConnections({...deps,getAuthorization:async()=>++calls===1?auth:{...auth,approvalStatus:'revoked'}});assert.equal((await revoked({accessToken:'valid',companyId:company})).reason,'access_denied');
 const forged=createAdvertiserAdsConnections({...deps,listConnections:async()=>[{companyId:user,connectionId:connection}]});assert.equal((await forged({accessToken:'valid',companyId:company})).status,'unavailable');
 const suspended=createAdvertiserAdsConnections({...deps,getCompanyAuthorization:async()=>({...companyAuth,membershipStatus:'suspended'})});assert.equal((await suspended({accessToken:'valid',companyId:company})).reason,'access_denied');
 const handler=createAdsConnectionsHandler(list,{allowedOrigins:['https://admin.example'],allowRequest:async()=>true});const r=await handler(new Request('https://api.example/?companyId='+company,{headers:{origin:'https://admin.example',authorization:'Bearer valid'}}));assert.equal(r.status,200);assert.deepEqual((await r.json()).connections,[{connectionId:connection}]);
});

test('rate limiter bounds repeated requests and resets in the next window',async()=>{
 const {createInMemoryAdsLimiter}=await import('./ads-limiter.mjs');let time=0;const limit=createInMemoryAdsLimiter({maxRequests:2,windowMs:1000,maxKeys:1,now:()=>time});assert.equal(await limit({token:'a'}),true);assert.equal(await limit({token:'a'}),true);assert.equal(await limit({token:'a'}),false);assert.equal(await limit({token:'b'}),false);time=1001;assert.equal(await limit({token:'a'}),true);
});

test('Supabase session verification rejects anonymous, unconfirmed and banned accounts',async()=>{
 const {createSupabaseAdsAdapters}=await import('./ads-supabase-adapters.mjs');
 const verified={id:user,is_anonymous:false,email_confirmed_at:'2026-01-01T00:00:00Z',banned_until:null};
 const f=(u)=>createSupabaseAdsAdapters({authClient:{auth:{getUser:async()=>({data:{user:u},error:null})}},adminDb:{query:async()=>({rows:[]})},sourceDb:{query:async()=>({rows:[]})},resolveFingerprint:async()=>fp,now:()=>Date.parse('2026-12-18T00:00:00Z')});
 assert.deepEqual(await f(verified).verifySession('token'),{id:user});
 for(const delta of [{is_anonymous:true},{is_anonymous:undefined},{email_confirmed_at:null},{banned_until:'2027-01-01T00:00:00Z'},{banned_until:'invalid'}])assert.equal(await f({...verified,...delta}).verifySession('token'),null);
});

test('source query excludes expired retained data and uses explicit binding filters',async()=>{
 const {createSupabaseAdsAdapters}=await import('./ads-supabase-adapters.mjs');let sql,params;
 const adapters=createSupabaseAdsAdapters({authClient:{auth:{getUser:async()=>({})}},adminDb:{query:async()=>({rows:[]})},sourceDb:{query:async(q,p)=>{sql=q;params=p;return {rows:[]}}},resolveFingerprint:async()=>fp});
 await adapters.readRows({connectionId:connection,bindingFingerprint:fp,since:'2026-12-01',until:'2026-12-02',limit:1001});
 assert.match(sql,/expires_at\s*>\s*clock_timestamp\(\)/);assert.match(sql,/connection_id=\$1 and binding_fingerprint=\$2/);assert.deepEqual(params,[connection,fp,'2026-12-01','2026-12-02',1001]);
});

test('valid shared Kitsnode login alone grants neither company ads nor account-list access',async()=>{
 const {createAdvertiserAdsConnections}=await import('./ads-connections.mjs');
 const verifiedSharedKitsnodeUser=async()=>({id:user});let reads=0;
 const read=make({verifySession:verifiedSharedKitsnodeUser,getAuthorization:async()=>null,readRows:async()=>{reads++;return []}});
 assert.deepEqual(await read(input),{status:'unavailable',reason:'access_denied'});assert.equal(reads,0);
 let mappings=0;const list=createAdvertiserAdsConnections({verifySession:verifiedSharedKitsnodeUser,getCompanyAuthorization:async()=>null,listConnections:async()=>{mappings++;return []},getAuthorization:async()=>auth});
 assert.deepEqual(await list({accessToken:'shared-kitsnode-token',companyId:company}),{status:'unavailable',reason:'access_denied'});assert.equal(mappings,0);
});

test('source access fails closed if approval proof expires or source revision or generations change',async()=>{
 const {createSupabaseAdsAdapters}=await import('./ads-supabase-adapters.mjs');
 const proof={company_id:company,company_status:'active',user_id:user,member_status:'active',role:'ads',can_read_ads:true,external_connection_id:connection,approval_status:'approved',verified_at:'2026-01-01',approved_by:user,revoked_at:null,proof_id:user,proof_revision:'1',proof_connection_generation:user,proof_delegation_generation:company,proof_expires_at:'2030-01-01T00:00:00Z'};
 const source={id:connection,revision:'1',connection_generation:user,delegation_generation:company,active:true,read_allowed:true,delegation_expires_at:null};
 const setup=(p,s)=>createSupabaseAdsAdapters({authClient:{auth:{getUser:async()=>({})}},adminDb:{query:async()=>({rows:p?[p]:[]})},sourceDb:{query:async()=>({rows:[s]})},resolveFingerprint:async()=>fp,now:()=>Date.parse('2026-12-18T00:00:00Z')});
 for(const [p,s] of [[null,source],[{...proof,proof_expires_at:'2026-01-01'},source],[{...proof,proof_revision:'2'},source],[{...proof,proof_connection_generation:company},source],[{...proof,proof_delegation_generation:user},source],[{...proof,proof_id:null},source],[proof,{...source,revision:'2'}]])assert.equal(await setup(p,s).getAuthorization({actorId:user,companyId:company,connectionId:connection}),null);
 let query='';const good=setup(proof,source);assert.equal((await good.getAuthorization({actorId:user,companyId:company,connectionId:connection})).approvalProofId,user);
 const capturing=createSupabaseAdsAdapters({authClient:{auth:{getUser:async()=>({})}},adminDb:{query:async(q)=>{query=q;return {rows:[]}}},sourceDb:{query:async()=>({rows:[]})},resolveFingerprint:async()=>fp});await capturing.getAuthorization({actorId:user,companyId:company,connectionId:connection});assert.match(query,/join advertiser_admin_review\.ad_connection_approval_proofs/);assert.match(query,/evidence_expires_at > clock_timestamp\(\)/);
});

test('proof expiry or replacement during source read prevents any metrics response',async()=>{
 let n=0;const expired={...auth,approvalProofExpiresAt:'1970-01-01T00:00:00.000Z'};
 assert.equal((await make({getAuthorization:async()=>++n===1?auth:expired})(input)).reason,'access_denied');
 n=0;assert.equal((await make({getAuthorization:async()=>++n===1?auth:{...auth,approvalProofId:company}})(input)).reason,'access_denied');
});
