import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID,createHmac} from 'node:crypto';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {PostgrestClient} from '@supabase/postgrest-js';
import {createLiveConsentCandidate,LIVE_CONSENT_DRAFT as policy} from '../../keyword-api/src/autobid-live-consent-candidate.mjs';
const url=process.env.AUTOBID_LIVE_AUTH_URL,rest=process.env.AUTOBID_LIVE_REST_URL,db=process.env.AUTOBID_LIVE_AUTH_DB;
if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(url||'')||!/^http:\/\/127\.0\.0\.1:\d+$/.test(rest||'')||!/^autobid-live-rule-e2e-\d+-db$/.test(db||''))throw Error('disposable_environment_required');
const exec=promisify(execFile),sql=async q=>(await exec('docker',['exec',db,'psql','-U','supabase_admin','-d','postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{timeout:10000})).stdout.trim();
const lit=x=>`'${String(typeof x==='object'?JSON.stringify(x):x).replaceAll("'","''")}'`;
const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');const unsigned=`${encode({alg:'HS256',typ:'JWT'})}.${encode({role:'service_role',iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+3600})}`;const jwt=`${unsigned}.${createHmac('sha256','local-test-only-secret-key-at-least-thirty-two-characters').update(unsigned).digest('base64url')}`;
// Actual PostgREST HTTP client, no mapping or replacement of the RPC names.
const serviceClient=new PostgrestClient(rest,{headers:{authorization:`Bearer ${jwt}`}});
const getUser=async token=>{const r=await fetch(`${url}/user`,{headers:{authorization:`Bearer ${token}`}});return r.ok?{data:{user:await r.json()},error:null}:{data:null,error:true}};
async function signup(){const r=await fetch(`${url}/signup`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`rule-${randomUUID()}@example.test`,password:'SyntheticOnly-123456!'})});assert.equal(r.status,200);return r.json()}
const scope=randomUUID(),conn=randomUUID(),origin='https://fixture.example';const app=createLiveConsentCandidate({enabled:true,origin,authClient:{auth:{getUser}},serviceClient,allowRequest:async()=>true});
const call=async(token,body)=>{const r=await app(new Request('https://fixture.invalid/',{method:'POST',headers:{origin,authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(body)}));return {status:r.status,body:await r.json()}};
const accept=terms=>({action:'accept',scopeId:scope,operationId:randomUUID(),accepted:true,terms,version:policy.version,hash:policy.hash});const revoke=()=>({action:'revoke',scopeId:scope,operationId:randomUUID(),accepted:false});
test('real GoTrue JWT → server → direct PostgREST candidate RPCs', {timeout:30000},async()=>{
 const owner=await signup(),other=await signup();const windows=[{day:0,startMinute:0,endMinute:1440,pcRank:1,mobileRank:2,maxBid:900}];
 await sql(`insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values(${lit(conn)},${lit(owner.user.id)},'read_connected',1,'123');insert into kits_live_consent_candidate.rule(id,owner_id,connection_id,connection_revision,account,campaign,ad_group,product,min_bid,max_bid,max_change,windows,active) values(${lit(scope)},${lit(owner.user.id)},${lit(conn)},1,'123','cmp-test','grp-test','nad-test',50,1000,10,${lit(windows)}::jsonb,true);update kits_live_consent_candidate.control set enabled=true`);
 assert.deepEqual((await call(other.access_token,{action:'list'})).body.scopes,[]);assert.equal((await call(owner.access_token,{action:'list'})).body.scopes[0].scopeId,scope);assert.notEqual((await call(other.access_token,{action:'view',scopeId:scope})).status,200);
 const view=await call(owner.access_token,{action:'view',scopeId:scope});assert.equal(view.status,200);assert.equal((await call(owner.access_token,accept(view.body.terms))).status,200);assert.equal(await sql(`select public.kits_autobid_live_consent_guard_candidate(${lit(scope)},0)`),'t');
 await sql(`update kits_live_consent_candidate.rule set max_change=20,revision=revision+1 where id=${lit(scope)}`);assert.notEqual((await call(owner.access_token,accept(view.body.terms))).status,200);assert.equal(await sql(`select public.kits_autobid_live_consent_guard_candidate(${lit(scope)},0)`),'f');
 await sql(`update kitsnode_ads_private.connections set status='disconnected',revision=revision+1 where id=${lit(conn)}`);assert.equal((await call(owner.access_token,{action:'list'})).body.scopes[0].scopeId,scope);assert.equal((await call(owner.access_token,revoke())).status,200);assert.equal(await sql(`select active from kits_live_consent_candidate.consent where scope_id=${lit(scope)}`),'f');
 const session=JSON.parse(Buffer.from(owner.access_token.split('.')[1],'base64url').toString()).session_id;
 await sql(`delete from auth.sessions where id=${lit(session)}`);
 assert.notEqual((await call(owner.access_token,{action:'list'})).status,200);
 assert.notEqual((await call(owner.access_token,revoke())).status,200);
});
