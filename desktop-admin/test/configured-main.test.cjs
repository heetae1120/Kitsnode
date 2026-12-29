'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createConfiguredDesktopSession,createConfiguredRecoverySession,validateConfig}=require('../configured-main.cjs');
const {createSessionLifecycle}=require('../session-lifecycle.cjs');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222';
const config={serverOrigin:'https://api.example.invalid',requestOrigin:'https://admin.example.invalid',supabaseOrigin:'https://example.supabase.co',trustedProjectRef:'example',publishableKey:'sb_publishable_abcdefghij',trustedAdminActorId:actorId};
function fixture(t){const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-config-main-')),configPath=path.join(directory,'config.json'),userData=path.join(directory,'user');let held=false,requests=0,releases=0;fs.writeFileSync(configPath,JSON.stringify(config));const app={requestSingleInstanceLock(){requests++;if(held)return false;held=true;return true},releaseSingleInstanceLock(){held=false;releases++},getPath(name){assert.equal(name,'userData');assert.equal(held,true);return userData}};t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));return {directory,configPath,userData,app,get requests(){return requests},get releases(){return releases}};}

test('no explicit configuration retains shell without touching files, lease or network',()=>{
 assert.equal(createConfiguredDesktopSession({app:{getPath(){throw Error('must not read')}},transport:()=>{throw Error('must not fetch')}}),null);
});

test('Chrome source is explicit and consumes only its independent main-process secret',async t=>{
 const f=fixture(t),chrome='B'.repeat(42)+'A',legacy='A'.repeat(43);
 const keys=['KITS_ADMIN_RANK_COLLECTOR_SECRET','KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET'],previous=keys.map(k=>process.env[k]);
 t.after(()=>keys.forEach((k,i)=>{if(previous[i]===undefined)delete process.env[k];else process.env[k]=previous[i];}));
 fs.writeFileSync(f.configPath,JSON.stringify({...config,shoppingRankCollectorEnabled:true,rankObservationPublishingEnabled:true,rankCollectorSource:'chrome-existing-pc-v1'}));
 process.env.KITS_ADMIN_RANK_COLLECTOR_SECRET=legacy;process.env.KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET=chrome;
 const configured=createConfiguredDesktopSession({...f,transport:async()=>{throw Error('no network');}});
 assert.equal(configured.rankCollectorSource,'chrome-existing-pc-v1');
 assert.equal(configured.chromeRankEndpointFile,path.join(f.directory,'chrome-rank','endpoint.json'));
 assert.equal(await configured.getRankCollectorSecret('chrome-existing-pc-v1'),chrome);
 assert.equal(await configured.getRankCollectorSecret('desktop-isolated-pc-v1'),null);
 keys.forEach(k=>assert.equal(process.env[k],undefined));configured.journal.close();
 process.env.KITS_ADMIN_RANK_COLLECTOR_SECRET=legacy;
 assert.throws(()=>createConfiguredDesktopSession({...f,transport:async()=>null}),/invalid_administrator_configuration/);
 for(const value of ['automatic','chrome',null,{}])assert.throws(()=>validateConfig({...config,rankCollectorSource:value}),/invalid_administrator_configuration/);
 assert.equal(validateConfig({...config,shoppingRankCollectorEnabled:false,rankCollectorSource:'chrome-existing-pc-v1'}).shoppingRankCollectorEnabled,false);
});

test('program login identity is an optional immutable main-only mapping with the same trusted administrator',t=>{
 const administratorLogin={id:'kitsnode',email:'fixture@example.invalid'};
 const parsed=validateConfig({...config,administratorLogin});administratorLogin.email='foreign@example.invalid';
 assert.equal(parsed.administratorLogin.email,'fixture@example.invalid');assert.equal(Object.isFrozen(parsed.administratorLogin),true);
 for(const mapping of [null,{},[],{id:'kitsnode',email:'fixture@example.invalid',password:'forbidden'},{id:'kitsnode@example.invalid',email:'fixture@example.invalid'},{id:'kitsnode',email:'not-an-email'}])assert.throws(()=>validateConfig({...config,administratorLogin:mapping}),/invalid_administrator_configuration/);
 const f=fixture(t);fs.writeFileSync(f.configPath,JSON.stringify(parsed));let calls=0;
 const session=createConfiguredDesktopSession({...f,transport:()=>{calls++;throw Error('unexpected transport')}});
 assert.deepEqual(session.loginIdentity,parsed.administratorLogin);assert.equal(session.trustedAdminActorId,actorId);assert.equal(calls,0);session.journal.close();
});

test('configuration schema accepts public settings and rejects credentials, injected identity and unsafe origins',()=>{
 assert.deepEqual(validateConfig(config),config);
 for(const value of [true,false])assert.deepEqual(validateConfig({...config,performanceCollectionEnabled:value}),{...config,performanceCollectionEnabled:value});
 for(const value of ['true',1,null,{}])assert.throws(()=>validateConfig({...config,performanceCollectionEnabled:value}),/invalid_administrator_configuration/);
 for(const extra of [{password:'secret'},{apiKey:'secret'},{secretKey:'secret'},{username:'kitsnode'},{serverOrigin:'http://localhost'},{requestOrigin:'https://admin.example.invalid/path'},{supabaseOrigin:'https://other.supabase.co'},{trustedProjectRef:'other'},{trustedAdminActorId:'kitsnode'},{publishableKey:'sb_secret_abcdefghij'}])assert.throws(()=>validateConfig({...config,...extra}),/invalid_administrator_configuration/);
 assert.throws(()=>validateConfig({...config,publishableKey:undefined}),/invalid_administrator_configuration/);
 const pinned={...config,serverOrigin:'https://localhost:48765',serverCertificatePath:path.resolve('certificate.pem'),serverCertificateSha256:'a'.repeat(64)};assert.deepEqual(validateConfig(pinned),pinned);
 for(const bad of [{...pinned,serverOrigin:config.serverOrigin},{...pinned,serverCertificatePath:'relative.pem'},{...pinned,serverCertificateSha256:'bad'}])assert.throws(()=>validateConfig(bad),/invalid_administrator_configuration/);
 const {serverCertificateSha256,...incomplete}=pinned;assert.throws(()=>validateConfig(incomplete),/invalid_administrator_configuration/);
});

test('bootstrap acquires a single-instance lock before journal and performs zero network calls',t=>{
 const f=fixture(t);let calls=0;const configured=createConfiguredDesktopSession({...f,transport:async()=>{calls++;throw Error('must not fetch')}});
 assert.equal(f.requests,1);assert.equal(configured.serverOrigin,config.serverOrigin);assert.equal(configured.requestOrigin,config.requestOrigin);assert.equal(configured.journal.read(),null);assert.equal(configured.performanceCollectionEnabled,false);assert.equal(calls,0);
 assert.throws(()=>createConfiguredDesktopSession({...f,transport:async()=>null}),/administrator_instance_locked/);assert.equal(f.releases,0);configured.journal.close();assert.equal(f.releases,1);
});

test('missing relative oversized malformed or secret-bearing configuration cannot acquire a lease',t=>{
 const f=fixture(t);for(const [configPath,text] of [['relative.json',null],[f.configPath,'not-json'],[f.configPath,'x'.repeat(8193)],[f.configPath,JSON.stringify({...config,password:'secret'})]]){
  if(text!==null)fs.writeFileSync(configPath,text);assert.throws(()=>createConfiguredDesktopSession({app:f.app,configPath,transport:async()=>null}),/invalid_administrator_configuration/);
 }assert.equal(f.requests,0);
});

test('corrupt journal aborts configured startup and releases its process lock',t=>{
 const f=fixture(t);fs.mkdirSync(path.join(f.userData,'auth-state'),{recursive:true});fs.writeFileSync(path.join(f.userData,'auth-state','session-journal.json'),'broken');
 assert.throws(()=>createConfiguredDesktopSession({...f,transport:async()=>null}),/invalid_administrator_configuration/);assert.equal(f.requests,1);assert.equal(f.releases,1);
});

test('explicit bootstrap composes Auth with server proof and durable logout using synthetic transport only',async t=>{
 const f=fixture(t),calls=[];const token=['e30',Buffer.from(JSON.stringify({sub:actorId,session_id:sessionId,exp:Math.floor(Date.now()/1000)+3600,aud:'authenticated'})).toString('base64url'),'sig'].join('.');
 const configured=createConfiguredDesktopSession({...f,transport:async(url,init)=>{
  calls.push([url,init]);const record=JSON.parse(fs.readFileSync(path.join(f.userData,'auth-state','session-journal.json'),'utf8'));assert.notEqual(record.pending,null);
  if(url.includes('/token?'))return Response.json({access_token:token,refresh_token:'REFRESH-FIXTURE'});
  if(url.endsWith('/user'))return Response.json({id:actorId,email:'fixture@example.invalid',email_confirmed_at:'yes'});
  if(url.endsWith('/api/admin/session'))return Response.json({ok:true,actorId,sessionId,administratorActive:true,sessionActive:true});
  if(url.endsWith('/logout?scope=local'))return new Response(null,{status:204});throw Error('unexpected transport');
 }});
 const provider=configured.providerFactory({getCredentials:async()=>({email:'fixture@example.invalid',password:'PASSWORD-FIXTURE'})}),lifecycle=createSessionLifecycle({enabled:true,provider,journal:configured.journal});
 assert.equal((await lifecycle.login()).status,'authenticated');assert.equal(configured.journal.read().sessionId,sessionId);
 assert.equal(calls.filter(([url])=>url.endsWith('/api/admin/session')).length,1);
 assert.equal(calls.find(([url])=>url.endsWith('/api/admin/session'))[1].headers.origin,config.requestOrigin);
 const disk=fs.readFileSync(path.join(f.userData,'auth-state','session-journal.json'),'utf8');for(const secret of [token,'REFRESH-FIXTURE','PASSWORD-FIXTURE'])assert.equal(disk.includes(secret),false);
 assert.deepEqual(await lifecycle.shutdown(),{status:'signed_out',revocation:'confirmed'});assert.equal(configured.journal.read(),null);configured.journal.close();
});

test('configured startup never guesses recovery for an unresolved previous issuance',async t=>{
 const f=fixture(t);let calls=0;const first=createConfiguredDesktopSession({...f,transport:async()=>{calls++;throw Error('must not fetch')}});first.journal.begin({kind:'login',actorId:null,sessionId:null});first.journal.close();
 const second=createConfiguredDesktopSession({...f,transport:async()=>{calls++;throw Error('must not fetch')}}),lifecycle=createSessionLifecycle({enabled:true,provider:second.providerFactory({getCredentials:async()=>{throw Error('must not prompt')}}),journal:second.journal});
 assert.deepEqual(await lifecycle.login(),{status:'unavailable'});assert.deepEqual(await lifecycle.resolveRevocation(),{status:'unavailable'});assert.equal(calls,0);assert.notEqual(second.journal.read(),null);second.journal.close();
});

test('bounded startup/shutdown evidence records no credentials or identities',t=>{
 const f=fixture(t),configured=createConfiguredDesktopSession({...f,transport:async()=>{throw Error('must not fetch')}});
 const filename=path.join(f.userData,'auth-state','session-diagnostics.json');
 assert.equal(JSON.parse(fs.readFileSync(filename,'utf8'))[0].recovery,'not_required');
 for(let i=0;i<80;i++)assert.equal(configured.recordShutdown({event:'session_shutdown',revocation:'confirmed',token:'PRIVATE',actorId}),true);
 const raw=fs.readFileSync(filename,'utf8'),records=JSON.parse(raw);assert.equal(records.length,64);assert.equal(records.at(-1).event,'shutdown');assert.equal(records.at(-1).revocation,'confirmed');assert.equal(raw.includes('PRIVATE'),false);assert.equal(raw.includes(actorId),false);
 assert.equal(configured.recordShutdown({event:'logout_attempt',attempt:1,outcome:'http',status:401,token:'PRIVATE',actorId}),true);
 assert.equal(configured.recordShutdown({event:'absence_check',absent:false,sessionId}),true);
 assert.equal(configured.recordShutdown({event:'session_shutdown',revocation:'unconfirmed',reason:'deadline'}),true);
 const tail=JSON.parse(fs.readFileSync(filename,'utf8')).slice(-3).map(({at,...entry})=>entry);
 assert.deepEqual(tail,[
  {event:'logout_attempt',attempt:1,outcome:'http',status:401},
  {event:'absence_check',result:'not_confirmed'},
  {event:'shutdown',revocation:'unconfirmed',reason:'deadline'}
 ]);
 configured.journal.close();
});

test('optional pinned loopback configuration composes local TLS proof with public Auth transport',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const f=fixture(t),{generateLocalCertificate}=require('./local-certificate-fixture.cjs'),certificate=generateLocalCertificate(f.directory),{createAutobidNodeServer}=await import('../../keyword-api/src/autobid-node-server.mjs');let localProofs=0,publicCalls=0;
 const token=['e30',Buffer.from(JSON.stringify({sub:actorId,session_id:sessionId,exp:Math.floor(Date.now()/1000)+3600,aud:'authenticated'})).toString('base64url'),'sig'].join('.');
 const server=createAutobidNodeServer({publicOrigin:'https://localhost',tls:{cert:certificate.cert,key:certificate.key},handle:async request=>{assert.equal(new URL(request.url).pathname,'/api/admin/session');assert.equal(request.headers.get('authorization'),`Bearer ${token}`);localProofs++;return Response.json({ok:true,actorId,sessionId,administratorActive:true,sessionActive:true})}}),port=await server.listen();t.after(()=>server.close());
 fs.writeFileSync(f.configPath,JSON.stringify({...config,serverOrigin:`https://localhost:${port}`,serverCertificatePath:certificate.certificatePath,serverCertificateSha256:certificate.fingerprint}));
 const configured=createConfiguredDesktopSession({...f,transport:async url=>{assert.equal(new URL(url).origin,config.supabaseOrigin);publicCalls++;if(url.includes('/token?'))return Response.json({access_token:token,refresh_token:'REFRESH-FIXTURE'});if(url.endsWith('/user'))return Response.json({id:actorId,email:'fixture@example.invalid',email_confirmed_at:'yes'});return new Response(null,{status:204})}});
 const lifecycle=createSessionLifecycle({enabled:true,journal:configured.journal,provider:configured.providerFactory({getCredentials:async()=>({email:'fixture@example.invalid',password:'PASSWORD-FIXTURE'})})});assert.equal((await lifecycle.login()).status,'authenticated');assert.equal(localProofs,1);assert.equal(publicCalls,2);assert.deepEqual(await lifecycle.shutdown(),{status:'signed_out',revocation:'confirmed'});configured.journal.close();
});


test('recovery bootstrap requires ordinary identity/lease but no rank publishing credential or Auth client',t=>{
 const f=fixture(t);fs.writeFileSync(f.configPath,JSON.stringify({...config,shoppingRankCollectorEnabled:true,rankObservationPublishingEnabled:true,rankCollectorSource:'chrome-existing-pc-v1'}));
 const configured=createConfiguredRecoverySession(f);assert.deepEqual(Object.keys(configured).sort(),['journal','trustedAdminActorId']);assert.equal(configured.trustedAdminActorId,actorId);assert.equal(f.requests,1);
 const id=configured.journal.begin({kind:'login',actorId:null,sessionId:null});configured.journal.identify(id,{actorId,sessionId});assert.equal(configured.journal.read().kind,'active');
 assert.throws(()=>createConfiguredRecoverySession(f),/administrator_instance_locked/);configured.journal.close();assert.equal(f.releases,1);
 fs.writeFileSync(f.configPath,JSON.stringify({...config,password:'forbidden'}));assert.throws(()=>createConfiguredRecoverySession(f),/invalid_administrator_configuration/);assert.equal(f.requests,2,'invalid configuration cannot acquire the lease');
});

test('absence child is read-only, identity bound, deduplicated and does not inherit credentials',async()=>{
 const {EventEmitter}=require('node:events'),{createSessionAbsenceProof}=require('../configured-main.cjs');
 for(const mode of ['absent','foreign','extra','failed','malformed']){
  let calls=0,captured;const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.kill=()=>{};
  const actor='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222';
  const proof=createSessionAbsenceProof({configPath:path.resolve('client.json'),trustedAdminActorId:actor,executable:path.resolve('release/desktop/KitsnodeAdmin.exe'),spawnChild:(...args)=>{calls++;captured=args;return child;}});
  assert.equal(await proof({actorId:session,sessionId:session}),false);
  const pending=proof({actorId:actor,sessionId:session}),same=proof({actorId:actor,sessionId:session});assert.equal(pending,same);
  assert.equal(captured[2].windowsHide,true);assert.equal(Object.keys(captured[2].env).some(k=>k.startsWith('KITS_')),false);assert.ok(captured[1].includes('-NonInteractive'));assert.ok(captured[1].some(x=>x.endsWith('confirm-journal-session-windows.ps1')));
  child.stdout.emit('data',Buffer.from(mode==='malformed'?'PRIVATE':JSON.stringify({absent:true,actorId:actor,sessionId:mode==='foreign'?actor:session,...(mode==='extra'?{token:'PRIVATE'}:{})})));child.emit('close',mode==='failed'?1:0);
  assert.equal(await pending,mode==='absent');assert.equal(await proof({actorId:actor,sessionId:session}),false);assert.equal(calls,1);
 }
});
