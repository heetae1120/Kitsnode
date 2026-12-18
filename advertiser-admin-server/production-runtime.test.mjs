import test from 'node:test';import assert from 'node:assert/strict';
import {readProductionConfig,createProductionRuntime} from './production-runtime.mjs';
const env={NODE_ENV:'production',ADMIN_RUNTIME_MODE:'production',ADMIN_AUTH_URL:'https://auth.example.com',KITSNODE_SOURCE_AUTH_URL:'https://source.example.com',ADMIN_INVITE_URL:'https://app.example.com/',ADMIN_ALLOWED_ORIGINS:'https://app.example.com',ADMIN_AUTH_PUBLISHABLE_KEY:'sb_publishable_1234567890',ADMIN_PORT:'8787',ADMIN_DB_RLS_ROLE:'advertiser_admin_server'};
const config=()=>readProductionConfig(env);
const pool=(flags={})=>({options:{ssl:{ca:'test-ca',rejectUnauthorized:true}},async query(sql){return {rows:[sql.includes('pg_has_role')?{rolsuper:false,rolbypassrls:false,allowed:true}:{name:'admin_api',rolsuper:false,rolbypassrls:false,ssl:true,...flags}]}},async connect(){throw Error('unused')}});
const auth={supabaseUrl:'https://auth.example.com',auth:{async getUser(){return {data:{user:null},error:null}}}};
const deps=(more={})=>({config:config(),pool:pool(),authClient:auth,allowRequest:async()=>true,assertPolicyReady:async()=>true,...more});
test('production requires explicit mode, https origins, correct invites and publishable keys',()=>{
 for(const patch of [{NODE_ENV:'test'},{ADMIN_RUNTIME_MODE:'local'},{ADMIN_AUTH_URL:'http://auth.example.com'},{KITSNODE_SOURCE_AUTH_URL:'https://auth.example.com'},{ADMIN_ALLOWED_ORIGINS:'*'},{ADMIN_INVITE_URL:'https://other.example.com'},{ADMIN_AUTH_PUBLISHABLE_KEY:'sb_secret_123456789012345'},{ADMIN_DB_RLS_ROLE:'authenticated;drop'}])assert.throws(()=>readProductionConfig({...env,...patch}));
 assert.equal(config().adsEnabled,false);
});
test('startup fails closed without shared limiter, policy check, verified TLS or matching Auth',async()=>{
 for(const patch of [{allowRequest:null},{assertPolicyReady:null},{assertPolicyReady:async()=>false},{pool:{...pool(),options:{ssl:{rejectUnauthorized:false}}}},{authClient:{...auth,supabaseUrl:'https://other.example.com'}}])await assert.rejects(()=>createProductionRuntime(deps(patch)));
});
test('superusers and RLS-bypass database roles are rejected',async()=>{
 await assert.rejects(()=>createProductionRuntime(deps({pool:pool({rolsuper:true})})),/database_role_too_privileged/);
 await assert.rejects(()=>createProductionRuntime(deps({pool:pool({rolbypassrls:true})})),/database_role_too_privileged/);
 await assert.rejects(()=>createProductionRuntime(deps({pool:pool({ssl:false})})),/database_tls_not_active/);
});
test('unknown or bypass RLS role cannot be used',async()=>{
 const invalid=pool(); invalid.query=async sql=>({rows:[sql.includes('pg_has_role')?{rolsuper:false,rolbypassrls:true,allowed:true}:{name:'admin_api',rolsuper:false,rolbypassrls:false,ssl:true}]});
 await assert.rejects(()=>createProductionRuntime(deps({pool:invalid})),/invalid_rls_role/);
});
test('ads stay disabled even with supplied dependencies until product binding and authority are verified',async()=>{
 await assert.rejects(()=>createProductionRuntime(deps({config:readProductionConfig({...env,ADMIN_ADS_ENABLED:'true'}),ads:{resolveFingerprint(){},verifyOperator(){},verifyEvidence(){}}})),/ads_product_binding_unverified/);
});
test('disabled ads are not exposed and malformed paths are rejected on loopback',async()=>{
 const runtime=await createProductionRuntime(deps());
 await new Promise((resolve,reject)=>{runtime.server.once('error',reject);runtime.server.listen(0,'127.0.0.1',resolve)});
 const url=`http://127.0.0.1:${runtime.server.address().port}`;
 try{const r=await fetch(url+'/ad-connections',{headers:{origin:'https://app.example.com',authorization:'Bearer token'}});assert.equal(r.status,404);assert.equal((await r.json()).code,'not_found');
 const q=await fetch(url+'/companies',{headers:{origin:'https://evil.example',authorization:'Bearer token'}});assert.equal(q.status,403);
 }finally{await new Promise(resolve=>runtime.server.close(resolve));}
});
