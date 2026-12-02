import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {manageExecutionGate,runExecutionGateManagement,executionGateCheckIds} from '../../scripts/manage-execution-gate.mjs';

function fixture(){
 const actor=randomUUID(),runtime=randomUUID(),worker=randomUUID();let time=1000000,enabled=false,version='10',owner=true,ready=true,unknown=false,commitFailure=false,writes=0;
 const calls=[],prereqs=Object.fromEntries(executionGateCheckIds.filter(x=>!['owner_connection','gate_identity','administrator_ready','worker_readiness','no_unresolved_attempts','rules_stopped'].includes(x)).map(x=>[x,true]));
 const db={query:async(sql,args)=>{calls.push(sql);if(sql.includes('gate-management:owner'))return {rows:[{ok:owner}]};if(sql.startsWith('SELECT singleton,ready'))return {rows:[{singleton:true,ready,version:'1'}]};if(sql.startsWith('SELECT singleton,enabled'))return {rows:[{singleton:true,enabled,version}]};if(sql.includes('NOT EXISTS(SELECT 1 FROM kitsnode_autobid_execution.attempts'))return {rows:[{ok:!unknown}]};if(sql.includes('count(*)::text AS n'))return {rows:[{n:'0'}]};if(sql.startsWith('UPDATE kitsnode_autobid_execution.gate')){writes++;enabled=args[0];version=String(Number(version)+1);return {rows:[{enabled,version}]};}if(sql==='COMMIT'&&commitFailure)throw Error('PRIVATE COMMIT');return {rows:[]};},release:()=>{}};
 const input={pool:{connect:async()=>db},trustedAdminActorId:actor,runtimeOperationId:runtime,workerOperationId:worker,now:()=>time,inspect:async()=>prereqs,checkWorker:async()=>({ready:true})};
 return {input,calls,prereqs,get writes(){return writes},get enabled(){return enabled},set time(v){time=v},set version(v){version=v},set owner(v){owner=v},set ready(v){ready=v},set unknown(v){unknown=v},set commitFailure(v){commitFailure=v}};
}
const apply=(f,review,extra={})=>manageExecutionGate({...f.input,apply:true,expectedGateVersion:review.gateVersion,approvedReviewDigest:review.reviewDigest,reviewedAtMs:review.reviewedAtMs,...extra});

test('gate preview is read only; an exact bounded review enables only the gate',async()=>{
 const f=fixture(),preview=await manageExecutionGate(f.input);assert.equal(preview.phase,'preview');assert.equal(f.writes,0);assert.ok(f.calls.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'));
 assert.equal((await apply(f,preview)).phase,'enabled');assert.equal(f.writes,1);assert.equal(f.enabled,true);
 assert.ok(f.calls.includes("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-runtime-credentials-v1',0))"));assert.ok(f.calls.some(x=>x.includes('xmin::text AS version')&&x.includes('FOR UPDATE')));
 assert.ok(f.calls.filter(x=>x.startsWith('UPDATE')).every(x=>x.startsWith('UPDATE kitsnode_autobid_execution.gate')));
});
test('stale versions, wrong digests, expired reviews and backward clocks cannot write',async()=>{
 const f=fixture(),p=await manageExecutionGate(f.input);
 assert.equal((await apply(f,p,{approvedReviewDigest:'0'.repeat(64)})).code,'gate_review_mismatch');f.version='11';assert.equal((await apply(f,p)).code,'gate_review_mismatch');f.version='10';
 f.time=1120001;assert.equal((await apply(f,p)).code,'gate_review_expired');f.time=999999;assert.equal((await apply(f,p)).code,'gate_review_expired');assert.equal(f.writes,0);
});
test('ready administrator, every receipt, both roles and absence of unknown attempts are mandatory for enable',async()=>{
 const f=fixture();f.ready=false;assert.equal((await manageExecutionGate(f.input)).phase,'blocked');f.ready=true;f.unknown=true;assert.equal((await manageExecutionGate(f.input)).phase,'blocked');f.unknown=false;
 for(const id of Object.keys(f.prereqs)){f.prereqs[id]=false;assert.equal((await manageExecutionGate(f.input)).phase,'blocked',id);f.prereqs[id]=true;}assert.equal(f.writes,0);
});
test('owner-only disable works without credentials, source receipts or administrator readiness and preserves rules',async()=>{
 const f=fixture();f.ready=false;f.unknown=true;
 const input={...f.input,action:'disable',runtimeOperationId:undefined,workerOperationId:undefined,loadSources:async()=>{throw Error('must not load')},checkWorker:async()=>{throw Error('must not load')},inspect:async()=>{throw Error('must not inspect')}};
 const p=await manageExecutionGate(input);assert.equal(p.phase,'preview');assert.equal((await manageExecutionGate({...input,apply:true,expectedGateVersion:p.gateVersion,approvedReviewDigest:p.reviewDigest,reviewedAtMs:p.reviewedAtMs})).phase,'disabled');
 assert.equal(f.writes,1);assert.ok(!f.calls.some(x=>x.includes('rule_approvals')||x.includes('UPDATE kitsnode_autobid_execution.rules')));
 f.owner=false;assert.equal((await manageExecutionGate(input)).code,'owner_connection_required');
});
test('lost commit acknowledgement remains pending and does not automatically replay',async()=>{
 const f=fixture(),p=await manageExecutionGate(f.input);f.commitFailure=true;
 const r=await apply(f,p);assert.equal(r.phase,'gate_commit_pending');assert.equal(r.code,'gate_commit_unconfirmed');assert.equal(f.writes,1);assert.doesNotMatch(JSON.stringify(r),/PRIVATE/);
});
test('default CLI module is inert and child reports cannot leak unexpected fields or false success',async()=>{
 let pools=0;assert.equal((await runExecutionGateManagement({env:{KITS_ADMIN_EXECUTION_WORKER:'approved_rules'},createPool:()=>{pools++;throw Error('PRIVATE')}})).phase,'disabled');assert.equal(pools,0);
 const env={KITS_ADMIN_GATE_MANAGEMENT:'reviewed_gate',KITS_ADMIN_GATE_ACTION:'disable',KITS_AUTOBID_DATABASE_URL:'postgresql://postgres@127.0.0.1:5432/postgres',KITS_ADMIN_REQUEST_ORIGIN:'https://kitsnode-admin.local',KITS_ADMIN_PUBLIC_ORIGIN:'https://127.0.0.1:8790',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_1234567890',KITS_ADMIN_ACTOR_ID:randomUUID()};
 const result=await runExecutionGateManagement({env,createPool:()=>({end:async()=>{}}),manage:async()=>({ok:true,phase:'enabled',password:'PRIVATE',gateEnabled:true})});assert.equal(result.ok,false);assert.doesNotMatch(JSON.stringify(result),/PRIVATE|password/);
});
