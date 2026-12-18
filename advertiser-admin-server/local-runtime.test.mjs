import test from 'node:test';
import assert from 'node:assert/strict';
import {readLocalConfig,createLocalRuntime,bindAdminAuthIssuer} from './local-runtime.mjs';
const base={ADMIN_RUNTIME_MODE:'local',ADMIN_AUTH_URL:'http://127.0.0.1:54321',ADMIN_DATABASE_URL:'postgresql://local:local@127.0.0.1:54322/local',ADMIN_ALLOWED_ORIGIN:'http://127.0.0.1:4178',ADMIN_INVITE_URL:'http://127.0.0.1:4178/',ADMIN_AUTH_PUBLISHABLE_KEY:'sb_publishable_testkey123'};
test('local runtime rejects production, remote services and secret credentials',()=>{
  assert.equal(readLocalConfig(base).port,8787);
  for(const override of [{NODE_ENV:'production'},{ADMIN_AUTH_URL:'https://example.supabase.co'},{ADMIN_AUTH_URL:'http://127.0.0.1:54321/auth/v1'},{ADMIN_AUTH_URL:'http://127.0.0.1:54321/?other=1'},{ADMIN_DATABASE_URL:'postgresql://user:pw@example.com/db'},{ADMIN_AUTH_PUBLISHABLE_KEY:'sb_secret_asdfghijklmnop'},{ADMIN_INVITE_URL:'http://localhost:4178/'},{ADMIN_PORT:'80'}]) assert.throws(()=>readLocalConfig({...base,...override}));
});
test('auth rejects other issuers and matching claims still require signature verification',async()=>{
  let calls=0;
  const expectedIssuer='http://127.0.0.1:54321/auth/v1';
  const makeToken=claims=>`e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.c2ln`;
  const client=bindAdminAuthIssuer({auth:{async getUser(){calls++;return {data:{user:null},error:{message:'signature_invalid'}};}}},'http://127.0.0.1:54321');
  for (const token of [makeToken({iss:'https://another-project.supabase.co/auth/v1',aud:'authenticated'}),makeToken({iss:expectedIssuer,aud:'anon'}),'invalid','e30.!.c2ln']) {
    const result=await client.auth.getUser(token);
    assert.equal(result.data.user,null);
    assert.ok(result.error);
  }
  assert.equal(calls,0,'other issuers must never reach the configured Auth service');
  const forged=await client.auth.getUser(makeToken({iss:expectedIssuer,aud:'authenticated'}));
  assert.equal(calls,1,'matching claims must be checked by the real Auth server');
  assert.equal(forged.data.user,null);
  assert.equal(forged.error.message,'signature_invalid');
});
test('runtime starts on loopback and rejects requests from unknown origin',async()=>{
  const {server,pool}=createLocalRuntime(readLocalConfig(base));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const response=await fetch(`http://127.0.0.1:${server.address().port}/companies`,{headers:{origin:'http://evil.example',authorization:'Bearer invalid'}});
    assert.equal(response.status,403);
  } finally {await new Promise(resolve=>server.close(resolve));await pool.end();}
});
