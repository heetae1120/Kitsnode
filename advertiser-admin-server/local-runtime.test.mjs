import test from 'node:test';
import assert from 'node:assert/strict';
import {readLocalConfig,createLocalRuntime} from './local-runtime.mjs';
const base={ADMIN_RUNTIME_MODE:'local',ADMIN_AUTH_URL:'http://127.0.0.1:54321',ADMIN_DATABASE_URL:'postgresql://local:local@127.0.0.1:54322/local',ADMIN_ALLOWED_ORIGIN:'http://127.0.0.1:4178',ADMIN_INVITE_URL:'http://127.0.0.1:4178/',ADMIN_AUTH_PUBLISHABLE_KEY:'sb_publishable_testkey123'};
test('local runtime rejects production, remote services and secret credentials',()=>{
  assert.equal(readLocalConfig(base).port,8787);
  for(const override of [{NODE_ENV:'production'},{ADMIN_AUTH_URL:'https://example.supabase.co'},{ADMIN_DATABASE_URL:'postgresql://user:pw@example.com/db'},{ADMIN_AUTH_PUBLISHABLE_KEY:'sb_secret_asdfghijklmnop'},{ADMIN_INVITE_URL:'http://localhost:4178/'},{ADMIN_PORT:'80'}]) assert.throws(()=>readLocalConfig({...base,...override}));
});
test('runtime starts on loopback and rejects requests from unknown origin',async()=>{
  const {server,pool}=createLocalRuntime(readLocalConfig(base));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const response=await fetch(`http://127.0.0.1:${server.address().port}/companies`,{headers:{origin:'http://evil.example',authorization:'Bearer invalid'}});
    assert.equal(response.status,403);
  } finally {await new Promise(resolve=>server.close(resolve));await pool.end();}
});
