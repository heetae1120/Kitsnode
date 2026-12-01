'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAdminSessionClient}=require('../admin-session-client.cjs');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222';
const input={actorId,sessionId,accessToken:'issued.token'};
const result={ok:true,actorId,sessionId,administratorActive:true,sessionActive:true};
const config={enabled:true,serverOrigin:'https://server.example',requestOrigin:'https://admin.example'};
test('disabled verifier and missing transport cannot silently enable live calls',async()=>{
  assert.equal(await createAdminSessionClient()(input),null);
  for(const extra of [{},{serverOrigin:'http://localhost'},{requestOrigin:'https://admin.example/path'}]) assert.throws(()=>createAdminSessionClient({...config,...extra}),/invalid_configuration/);
});
test('client sends only issued access token and rejects extra identity fields',async()=>{
  let calls=0;const verify=createAdminSessionClient({...config,transport:async(url,init)=>{calls++;assert.equal(url,'https://server.example/api/admin/session');assert.equal(init.body,'{}');assert.equal(init.redirect,'error');assert.equal(init.headers.authorization,'Bearer issued.token');return Response.json(result);}});
  assert.deepEqual(await verify(input),result);assert.equal(await verify({...input,username:'kitsnode'}),null);assert.equal(calls,1);
});
test('wrong session, inactive admin, oversized response and server errors fail closed',async()=>{
  for(const response of [Response.json({...result,sessionId:actorId}),Response.json({...result,administratorActive:false}),Response.json({...result,token:'secret'}),new Response('x'.repeat(2049)),new Response(null,{status:503})]) {
    const verify=createAdminSessionClient({...config,transport:async()=>response});assert.equal(await verify(input),null);
  }
});
