import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {createSupervisionDocumentsHttp} from './autobid-supervision-documents.mjs';
import {createAutobidNodeServer} from './autobid-node-server.mjs';
test('supervision API binds origin, session and advertiser scope; rejects extra actions and session change',async()=>{
 const origin='https://ui.invalid',actor={id:randomUUID(),sessionId:randomUUID(),expiresAtMs:Date.now()+60000},connectionId=randomUUID();let current=actor,calls=0,change=false;
 const handler=createSupervisionDocumentsHttp({origin,verifySession:async()=>current,verifyOperator:async()=>true,allowRequest:async()=>true,store:{call:async({input,actor:a})=>{calls++;assert.equal(input.connectionId,connectionId);assert.equal(a.id,actor.id);if(change)current={...actor,sessionId:randomUUID()};return {ok:true,generation:randomUUID(),items:[]};}}});
 const req=(body,extra={})=>new Request('https://server.invalid/api/autobid-supervision-documents',{method:'POST',headers:{origin,authorization:'Bearer synthetic.token','content-type':'application/json',...extra},body:JSON.stringify(body)});
 const body={action:'list',connectionId};assert.equal((await handler(req(body))).status,200);
 assert.equal((await handler(req(body,{origin:'https://foreign.invalid'}))).status,403);
 assert.equal((await handler(req({...body,action:'delete'}))).status,400);assert.equal(calls,1);
 change=true;assert.equal((await handler(req(body))).status,401);
});
test('loopback adapter accepts bounded report payloads while retaining existing small limits elsewhere',async t=>{
 const server=createAutobidNodeServer({publicOrigin:'https://test.invalid',handle:async req=>new Response(JSON.stringify({bytes:(await req.text()).length}))});const port=await server.listen();t.after(()=>server.close());
 const call=route=>fetch('http://127.0.0.1:'+port+route,{method:'POST',body:'x'.repeat(20000)});
 assert.equal((await call('/api/autobid-supervision-documents')).status,200);assert.equal((await call('/api/autobid-advertising-profiles')).status,413);
});
