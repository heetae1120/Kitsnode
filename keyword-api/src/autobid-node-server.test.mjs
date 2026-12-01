import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidNodeServer} from './autobid-node-server.mjs';
import {readAdminServerConfig,startAdminServer} from '../admin-server.mjs';
test('server stays disabled without explicit configuration and never calls transport',async()=>{
 assert.equal(readAdminServerConfig({}),null);assert.equal(await startAdminServer({env:{},transport:()=>{throw Error('must not call');}}),null);
 assert.throws(()=>readAdminServerConfig({KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),/invalid_server_configuration/);
 assert.throws(()=>createAutobidNodeServer({handle:()=>{},publicOrigin:'http://untrusted'}),/invalid_configuration/);
});
test('loopback adapter forwards only bounded explicit requests and hides handler errors',async t=>{
 const server=createAutobidNodeServer({publicOrigin:'https://server.invalid',handle:async request=>{
  assert.equal(new URL(request.url).origin,'https://server.invalid');
  if(new URL(request.url).pathname==='/failure')throw Error('PRIVATE-CREDENTIAL');
  return Response.json(await request.json());
 }}),port=await server.listen();t.after(()=>server.close());
 const origin=`http://127.0.0.1:${port}`;
 assert.equal((await fetch(origin)).status,405);
 const response=await fetch(origin+'/read',{method:'POST',body:'{"action":"list"}'});assert.deepEqual(await response.json(),{action:'list'});
 const failure=await fetch(origin+'/failure',{method:'POST',body:'{}'});assert.equal(failure.status,503);assert.equal((await failure.text()).includes('PRIVATE'),false);
});
test('explicit server setup pins local listener configuration and remote database TLS',()=>{
 const env={KITS_ADMIN_SERVER_ENABLED:'configuration_only',KITS_AUTOBID_DATABASE_URL:'postgresql://fixture@db.example/fixture',KITS_ADMIN_REQUEST_ORIGIN:'https://desktop.invalid',KITS_ADMIN_PUBLIC_ORIGIN:'https://127.0.0.1:8790',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_abcdefghij',KITS_ADMIN_ACTOR_ID:'11111111-1111-4111-8111-111111111111'};
 assert.equal(new URL(readAdminServerConfig(env).databaseUrl).searchParams.get('sslmode'),'verify-full');
 assert.throws(()=>readAdminServerConfig({...env,KITS_AUTOBID_DATABASE_URL:'postgresql://fixture@db.example/fixture?sslmode=disable'}),/invalid_server_configuration/);
 assert.throws(()=>readAdminServerConfig({...env,KITS_ADMIN_TLS_CERTIFICATE_PATH:'/missing.pem'}),/invalid_server_configuration/);
});

test('server refuses an unready role or configuration-role maintenance before listening and closes its pool',async()=>{
 const env={KITS_ADMIN_SERVER_ENABLED:'configuration_only',KITS_AUTOBID_DATABASE_URL:'postgresql://fixture@127.0.0.1/fixture',KITS_ADMIN_REQUEST_ORIGIN:'https://desktop.invalid',KITS_ADMIN_PUBLIC_ORIGIN:'https://127.0.0.1:8790',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_abcdefghij',KITS_ADMIN_ACTOR_ID:'11111111-1111-4111-8111-111111111111'};
 for(const ready of [false,true]){
  let ended=0,probed=0;
  const pool={connect(){throw Error('unexpected connection')},query(){throw Error('unexpected query')},async end(){ended++}};
  await assert.rejects(startAdminServer({env:{...env,KITS_ADMIN_RETENTION_ENABLED:ready?'true':'false'},createPool:()=>pool,transport:()=>{throw Error('unexpected provider request')},inspectReadiness:async input=>{probed++;assert.equal(input.pool,pool);assert.equal(input.trustedAdminActorId,env.KITS_ADMIN_ACTOR_ID);return {ready};}}),ready?/separate_maintenance_role_required/:/server_readiness_failed/);
  assert.equal(ended,1);assert.equal(probed,1);
 }
});

test('server rejects a vault operation that is not bound to the database role before listening',async()=>{
 const env={KITS_ADMIN_SERVER_ENABLED:'configuration_only',KITS_AUTOBID_DATABASE_URL:'postgresql://fixture@127.0.0.1/fixture',KITS_ADMIN_REQUEST_ORIGIN:'https://desktop.invalid',KITS_ADMIN_PUBLIC_ORIGIN:'https://127.0.0.1:8790',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_abcdefghij',KITS_ADMIN_ACTOR_ID:'11111111-1111-4111-8111-111111111111',KITS_ADMIN_RUNTIME_OPERATION_ID:'22222222-2222-4222-8222-222222222222'};
 let ended=0,checked=false;
 const pool={connect(){throw Error('unexpected connection')},async query(sql,args){assert.match(sql,/shobj_description/);assert.match(args[0],/22222222-2222-4222-8222-222222222222/);checked=true;return {rows:[{ok:false}]};},async end(){ended++}};
 await assert.rejects(startAdminServer({env,createPool:()=>pool,inspectReadiness:async()=>({ready:true}),transport:()=>{throw Error('unexpected provider request')}}),/runtime_credential_binding_failed/);
 assert.equal(checked,true);assert.equal(ended,1);
 assert.throws(()=>readAdminServerConfig({...env,KITS_ADMIN_RUNTIME_OPERATION_ID:'invalid'}),/invalid_server_configuration/);
});
