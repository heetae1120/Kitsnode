'use strict';
const test=require('node:test'),assert=require('node:assert/strict');const {createSupabaseAuthProvider}=require('../supabase-auth-provider.cjs');
const actor='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222';
const jwt=(sub=actor,sid=session,exp=5000)=>['e30',Buffer.from(JSON.stringify({sub,session_id:sid,exp,aud:'authenticated'})).toString('base64url'),'sig'].join('.');
const origin='https://example.supabase.co',publishableKey='sb_publishable_abcdefghij';
test('refresh denial accepts matching legacy numeric codes and rejects contradictory denial identities',async()=>{
 for(const [http,denial,known] of [[400,{code:400,error_code:'refresh_token_not_found',msg:'denied'},true],[401,{code:401,error_code:'session_not_found'},true],[403,{error_code:'invalid_refresh_token'},true],[400,{code:401,error_code:'refresh_token_not_found'},false],[400,{code:'session_not_found',error_code:'refresh_token_not_found'},false],[400,{code:'unexpected',error_code:'refresh_token_not_found'},false]]){
  const f=fixture({transport:async url=>{if(url.endsWith('grant_type=password'))return Response.json({access_token:jwt(),refresh_token:'refresh.one'});if(url.endsWith('/user'))return Response.json({id:actor,email:'test@example.com',email_confirmed_at:'yes'});if(url.endsWith('grant_type=refresh_token'))return Response.json(denial,{status:http});return new Response(null,{status:204});}});
  const before=await f.provider.signIn();await assert.rejects(f.provider.renew(before));assert.equal(await f.provider.revoke(before),true);assert.equal(f.provider.confirmRenewalRevoked(before),known);
  if(known)assert.equal((await f.provider.signIn()).actorId,actor);else await assert.rejects(f.provider.signIn());
 }
});
test('only an explicit refresh denial plus exact confirmed local revoke releases the login journal',async()=>{
 const {createSessionLifecycle}=require('../session-lifecycle.cjs');
 for(const mode of ['denied','network','server','malformed','revoke_failed','foreign']){
  let refreshes=0,logins=0,pending=null;const operationId='33333333-3333-4333-8333-333333333333';
  const f=fixture({transport:async url=>{if(url.endsWith('grant_type=password')){logins++;return Response.json({access_token:jwt(),refresh_token:'refresh.one'});}if(url.endsWith('/user'))return Response.json({id:actor,email:'test@example.com',email_confirmed_at:'yes'});if(url.endsWith('grant_type=refresh_token')){refreshes++;if(mode==='network')throw Error('PRIVATE');if(mode==='server')return new Response(null,{status:503});if(mode==='malformed')return Response.json({access_token:jwt()});return Response.json({code:'refresh_token_not_found',message:'PRIVATE'},{status:400});}return new Response(null,{status:mode==='revoke_failed'?403:204});}});
  const provider=mode==='foreign'?{...f.provider,revoke:s=>f.provider.revoke({...s,sessionId:operationId})}:f.provider;
  const journal={read:()=>pending,begin:x=>{pending={operationId,...x};return operationId;},identify:(id,s)=>{pending={...pending,...s,kind:'active'};},clear:id=>{assert.equal(id,pending.operationId);pending=null;}};
  const lifecycle=createSessionLifecycle({enabled:true,provider,journal,now:()=>1000});assert.equal((await lifecycle.login()).status,'authenticated');assert.equal((await lifecycle.refresh()).status,'unavailable');assert.equal(refreshes,1);
  if(mode==='denied'){assert.equal(pending,null);assert.equal(lifecycle.recoveryStatus().status,'not_required');assert.equal((await lifecycle.login()).status,'authenticated');assert.equal(logins,2);}
  else{assert.equal(pending.kind,'refresh');assert.equal(lifecycle.recoveryStatus().reason,'session_confirmation_required');assert.equal((await lifecycle.login()).status,'unavailable');assert.equal(logins,1);}
 }
});
function fixture(extra={}){const calls=[];let token=jwt(),refresh='refresh.one';const transport=async(url,opts)=>{calls.push({url,opts});if(url.endsWith('grant_type=password'))return Response.json({access_token:token,refresh_token:refresh});if(url.endsWith('grant_type=refresh_token')){refresh='refresh.two';token=jwt(actor,session,6000);return Response.json({access_token:token,refresh_token:refresh})}if(url.endsWith('/auth/v1/user'))return Response.json({id:actor,email:'test@example.com',email_confirmed_at:'2026-01-01T00:00:00Z'});if(url.endsWith('/auth/v1/logout?scope=local'))return new Response(null,{status:204});throw Error('unexpected request')};return {calls,provider:createSupabaseAuthProvider({enabled:true,origin,trustedProjectRef:'example',trustedAdminActorId:actor,verifyAdminSession:async ({actorId,sessionId})=>({ok:true,actorId,sessionId,administratorActive:true,sessionActive:true}),publishableKey,getCredentials:async()=>({email:'test@example.com',password:'PASSWORD-FIXTURE'}),transport,now:()=>1000,...extra})}}
test('disabled by default and rejects unsafe URLs or secret key configuration',async()=>{const off=createSupabaseAuthProvider();await assert.rejects(off.signIn(),/disabled/);for(const bad of [{origin:'http://example.supabase.co'},{origin:'https://example.supabase.co.evil.invalid'},{origin:'https://user@example.supabase.co'},{publishableKey:'sb_secret_abcdefghijkl'},{publishableKey:'eyJ.service.role'}])assert.throws(()=>fixture(bad),/invalid_configuration/)});
test('password, verified user, refresh and explicit local logout use only fixed Auth endpoints',async()=>{const f=fixture(),s=await f.provider.signIn();assert.equal(s.actorId,actor);assert.equal(s.sessionId,session);assert.equal(s.expiresAtMs,5000000);assert.equal('refresh' in s,false);const next=await f.provider.renew(s);assert.equal(next.sessionId,session);assert.equal(next.expiresAtMs,6000000);assert.equal(await f.provider.revoke(next),true);
 assert.deepEqual(f.calls.map(x=>new URL(x.url).pathname+new URL(x.url).search),['/auth/v1/token?grant_type=password','/auth/v1/user','/auth/v1/token?grant_type=refresh_token','/auth/v1/user','/auth/v1/logout?scope=local']);assert.equal(JSON.parse(f.calls[0].opts.body).email,'test@example.com');assert.equal(JSON.parse(f.calls[2].opts.body).refresh_token,'refresh.one');assert.equal(f.calls[4].opts.headers.authorization,`Bearer ${next.token}`);for(const c of f.calls){assert.equal(c.opts.redirect,'error');assert.equal(c.opts.credentials,'omit');assert.equal(c.opts.headers.apikey,publishableKey)}});
test('unverified or mismatched user cannot authenticate and issued token is revoked locally',async()=>{const calls=[];const f=fixture({transport:async(url,opts)=>{calls.push({url,opts});if(url.endsWith('grant_type=password'))return Response.json({access_token:jwt(),refresh_token:'refresh.one'});if(url.endsWith('/user'))return Response.json({id:'33333333-3333-4333-8333-333333333333',email:'test@example.com',email_confirmed_at:'yes'});return new Response(null,{status:204})}});await assert.rejects(f.provider.signIn(),e=>e.message==='auth_unavailable');assert.ok(calls.some(c=>c.url.endsWith('/logout?scope=local')))});
test('missing refresh token revokes an issued access token and never leaks provider errors',async()=>{const calls=[];const f=fixture({transport:async(url,opts)=>{calls.push(url);if(url.endsWith('grant_type=password'))return Response.json({access_token:jwt()});return new Response(null,{status:204})}});await assert.rejects(f.provider.signIn(),e=>e.message==='auth_unavailable');assert.ok(calls.some(u=>u.endsWith('/logout?scope=local')))});
test('refresh failure does not retry, and bounded local revoke failure remains explicitly unconfirmed',async()=>{let calls=0,refreshes=0,revocations=0;const f=fixture({transport:async url=>{calls++;if(url.endsWith('grant_type=password'))return Response.json({access_token:jwt(),refresh_token:'refresh.one'});if(url.endsWith('/user'))return Response.json({id:actor,email:'test@example.com',email_confirmed_at:'yes'});if(url.endsWith('grant_type=refresh_token')){refreshes++;throw Error('secret remote response')}revocations++;return new Response(null,{status:500})}});const s=await f.provider.signIn();await assert.rejects(f.provider.renew(s),e=>e.message==='auth_unavailable');assert.equal(await f.provider.revoke(s),false);assert.equal(calls,5);assert.equal(refreshes,1);assert.equal(revocations,2)});
test('logout during refresh prevents reactivation and revokes late new token',async()=>{let release,entered;const wait=new Promise(r=>release=r),started=new Promise(r=>entered=r),logouts=[];const f=fixture({transport:async(url,opts)=>{if(url.endsWith('grant_type=password'))return Response.json({access_token:jwt(),refresh_token:'refresh.one'});if(url.endsWith('/user'))return Response.json({id:actor,email:'test@example.com',email_confirmed_at:'yes'});if(url.endsWith('grant_type=refresh_token')){entered();await wait;return Response.json({access_token:jwt(actor,session,6000),refresh_token:'refresh.two'})}if(url.endsWith('/logout?scope=local')){logouts.push(opts.headers.authorization);return new Response(null,{status:204})}throw Error('unexpected')}});const s=await f.provider.signIn();const pending=f.provider.renew(s);await started;assert.equal(await f.provider.revoke(s),true);release();await assert.rejects(pending,/auth_unavailable/);assert.equal(logouts.length,2);await assert.rejects(f.provider.renew(s),/auth_unavailable/)});
test('session lifecycle keeps refresh token internal through mock login, refresh and local logout',async()=>{const {createSessionLifecycle}=require('../session-lifecycle.cjs');const f=fixture(),lifecycle=createSessionLifecycle({enabled:true,provider:f.provider,now:()=>1000});const login=await lifecycle.login();assert.deepEqual(login,{status:'authenticated',actorId:actor,sessionId:session});assert.equal(JSON.stringify(login).includes('refresh'),false);assert.deepEqual(await lifecycle.refresh(),{status:'authenticated',actorId:actor,sessionId:session});assert.deepEqual(await lifecycle.logout(),{status:'signed_out',revocation:'confirmed'});assert.equal(lifecycle.getSession(),null)});
test('wrong token audience is rejected and the issued token is locally revoked',async()=>{const bad=['e30',Buffer.from(JSON.stringify({sub:actor,session_id:session,exp:5000,aud:'anon'})).toString('base64url'),'sig'].join('.'),calls=[];const f=fixture({transport:async url=>{calls.push(url);return url.endsWith('grant_type=password')?Response.json({access_token:bad,refresh_token:'refresh.one'}):new Response(null,{status:204})}});await assert.rejects(f.provider.signIn(),/auth_unavailable/);assert.ok(calls.some(u=>u.endsWith('/logout?scope=local')))});
test('failed validation and failed local revoke quarantine session until independent session-specific confirmation',async()=>{let confirmed=false,signins=0;const seen=[];const issued=jwt();const f=fixture({confirmSessionRevoked:async input=>{seen.push(input);return confirmed},transport:async url=>{if(url.endsWith('grant_type=password')){signins++;return Response.json({access_token:issued,refresh_token:'refresh.one'})}if(url.endsWith('/user'))return Response.json({id:'33333333-3333-4333-8333-333333333333',email:'test@example.com',email_confirmed_at:'yes'});return new Response(null,{status:503})}});await assert.rejects(f.provider.signIn(),/auth_unavailable/);await assert.rejects(f.provider.signIn(),/auth_unavailable/);assert.equal(signins,1);assert.equal(await f.provider.confirmRevocation(null),false);confirmed=true;assert.equal(await f.provider.confirmRevocation(null),true);assert.deepEqual(seen,[{accessToken:issued},{accessToken:issued}]);await assert.rejects(f.provider.signIn(),/auth_unavailable/);assert.equal(signins,2)});
test('session lifecycle resolves failed sign-in only after provider confirms the exact issued session',async()=>{const {createSessionLifecycle}=require('../session-lifecycle.cjs');let confirmed=false;const issued=jwt(),f=fixture({confirmSessionRevoked:async({accessToken})=>accessToken===issued&&confirmed,transport:async url=>{if(url.endsWith('grant_type=password'))return Response.json({access_token:issued,refresh_token:'refresh.one'});if(url.endsWith('/user'))return new Response(null,{status:503});return new Response(null,{status:503})}});const s=createSessionLifecycle({enabled:true,provider:f.provider,now:()=>1000});assert.deepEqual(await s.login(),{status:'unavailable'});assert.deepEqual(await s.login(),{status:'unavailable'});assert.deepEqual(await s.resolveRevocation(),{status:'unavailable'});confirmed=true;assert.deepEqual(await s.resolveRevocation(),{status:'resolved'});});
test('only explicit invalid_credentials denial permits retry; unknown 400 and lost response remain blocked',async()=>{const {createSessionLifecycle}=require('../session-lifecycle.cjs');let attempts=0;const f=fixture({transport:async url=>{if(url.endsWith('grant_type=password')){attempts++;return Response.json({code:400,error_code:'invalid_credentials',msg:'Invalid login credentials'},{status:400})}throw Error('unexpected')}});const s=createSessionLifecycle({enabled:true,provider:f.provider,now:()=>1000});assert.deepEqual(await s.login(),{status:'rejected'});assert.deepEqual(await s.login(),{status:'rejected'});assert.equal(attempts,2);
 for(const response of [()=>Response.json({code:400,error_code:'other_error',msg:'unknown'},{status:400}),()=>{throw Error('response lost')}]){let calls=0;const g=fixture({transport:async()=>{calls++;return response()}}),lifecycle=createSessionLifecycle({enabled:true,provider:g.provider,now:()=>1000});assert.deepEqual(await lifecycle.login(),{status:'unavailable'});assert.deepEqual(await lifecycle.login(),{status:'unavailable'});assert.equal(calls,1);assert.deepEqual(await lifecycle.resolveRevocation(),{status:'unavailable'});}
});
test('failed provider logout cannot be bypassed by calling provider signIn directly',async()=>{let signins=0,confirmed=false;const f=fixture({confirmSessionRevoked:async()=>confirmed,transport:async url=>{if(url.endsWith('grant_type=password')){signins++;return Response.json({access_token:jwt(),refresh_token:'refresh.one'})}if(url.endsWith('/user'))return Response.json({id:actor,email:'test@example.com',email_confirmed_at:'yes'});return new Response(null,{status:500})}});const session=await f.provider.signIn();assert.equal(await f.provider.revoke(session),false);await assert.rejects(f.provider.signIn(),/auth_unavailable/);assert.equal(signins,1);confirmed=true;assert.equal(await f.provider.confirmRevocation(session),true);await f.provider.signIn();assert.equal(signins,2)});
test('malformed successful auth response and conflicting denial codes block retries',async()=>{for(const first of [new Response('not-json',{status:200}),Response.json({code:400,error_code:'invalid_credentials',message:'error',extra:'unexpected'},{status:400}),Response.json({code:'invalid_credentials',error_code:'other_error'},{status:400})]){let calls=0;const f=fixture({transport:async()=>{calls++;return first}});await assert.rejects(f.provider.signIn(),/auth_unavailable/);await assert.rejects(f.provider.signIn(),/auth_unavailable/);assert.equal(calls,1)}});
test('cancelled, malformed or failing local credential prompts can be retried without any HTTP',async()=>{const {createSessionLifecycle}=require('../session-lifecycle.cjs');for(const getCredentials of [async()=>null,async()=>({email:'invalid',password:'x'}),async()=>({email:'test@example.com',password:''}),async()=>{throw Error('local prompt cancelled')}]){let calls=0;const f=fixture({getCredentials,transport:async()=>{calls++;throw Error('must not send')}}),lifecycle=createSessionLifecycle({enabled:true,provider:f.provider,now:()=>1000});assert.deepEqual(await lifecycle.login(),{status:'rejected'});assert.deepEqual(await lifecycle.login(),{status:'rejected'});assert.equal(calls,0)}});
test('failure once HTTP transmission begins remains ambiguous and blocks retry',async()=>{const {createSessionLifecycle}=require('../session-lifecycle.cjs');let calls=0;const f=fixture({transport:async()=>{calls++;throw Error('network failed after request started')}}),lifecycle=createSessionLifecycle({enabled:true,provider:f.provider,now:()=>1000});assert.deepEqual(await lifecycle.login(),{status:'unavailable'});assert.deepEqual(await lifecycle.login(),{status:'unavailable'});assert.equal(calls,1)});
test('origin must match an independently trusted project ref before requesting credentials',()=>{let prompts=0;for(const bad of [{origin:'https://other.supabase.co'},{trustedProjectRef:'other'},{trustedProjectRef:''},{trustedProjectRef:'evil.supabase.co'}])assert.throws(()=>fixture({...bad,getCredentials:async()=>{prompts++;return null}}),/invalid_configuration/);assert.equal(prompts,0)});
test('logout while the credential prompt is pending prevents later password transmission',async()=>{const {createSessionLifecycle}=require('../session-lifecycle.cjs');let release,entered;const wait=new Promise(r=>release=r),started=new Promise(r=>entered=r);let calls=0,signal;const f=fixture({getCredentials:async input=>{signal=input.signal;entered();await wait;return {email:'test@example.com',password:'PASSWORD-FIXTURE'}},transport:async()=>{calls++;throw Error('must not send')}}),lifecycle=createSessionLifecycle({enabled:true,provider:f.provider,now:()=>1000});const login=lifecycle.login();await started;assert.equal(signal.aborted,false);assert.deepEqual(await lifecycle.logout(),{status:'signed_out',revocation:'unconfirmed'});assert.equal(signal.aborted,true);release();assert.deepEqual(await login,{status:'unavailable'});assert.equal(calls,0);assert.equal(lifecycle.getSession(),null)});
test('abort before sign-in skips both the local prompt and network',async()=>{let prompts=0,calls=0;const f=fixture({getCredentials:async()=>{prompts++;return null},transport:async()=>{calls++;throw Error('must not send')}}),controller=new AbortController();controller.abort();assert.deepEqual(await f.provider.signIn({signal:controller.signal}),{status:'rejected'});assert.equal(prompts,0);assert.equal(calls,0)});

test('enabled admin authentication requires independently configured actor and server verifier',()=>{
 for(const config of [{trustedAdminActorId:undefined},{trustedAdminActorId:'kitsnode'},{trustedAdminActorId:'admin@example.com'},{verifyAdminSession:undefined}])assert.throws(()=>fixture(config),/invalid_configuration/);
});

test('configured administrator UUID is required even when Auth verifies another user',async()=>{
 let checks=0;const f=fixture({trustedAdminActorId:'33333333-3333-4333-8333-333333333333',verifyAdminSession:async()=>{checks++;throw Error('must not check wrong actor')}});
 await assert.rejects(f.provider.signIn(),e=>e.message==='auth_unavailable');assert.equal(checks,0);assert.ok(f.calls.some(c=>c.url.endsWith('/logout?scope=local')));
});

test('server administrator proof is bound to the verified actor and exact active session',async()=>{
 const good={ok:true,actorId:actor,sessionId:session,administratorActive:true,sessionActive:true};
 for(const proof of [null,true,{...good,actorId:'33333333-3333-4333-8333-333333333333'},{...good,sessionId:'44444444-4444-4444-8444-444444444444'},{...good,administratorActive:false},{...good,sessionActive:false},{...good,ok:false},{...good,username:'kitsnode'}]){
  const f=fixture({verifyAdminSession:async()=>proof});await assert.rejects(f.provider.signIn(),e=>e.message==='auth_unavailable');assert.ok(f.calls.some(c=>c.url.endsWith('/logout?scope=local')));
 }
});

test('administrator membership is rechecked after token refresh and removal revokes the new token',async()=>{
 const checks=[];let active=true;const f=fixture({verifyAdminSession:async input=>{checks.push(input);return {ok:true,actorId:input.actorId,sessionId:input.sessionId,administratorActive:active,sessionActive:true}}});
 const s=await f.provider.signIn();active=false;await assert.rejects(f.provider.renew(s),e=>e.message==='auth_unavailable');
 assert.equal(checks.length,2);assert.equal(checks[0].actorId,actor);assert.equal(checks[0].sessionId,session);assert.equal(checks[0].accessToken,s.token);assert.notEqual(checks[1].accessToken,s.token);
 assert.ok(f.calls.some(c=>c.url.endsWith('/logout?scope=local')&&c.opts.headers.authorization===`Bearer ${checks[1].accessToken}`));
});

test('server verifier failures remain generic and never grant an administrator session',async()=>{
 const {createSessionLifecycle}=require('../session-lifecycle.cjs');const f=fixture({verifyAdminSession:async()=>{throw Error('SECRET-SERVER-DETAIL')}}),lifecycle=createSessionLifecycle({enabled:true,provider:f.provider,now:()=>1000});
 assert.deepEqual(await lifecycle.login(),{status:'unavailable'});assert.equal(lifecycle.getSession(),null);assert.ok(f.calls.some(c=>c.url.endsWith('/logout?scope=local')));
});

test('session expiry while administrator proof is pending prevents login',async()=>{
 let tick=1000;const f=fixture({now:()=>tick,verifyAdminSession:async input=>{tick=5000000;return {ok:true,actorId:input.actorId,sessionId:input.sessionId,administratorActive:true,sessionActive:true}}});
 await assert.rejects(f.provider.signIn(),/auth_unavailable/);assert.ok(f.calls.some(c=>c.url.endsWith('/logout?scope=local')));
});
test('logout after transmission began keeps an unknown response quarantined',async()=>{const {createSessionLifecycle}=require('../session-lifecycle.cjs');let release,entered;const wait=new Promise(r=>release=r),started=new Promise(r=>entered=r);let calls=0;const f=fixture({transport:async()=>{calls++;entered();await wait;throw Error('response lost')}}),lifecycle=createSessionLifecycle({enabled:true,provider:f.provider,now:()=>1000});const login=lifecycle.login();await started;assert.deepEqual(await lifecycle.logout(),{status:'signed_out',revocation:'unconfirmed'});release();assert.deepEqual(await login,{status:'unavailable'});assert.deepEqual(await lifecycle.login(),{status:'unavailable'});assert.equal(calls,1)});
test('credential accessors cannot cause transmission after abort or lock pre-network retry',async()=>{const {createSessionLifecycle}=require('../session-lifecycle.cjs');let calls=0;const controller=new AbortController(),f=fixture({getCredentials:async()=>({email:'test@example.com',get password(){controller.abort();return 'PASSWORD-FIXTURE'}}),transport:async()=>{calls++;throw Error('must not send')}});assert.deepEqual(await f.provider.signIn({signal:controller.signal}),{status:'rejected'});assert.equal(calls,0);const g=fixture({getCredentials:async()=>({get email(){throw Error('bad prompt result')}}),transport:async()=>{calls++;throw Error('must not send')}}),lifecycle=createSessionLifecycle({enabled:true,provider:g.provider,now:()=>1000});assert.deepEqual(await lifecycle.login(),{status:'rejected'});assert.deepEqual(await lifecycle.login(),{status:'rejected'});assert.equal(calls,0)});


test('local logout recovers one transient failure without issuing credentials or broadening session scope',async()=>{
 for(const failure of ['network',503,408]){
  const requests=[];let revocations=0;const f=fixture({transport:async(url,opts)=>{requests.push({url,opts});if(url.endsWith('grant_type=password'))return Response.json({access_token:jwt(),refresh_token:'refresh.one'});if(url.endsWith('/user'))return Response.json({id:actor,email:'test@example.com',email_confirmed_at:'yes'});if(url.endsWith('/logout?scope=local')){revocations++;if(revocations===1){if(failure==='network')throw Error('PRIVATE');return new Response(null,{status:failure})}return new Response(null,{status:204})}throw Error('unexpected endpoint')}});
  const s=await f.provider.signIn();assert.equal(await f.provider.revoke(s),true);assert.equal(revocations,2);const sent=requests.filter(r=>r.url.endsWith('/logout?scope=local'));assert.equal(sent[0].opts.headers.authorization,sent[1].opts.headers.authorization);assert.equal(sent.every(r=>r.opts.signal instanceof AbortSignal),true);assert.equal(requests.filter(r=>r.url.includes('/token?')).length,1);
 }
});

test('logout retry stops after two attempts and does not infer absence from unauthorized or unknown responses',async()=>{
 for(const status of [401,403,400,429,undefined,503]){
  let calls=0;const f=fixture({transport:async url=>{if(url.endsWith('grant_type=password'))return Response.json({access_token:jwt(),refresh_token:'refresh.one'});if(url.endsWith('/user'))return Response.json({id:actor,email:'test@example.com',email_confirmed_at:'yes'});calls++;return status===undefined?{}:new Response(null,{status})}});const s=await f.provider.signIn();assert.equal(await f.provider.revoke(s),false);assert.equal(calls,status===503?2:1);await assert.rejects(f.provider.signIn(),/auth_unavailable/);
 }
});

test('a later verified local revocation removes the same token quarantine and permits a fresh explicit sign-in',async()=>{
 let available=false;const f=fixture({transport:async url=>{if(url.endsWith('grant_type=password'))return Response.json({access_token:jwt(),refresh_token:'refresh.one'});if(url.endsWith('/user'))return Response.json({id:actor,email:'test@example.com',email_confirmed_at:'yes'});return new Response(null,{status:available?204:503})}});const s=await f.provider.signIn();assert.equal(await f.provider.revoke(s),false);available=true;assert.equal(await f.provider.revoke(s),true);assert.equal((await f.provider.signIn()).actorId,actor);
});


test('logout attempt deadlines leave room for both attempts inside the normal quit deadline',async t=>{
 const original=AbortSignal.timeout,deadlines=[];AbortSignal.timeout=ms=>{deadlines.push(ms);return original(ms)};t.after(()=>{AbortSignal.timeout=original});let revocations=0;
 const f=fixture({transport:async url=>{if(url.endsWith('grant_type=password'))return Response.json({access_token:jwt(),refresh_token:'refresh.one'});if(url.endsWith('/user'))return Response.json({id:actor,email:'test@example.com',email_confirmed_at:'yes'});return new Response(null,{status:++revocations===1?503:204})}});const s=await f.provider.signIn();assert.equal(await f.provider.revoke(s),true);assert.deepEqual(deadlines,[10000,10000,4000,4000]);assert.ok(deadlines.slice(2).reduce((a,b)=>a+b,250)<10000);
});

test('independent absence proof clears failed refresh even when expired local logout is rejected',async()=>{
 const {createSessionLifecycle}=require('../session-lifecycle.cjs');
 for(const mode of ['absent','live','proof_error','foreign','concurrent']){
  let pending=null,checks=0,logins=0,release,entered;
  const began=new Promise(r=>entered=r),hold=new Promise(r=>release=r),op='33333333-3333-4333-8333-333333333333';
  const f=fixture({confirmKnownSessionRevoked:async input=>{checks++;assert.deepEqual(input,{actorId:actor,sessionId:session});if(mode==='proof_error')throw Error('PRIVATE');if(mode==='concurrent'){entered();await hold;}return mode!=='live';},transport:async url=>{if(url.endsWith('grant_type=password')){logins++;return Response.json({access_token:jwt(),refresh_token:'refresh.one'});}if(url.endsWith('/user'))return Response.json({id:actor,email:'test@example.com',email_confirmed_at:'yes'});if(url.endsWith('grant_type=refresh_token'))throw Error('lost renewal response');return new Response(null,{status:403});}});
  const provider=mode==='foreign'?{...f.provider,revoke:s=>f.provider.revoke({...s,sessionId:op})}:f.provider;
  const lifecycle=createSessionLifecycle({enabled:true,provider,now:()=>1000,journal:{read:()=>pending,begin:v=>(pending={...v,operationId:op},op),identify:(_,v)=>pending={...pending,...v,kind:'active'},clear:()=>pending=null}});
  assert.equal((await lifecycle.login()).status,'authenticated');const refreshing=lifecycle.refresh();
  if(mode==='concurrent'){await began;await lifecycle.logout();release();}
  await refreshing;
  assert.equal(pending===null,mode==='absent');assert.equal(lifecycle.recoveryStatus().status,mode==='absent'?'not_required':'recovery_required');
  if(mode==='absent')assert.equal((await lifecycle.login()).status,'authenticated');else assert.equal((await lifecycle.login()).status,'unavailable');
  assert.equal(checks,mode==='foreign'?0:1);assert.equal(logins,mode==='absent'?2:1);
 }
});

test('a failed absence lookup remains blocked and later recovery polling can retry the same failed renewal',async()=>{
 const {createSessionLifecycle}=require('../session-lifecycle.cjs');let absent=false,pending=null,checks=0,issues=0;
 const f=fixture({confirmKnownSessionRevoked:async()=>{checks++;return absent;},transport:async url=>{if(url.endsWith('grant_type=password')){issues++;return Response.json({access_token:jwt(),refresh_token:'refresh.one'});}if(url.endsWith('/user'))return Response.json({id:actor,email:'test@example.com',email_confirmed_at:'yes'});if(url.endsWith('grant_type=refresh_token'))throw Error('network');return new Response(null,{status:403});}});
 const lifecycle=createSessionLifecycle({enabled:true,provider:f.provider,now:()=>1000,journal:{read:()=>pending,begin:v=>(pending={...v,operationId:actor},actor),identify:(_,v)=>pending={...pending,...v,kind:'active'},clear:()=>pending=null}});
 await lifecycle.login();await lifecycle.refresh();assert.equal(lifecycle.recoveryStatus().status,'recovery_required');assert.equal(checks,1);
 absent=true;await lifecycle.reconcileRecovery();assert.equal(lifecycle.recoveryStatus().status,'not_required');assert.equal(pending,null);assert.equal(checks,2);assert.equal(issues,1);
});

test('a verified logout clears both the session journal and the provider block',async()=>{
 const {createSessionLifecycle}=require('../session-lifecycle.cjs');
 for(const immediate of [true,false]){
  let absent=immediate,pending=null,checks=0,issues=0;
  const attempts=[];
  const f=fixture({
   recordLogoutAttempt:event=>attempts.push(event),
   confirmKnownSessionRevoked:async input=>{assert.deepEqual(input,{actorId:actor,sessionId:session});checks++;return absent;},
   transport:async url=>{
    if(url.endsWith('grant_type=password')){issues++;return Response.json({access_token:jwt(),refresh_token:'refresh.one'});}
    if(url.endsWith('/user'))return Response.json({id:actor,email:'test@example.com',email_confirmed_at:'yes'});
    assert.ok(url.endsWith('/logout?scope=local'));
    return new Response(null,{status:401});
   }
  });
  const journal={read:()=>pending,begin:v=>(pending={...v,operationId:actor},actor),identify:(_,v)=>pending={...pending,...v,kind:'active'},clear:()=>pending=null};
  const lifecycle=createSessionLifecycle({enabled:true,provider:f.provider,now:()=>1000,journal});
  assert.equal((await lifecycle.login()).status,'authenticated');
  assert.equal((await lifecycle.logout()).revocation,immediate?'confirmed':'unconfirmed');
  assert.deepEqual(attempts,[{event:'logout_attempt',attempt:1,outcome:'http',status:401}]);
  assert.equal(checks,1);
  if(!immediate){
   assert.equal(pending.kind,'active');
   assert.equal((await lifecycle.login()).status,'unavailable');
   assert.equal(issues,1);
   absent=true;
   assert.equal(f.provider.confirmLogoutRevoked({actorId:actor,sessionId:actor,token:jwt()}),false);
   assert.equal(checks,1);
   await lifecycle.reconcileRecovery();
   assert.equal(checks,2);
  }
  assert.equal(pending,null);
  assert.equal(lifecycle.recoveryStatus().status,'not_required');
  assert.equal((await lifecycle.login()).status,'authenticated');
  assert.equal(issues,2);
 }
});
