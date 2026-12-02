import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import path from 'node:path';
import os from 'node:os';
import {mkdtemp,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createLoopbackAdminHealthProbe} from './autobid-supervisor-health.mjs';
const {generateLocalCertificate}=createRequire(import.meta.url)('../../desktop-admin/test/local-certificate-fixture.cjs');
test('health probe rejects non-loopback and unpinned endpoints without opening any transport',()=>{
 let calls=0;for(const origin of ['https://outside.example','http://127.0.0.1:8790','https://127.0.0.1:8790/path'])assert.throws(()=>createLoopbackAdminHealthProbe({origin,certificatePath:path.join(os.tmpdir(),'unused.pem'),certificateSha256:'a'.repeat(64),request:()=>calls++}),/supervisor_health_unavailable/);assert.equal(calls,0);
});
test('actual pinned loopback TLS probe sends only exact credential-free GET and rejects other bodies',{skip:process.platform!=='win32',timeout:15000},async t=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),'kits-supervisor-health-'));t.after(async()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-supervisor-health-/);await rm(directory,{recursive:true,force:true});});
 const cert=generateLocalCertificate(directory);let mode='valid',requests=0;
 const server=https.createServer({cert:cert.cert,key:cert.key},(request,response)=>{requests++;assert.equal(request.method,'GET');assert.equal(request.url,'/internal/admin-health');assert.equal(request.headers.authorization,undefined);assert.equal(request.headers.cookie,undefined);assert.equal(request.headers['x-api-key'],undefined);response.setHeader('content-type','application/json');response.end(JSON.stringify(mode==='valid'?{ok:true,mode:'configuration_only',executionEnabled:false}:mode==='unsafe'?{ok:true,mode:'configuration_only',executionEnabled:true}:{ok:true,mode:'configuration_only',executionEnabled:false,extra:'DO-NOT-LOG'}));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));const origin=`https://127.0.0.1:${server.address().port}`;
 const probe=createLoopbackAdminHealthProbe({origin,certificatePath:cert.certificatePath,certificateSha256:cert.fingerprint});assert.deepEqual(await probe(),{ok:true,mode:'configuration_only',executionEnabled:false});
 for(mode of ['unsafe','extra'])await assert.rejects(probe(),error=>error.message==='supervisor_health_unavailable');assert.equal(requests,3);
 const wrong=createLoopbackAdminHealthProbe({origin,certificatePath:cert.certificatePath,certificateSha256:'a'.repeat(64)});await assert.rejects(wrong(),/supervisor_health_unavailable/);assert.equal(requests,3);
 mode='unsafe';const workerProbe=createLoopbackAdminHealthProbe({origin,certificatePath:cert.certificatePath,certificateSha256:cert.fingerprint,expectedExecutionEnabled:true});assert.deepEqual(await workerProbe(),{ok:true,mode:'configuration_only',executionEnabled:true});await assert.rejects(probe(),/supervisor_health_unavailable/);mode='valid';await assert.rejects(workerProbe(),/supervisor_health_unavailable/);
 await new Promise(resolve=>server.close(resolve));assert.deepEqual(await probe(),{status:'absent'});
});
test('a pinned certificate for the wrong hostname is rejected before any health request',{skip:process.platform!=='win32',timeout:15000},async t=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),'kits-supervisor-wrong-host-'));t.after(async()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-supervisor-wrong-host-/);await rm(directory,{recursive:true,force:true});});
 const cert=generateLocalCertificate(directory,{dnsName:'wrong.example',includeIp:false});let requests=0;
 const server=https.createServer({cert:cert.cert,key:cert.key},(_request,response)=>{requests++;response.end('{}');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const probe=createLoopbackAdminHealthProbe({origin:`https://127.0.0.1:${server.address().port}`,certificatePath:cert.certificatePath,certificateSha256:cert.fingerprint});
 await assert.rejects(probe(),/supervisor_health_unavailable/);assert.equal(requests,0);
});
