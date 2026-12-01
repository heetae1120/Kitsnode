'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createConfiguredTransport}=require('../configured-transport.cjs'),{generateLocalCertificate}=require('./local-certificate-fixture.cjs');
const supabaseOrigin='https://example.supabase.co',externalOrigin='https://api.example.invalid';
test('public HTTPS routes only exact trusted origins and forbids redirects and credential-bearing URLs',async()=>{
 const calls=[],transport=createConfiguredTransport({serverOrigin:externalOrigin,supabaseOrigin,publicTransport:async(url,init)=>{calls.push([url,init]);return Response.json({ok:true})}});
 for(const origin of [externalOrigin,supabaseOrigin])assert.equal((await transport(origin+'/test',{method:'POST',body:'{}',headers:{authorization:'Bearer FIXTURE'}})).status,200);
 for(const url of ['http://api.example.invalid/test','https://other.invalid/test','https://user@api.example.invalid/test',externalOrigin+'/test#fragment'])await assert.rejects(transport(url,{method:'POST'}),/transport_unavailable/);
 await assert.rejects(transport(externalOrigin,{headers:{host:'other.invalid'}}),/transport_unavailable/);assert.equal(calls.length,2);assert.equal(calls.every(([,init])=>init.redirect==='error'&&init.credentials==='omit'),true);
});
test('local pin configuration requires both fields, loopback target and valid SHA256 certificate',()=>{
 const options={serverOrigin:externalOrigin,supabaseOrigin,publicTransport:async()=>null};
 for(const extra of [{serverCertificatePath:'relative.pem',serverCertificateSha256:'a'.repeat(64)},{serverCertificatePath:path.resolve('missing.pem')},{serverCertificateSha256:'a'.repeat(64)},{serverCertificatePath:path.resolve('missing.pem'),serverCertificateSha256:'bad'}])assert.throws(()=>createConfiguredTransport({...options,...extra}),/invalid_transport_configuration/);
});

test('only exact collection POST receives the longer bounded local TLS deadline',{skip:process.platform!=='win32'},async t=>{
 const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream'),https=require('node:https');
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-collection-timeout-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const certificate=generateLocalCertificate(directory),deadlines=[],socketDeadlines=[];
 t.mock.method(AbortSignal,'timeout',value=>{deadlines.push(value);return new AbortController().signal;});
 t.mock.method(https,'request',(_url,options,callback)=>{
  assert.ok(options.signal instanceof AbortSignal);const request=new EventEmitter();
  request.setTimeout=ms=>socketDeadlines.push(ms);request.end=()=>{const response=new PassThrough();response.statusCode=200;response.statusMessage='OK';response.headers={'content-type':'application/json'};callback(response);response.end('{}');};return request;
 });
 const local='https://localhost:48765',transport=createConfiguredTransport({serverOrigin:local,supabaseOrigin,serverCertificatePath:certificate.certificatePath,serverCertificateSha256:certificate.fingerprint,publicTransport:async()=>{throw Error('must not use public transport');}});
 for(const [pathname,method]of [['/api/admin/performance-collection','POST'],['/api/admin/performance-collection?alias=1','POST'],['/api/admin/performance-collection/','POST'],['/api/admin/performance-collection','GET'],['/api/admin/performance-report','POST']])assert.deepEqual(await(await transport(local+pathname,{method})).json(),{});
 assert.deepEqual(deadlines,[60000,10000,10000,10000,40000]);assert.deepEqual(socketDeadlines,deadlines);
});
test('pinned local HTTPS uses real chain and hostname verification without changing public TLS',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const {createAutobidNodeServer}=await import('../../keyword-api/src/autobid-node-server.mjs'),directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-local-tls-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const certificate=generateLocalCertificate(directory);let handled=0,publicCalls=0;
 const server=createAutobidNodeServer({publicOrigin:'https://localhost',tls:{cert:certificate.cert,key:certificate.key},handle:async request=>{handled++;const endpoint=new URL(request.url).pathname;if(endpoint==='/redirect')return new Response(null,{status:302,headers:{location:supabaseOrigin+'/steal'}});if(endpoint==='/conflict')return Response.json({ok:false,reason:'version_conflict'},{status:409});if(endpoint==='/empty')return new Response(null,{status:204});return Response.json(await request.json());}}),port=await server.listen();t.after(()=>server.close());
 const serverOrigin=`https://localhost:${port}`,options={serverOrigin,supabaseOrigin,serverCertificatePath:certificate.certificatePath,serverCertificateSha256:certificate.fingerprint,publicTransport:async()=>{publicCalls++;return Response.json({publicTls:true})}},transport=createConfiguredTransport(options);
 assert.deepEqual(await (await transport(serverOrigin+'/read',{method:'POST',body:'{"ok":true}'})).json(),{ok:true});
 assert.equal((await transport(serverOrigin+'/conflict',{method:'POST',body:'{}'})).status,409);assert.equal((await transport(serverOrigin+'/empty',{method:'POST',body:'{}'})).status,204);
 await assert.rejects(transport(serverOrigin+'/redirect',{method:'POST',body:'{}'}),/transport_unavailable/);assert.equal(publicCalls,0);
 assert.deepEqual(await (await transport(supabaseOrigin+'/auth/v1/user',{method:'GET'})).json(),{publicTls:true});assert.equal(publicCalls,1);
 assert.throws(()=>createConfiguredTransport({...options,serverCertificateSha256:'0'.repeat(64)}),/invalid_transport_configuration/);
 await assert.rejects(fetch(`https://127.0.0.1:${port}/read`,{method:'POST',body:'{}'})); // Public trust still rejects this test CA.
 const ipTransport=createConfiguredTransport({...options,serverOrigin:`https://127.0.0.1:${port}`});assert.equal((await ipTransport(`https://127.0.0.1:${port}/read`,{method:'POST',body:'{}'})).status,200);
 const controller=new AbortController();controller.abort();await assert.rejects(transport(serverOrigin+'/read',{method:'POST',body:'{}',signal:controller.signal}),/transport_unavailable/);assert.equal(handled,5);
});
test('a pinned but wrong-host certificate is rejected by normal TLS verification',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const {createAutobidNodeServer}=await import('../../keyword-api/src/autobid-node-server.mjs'),directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-wrong-host-tls-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const certificate=generateLocalCertificate(directory,{dnsName:'different.invalid',includeIp:false});let handled=0;
 const server=createAutobidNodeServer({publicOrigin:'https://localhost',tls:{cert:certificate.cert,key:certificate.key},handle:async()=>{handled++;return Response.json({ok:true})}}),port=await server.listen();t.after(()=>server.close());const serverOrigin=`https://localhost:${port}`,transport=createConfiguredTransport({serverOrigin,supabaseOrigin,serverCertificatePath:certificate.certificatePath,serverCertificateSha256:certificate.fingerprint,publicTransport:async()=>{throw Error('must not fall back')}});
 await assert.rejects(transport(serverOrigin+'/read',{method:'POST',body:'{}'}),/transport_unavailable/);assert.equal(handled,0);
});
