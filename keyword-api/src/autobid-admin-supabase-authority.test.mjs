import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidAdminSupabaseAuthority} from './autobid-admin-supabase-authority.mjs';
const id='11111111-1111-4111-8111-111111111111', sid='22222222-2222-4222-8222-222222222222', other='33333333-3333-4333-8333-333333333333';
const token=(claims={})=>'abc.'+Buffer.from(JSON.stringify({sub:id,session_id:sid,aud:'authenticated',exp:2000000000,...claims})).toString('base64url')+'.xyz';
function fixture() {
  const state={user:{id,aud:'authenticated',is_anonymous:false},active:true,registry:{ready:true,version:1,ids:[id]},calls:[],getUserCalls:0};
  const deps={enabled:true,trustedAdminActorId:id,now:()=>1700000000000,
    authClient:{auth:{getUser:async t=>{state.getUserCalls++;assert.equal(typeof t,'string');return {data:{user:state.user}};}}},
    serviceClient:{rpc:async(name,args)=>{
      state.calls.push([name,args]);
      if(name==='kits_invite_active_session')return {data:state.active && args.p_user===id && args.p_session===sid};
      if(name==='kits_operator_registry_snapshot')return {data:state.registry};
      throw Error('unexpected RPC');
    }},
  };
  return {state,deps};
}
test('disabled authority never calls Auth or database and enabled configuration is strict',async()=>{
  const off=createAutobidAdminSupabaseAuthority();assert.equal(await off.verifySession(token()),null);assert.deepEqual(await off.administratorState({actorId:id,sessionId:sid}),{active:false});
  assert.throws(()=>createAutobidAdminSupabaseAuthority({enabled:true}),/invalid_dependencies/);
});
test('verified Auth token and exact live session use existing service RPC',async()=>{
  const {state,deps}=fixture(),authority=createAutobidAdminSupabaseAuthority(deps);
  assert.deepEqual(await authority.verifySession(token()),{id,sessionId:sid,expiresAtMs:2000000000000});
  assert.deepEqual(state.calls,[['kits_invite_active_session',{p_user:id,p_session:sid}]]);
  assert.equal(state.getUserCalls,1);
});
test('unverified, expired, anonymous, banned or non-configured users never gain access',async()=>{
  for(const mutate of [f=>f.state.active=false,f=>f.state.user={...f.state.user,is_anonymous:true},f=>f.state.user={...f.state.user,banned_until:'2038-01-01'},f=>f.state.user={...f.state.user,id:other,user_metadata:{role:'admin'}}]){
    const f=fixture();mutate(f);assert.equal(await createAutobidAdminSupabaseAuthority(f.deps).verifySession(token()),null);
  }
  const {deps}=fixture(),authority=createAutobidAdminSupabaseAuthority(deps);
  assert.equal(await authority.verifySession(token({exp:1})),null);assert.equal(await authority.verifySession('invalid'),null);
  assert.equal(await authority.verifySession(token({session_id:other})),null);
});
test('token expiring during live-session RPC and invalid post-verification clocks fail closed',async()=>{
  const {deps}=fixture();let time=1700000000000;
  deps.now=()=>time;deps.serviceClient.rpc=async()=>{time=2000000000000;return {data:true};};
  assert.equal(await createAutobidAdminSupabaseAuthority(deps).verifySession(token()),null);
  for (const value of [NaN,Infinity,-1,1.5,Number.MAX_SAFE_INTEGER+1]) {
    const f=fixture();f.deps.now=()=>value;
    assert.equal(await createAutobidAdminSupabaseAuthority(f.deps).verifySession(token()),null);
  }
  const f=fixture();assert.equal(await createAutobidAdminSupabaseAuthority(f.deps).verifySession(token({exp:Number.MAX_SAFE_INTEGER})),null);
});
test('ready exact registry and live session yield deterministic UUID generation without membership disclosure',async()=>{
  const {state,deps}=fixture(),authority=createAutobidAdminSupabaseAuthority(deps),input={actorId:id,sessionId:sid};
  const first=await authority.administratorState(input);
  assert.equal(first.active,true);assert.match(first.generation,/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  assert.deepEqual(Object.keys(first),['active','generation']);assert.deepEqual(await authority.administratorState(input),first);
  assert.deepEqual(state.calls.slice(0,4).map(x=>x[0]),['kits_operator_registry_snapshot','kits_invite_active_session','kits_operator_registry_snapshot','kits_invite_active_session']);
  state.registry={ready:true,version:'1',ids:[id]};assert.deepEqual(await authority.administratorState(input),first);
  state.registry.version=2;assert.notEqual((await authority.administratorState(input)).generation,first.generation);
  state.registry={ready:true,version:1,ids:[id,other]};assert.notEqual((await authority.administratorState(input)).generation,first.generation);
});
test('malformed, unready, duplicate, missing membership and unsafe versions fail closed',async()=>{
  for(const registry of [null,[],{ready:false,version:1,ids:[id]},{ready:true,version:1,ids:[other]},{ready:true,version:1,ids:[id,id]},{ready:true,version:1,ids:[id,'invalid']},{ready:true,version:-1,ids:[id]},{ready:true,version:1.5,ids:[id]},{ready:true,version:Number.MAX_SAFE_INTEGER+1,ids:[id]},{ready:true,version:'01',ids:[id]},{ready:true,version:'9223372036854775808',ids:[id]},{ready:true,version:1,ids:[id],role:'admin'}]) {
    const {state,deps}=fixture();state.registry=registry;
    assert.deepEqual(await createAutobidAdminSupabaseAuthority(deps).administratorState({actorId:id,sessionId:sid}),{active:false});
  }
});
test('unknown actor and invalid session are rejected before any RPC',async()=>{
  const {state,deps}=fixture(),authority=createAutobidAdminSupabaseAuthority(deps);
  for(const input of [undefined,{}, {actorId:other,sessionId:sid},{actorId:id,sessionId:'invalid'}])assert.deepEqual(await authority.administratorState(input),{active:false});
  assert.equal(state.calls.length,0);
});
test('registry mutation or live session revocation during snapshots fails closed',async()=>{
  for(const change of ['registry','session']) {
    const {deps}=fixture();let snapshotCalls=0,sessionCalls=0;
    deps.serviceClient.rpc=async name=>{
      if(name==='kits_operator_registry_snapshot')return {data:{ready:true,version:++snapshotCalls===2 && change==='registry'?2:1,ids:[id]}};
      if(name==='kits_invite_active_session')return {data:++sessionCalls===2 && change==='session'?false:true};
      throw Error('unexpected RPC');
    };
    assert.deepEqual(await createAutobidAdminSupabaseAuthority(deps).administratorState({actorId:id,sessionId:sid}),{active:false});
  }
});
test('membership order is canonical and maximum bigint string version is preserved',async()=>{
  const {state,deps}=fixture(),authority=createAutobidAdminSupabaseAuthority(deps),input={actorId:id,sessionId:sid};
  state.registry={ready:true,version:'9223372036854775807',ids:[id,other]};const first=await authority.administratorState(input);
  state.registry.ids.reverse();assert.deepEqual(await authority.administratorState(input),first);assert.equal(first.active,true);
});
test('RPC and Auth errors fail closed without leaking server messages',async()=>{
  for(const mode of ['throw','error','null']) {
    const {deps}=fixture();deps.serviceClient.rpc=async()=>{if(mode==='throw')throw Error('secret');return mode==='null'?null:{error:{message:'secret'}};};
    const authority=createAutobidAdminSupabaseAuthority(deps);
    assert.equal(await authority.verifySession(token()),null);assert.deepEqual(await authority.administratorState({actorId:id,sessionId:sid}),{active:false});
  }
  const {deps}=fixture();deps.authClient.auth.getUser=async()=>{throw Error('secret');};assert.equal(await createAutobidAdminSupabaseAuthority(deps).verifySession(token()),null);
});
