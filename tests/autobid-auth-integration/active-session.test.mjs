import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createActiveSessionVerifier} from '../../supabase/functions/kitsnode-ad-api/src/invite-active-session.mjs';
const url=process.env.AUTOBID_AUTH_URL,db=process.env.AUTOBID_AUTH_DB;
if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(url||'')||!/^autobid-auth-\d+-db$/.test(db||''))throw Error('disposable environment required');
const exec=promisify(execFile);
const uuid=v=>typeof v==='string'&&/^[0-9a-f-]{36}$/i.test(v);
const sql=async q=>(await exec('docker',['exec',db,'psql','-U','supabase_admin','-d','postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{timeout:10000})).stdout.trim();
async function signup(){const response=await fetch(`${url}/signup`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`mock-${randomUUID()}@example.test`,password:'SyntheticOnly-123456!'})});assert.equal(response.status,200);return response.json()}
const getUser=async token=>{const response=await fetch(`${url}/user`,{headers:{authorization:`Bearer ${token}`}});return response.ok?{data:{user:await response.json()},error:null}:{data:null,error:true}};
const isActive=async({userId,sessionId})=>{if(!uuid(userId)||!uuid(sessionId))return false;return await sql(`select exists(select 1 from auth.sessions where id='${sessionId}' and user_id='${userId}' and (not_after is null or not_after>now()))`)==='t'};
const verifier=createActiveSessionVerifier({authClient:{auth:{getUser}},isActive});
test('GoTrue member token is bound to its server-side active session',async()=>{
 const first=await signup(),second=await signup();const active=await verifier(first.access_token),other=await verifier(second.access_token);
 assert.equal(active.id,first.user.id);assert.equal(other.id,second.user.id);assert.notEqual(active.sessionId,other.sessionId);
 assert.equal(await isActive({userId:first.user.id,sessionId:other.sessionId}),false);
 assert.equal(await verifier(`${first.access_token}x`),null);
});
test('revoked session and expired session are rejected even with a signed token',async()=>{
 const member=await signup();const active=await verifier(member.access_token);assert.ok(active);
 await sql(`delete from auth.sessions where id='${active.sessionId}'`);
 assert.equal(await verifier(member.access_token),null);
 const next=await signup();const session=await verifier(next.access_token);assert.ok(session);
 await sql(`update auth.sessions set not_after=now()-interval '1 second' where id='${session.sessionId}'`);
 assert.equal(await verifier(next.access_token),null);
});
test('session lookup failure and expired token time fail closed',async()=>{
 const member=await signup();const fail=createActiveSessionVerifier({authClient:{auth:{getUser}},isActive:async()=>{throw Error('unavailable')}});
 assert.equal(await fail(member.access_token),null);
 const future=createActiveSessionVerifier({authClient:{auth:{getUser}},isActive,now:()=>Date.now()+7200000});
 assert.equal(await future(member.access_token),null);
});
