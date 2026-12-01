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
