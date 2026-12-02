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

test('only exact catalog and report POST omit automatic deadlines while other route deadlines remain',{skip:process.platform!=='win32'},async t=>{
 const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream'),https=require('node:https');
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-collection-timeout-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const certificate=generateLocalCertificate(directory),deadlines=[],socketDeadlines=[];
 t.mock.method(AbortSignal,'timeout',value=>{deadlines.push(value);return new AbortController().signal;});
 t.mock.method(https,'request',(_url,options,callback)=>{
  assert.equal(options.signal instanceof AbortSignal,!(['/api/admin/catalog','/api/admin/performance-report'].includes(_url.pathname)&&_url.search===''&&options.method==='POST'));const request=new EventEmitter();
  request.setTimeout=ms=>socketDeadlines.push(ms);request.end=()=>{const response=new PassThrough();response.statusCode=200;response.statusMessage='OK';response.headers={'content-type':'application/json'};callback(response);response.end('{}');};return request;
 });
 const local='https://localhost:48765',transport=createConfiguredTransport({serverOrigin:local,supabaseOrigin,serverCertificatePath:certificate.certificatePath,serverCertificateSha256:certificate.fingerprint,publicTransport:async()=>{throw Error('must not use public transport');}});
 for(const [pathname,method]of [['/api/admin/performance-collection','POST'],['/api/admin/performance-collection?alias=1','POST'],['/api/admin/performance-collection/','POST'],['/api/admin/performance-collection','GET'],['/api/admin/performance-report','POST'],['/api/admin/catalog','POST'],['/api/admin/catalog?alias=1','POST'],['/api/admin/catalog/','POST'],['/api/admin/catalog','GET'],['/api/autobid-product-drafts','POST']])assert.deepEqual(await(await transport(local+pathname,{method})).json(),{});
 assert.deepEqual(deadlines,[60000,10000,10000,10000,10000,10000,10000,10000]);assert.deepEqual(socketDeadlines,deadlines);
});

test('catalog bridge survives an eleven-second local TLS response and still discards a logged-out result',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const {installProductDataBridge}=require('../product-data-bridge.cjs');
 const {createAutobidNodeServer}=await import('../../keyword-api/src/autobid-node-server.mjs');
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-slow-catalog-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const certificate=generateLocalCertificate(directory),actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333';
 const item={id:'nad-slow',name:'합성 상품',status:'ELIGIBLE',useGroupBid:false,individualBid:600,groupBid:null,effectiveBid:600};let received=0,secondArrived;
 const bothReceived=new Promise(resolve=>secondArrived=resolve);
 const server=createAutobidNodeServer({publicOrigin:'https://localhost',tls:{cert:certificate.cert,key:certificate.key},handle:async request=>{
  assert.equal(new URL(request.url).pathname,'/api/admin/catalog');assert.equal(request.method,'POST');assert.equal((await request.json()).action,'products');if(++received===2)secondArrived();
  await new Promise(resolve=>setTimeout(resolve,11000));return Response.json({ok:true,items:[item],complete:'unknown'});
 }}),port=await server.listen();t.after(()=>server.close());
 const serverOrigin=`https://localhost:${port}`,transport=createConfiguredTransport({serverOrigin,supabaseOrigin,serverCertificatePath:certificate.certificatePath,serverCertificateSha256:certificate.fingerprint,publicTransport:async()=>{throw Error('must not use public transport')}});
 const handlers=new Map(),mainFrame={url:'kitsadmin://ui/index.html'},webContents={mainFrame,isDestroyed:()=>false};
 const dispose=installProductDataBridge({enabled:true,ipcMain:{handle:(key,handler)=>handlers.set(key,handler),removeHandler:key=>handlers.delete(key)},webContents,getSession:()=>({actorId,sessionId,token:'SYNTHETIC'}),subscribeSession:()=>()=>{},serverOrigin,requestOrigin:serverOrigin,transport});t.after(dispose);
 const event={sender:webContents,senderFrame:mainFrame},input={action:'products',connectionId,campaignId:'cmp-slow',groupId:'grp-slow'},start=performance.now();
 const ready=handlers.get('admin-catalog:read')(event,input);
 // Invalidate only the second bridge instance so both late-result handling and
 // successful eleven-second completion are exercised without another delay.
 let staleNotify;const staleHandlers=new Map();
 const staleDispose=installProductDataBridge({enabled:true,ipcMain:{handle:(key,handler)=>staleHandlers.set(key,handler),removeHandler:key=>staleHandlers.delete(key)},webContents,getSession:()=>({actorId,sessionId,token:'SYNTHETIC'}),subscribeSession:callback=>{staleNotify=callback;return()=>{}},serverOrigin,requestOrigin:serverOrigin,transport});t.after(staleDispose);
 const invalidated=staleHandlers.get('admin-catalog:read')(event,input);await bothReceived;staleNotify();
 assert.deepEqual(await invalidated,{status:'unavailable'});assert.ok(performance.now()-start<10000);
 assert.equal((await ready).status,'ready');assert.ok(performance.now()-start>=10000);assert.equal(received,2);
 const controller=new AbortController(),cancelled=transport(serverOrigin+'/api/admin/catalog',{method:'POST',body:JSON.stringify(input),signal:controller.signal});controller.abort();await assert.rejects(cancelled,/transport_unavailable/);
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
