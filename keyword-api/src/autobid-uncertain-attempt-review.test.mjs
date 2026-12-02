import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewUncertainAttempts,runUncertainAttemptReview,uncertainAttemptStates} from '../../scripts/review-uncertain-attempts.mjs';
const admin='11111111-1111-4111-8111-111111111111';
const manifest=Array.from({length:6},(_,i)=>({source:`source-${i}`,sha256:String(i).repeat(64)}));
const makeRow=(state,index=0)=>({id:`22222222-2222-4222-8222-${String(index).padStart(12,'0')}`,state,attempt_version:'2',historical_scope_fields_present:true,current_rule_present:true,current_connection_present:true,current_rule_matches_historical_fields:true,current_connection_matches_historical_fields:true,customer_id:'PRIVATE-CUSTOMER',reason:'PRIVATE-REASON',payload:'PRIVATE-TOKEN'});
function fixture({owner=true,rows=[],onCounts,failPage=false,readonly=true}={}){
 const queries=[];let released=0;
 const db={async query(text,values){queries.push({text,values});
  if(text.startsWith('SELECT current_setting'))return {rows:[{read_only:readonly,owner_connection:owner,administrator:true,snapshot_ms:'1800000000000'}]};
  if(text.startsWith('SELECT singleton'))return {rows:[{singleton:true,profile:'standalone_v1',source_manifest:Object.fromEntries(manifest.map(x=>[x.source,x.sha256]))}]};
  if(text.startsWith('SELECT state,count')){onCounts?.();return {rows:uncertainAttemptStates.map(state=>({state,count:String(rows.filter(x=>x.state===state).length)}))};}
  if(text.startsWith('SELECT a.id')){if(failPage)throw Error('PRIVATE-RAW postgres://secret');return {rows:rows.filter(x=>values[1]===null||x.id>values[1]).slice(0,values[2])};}
  return {rows:[]};},release(){released++;}};
 return {pool:{connect:async()=>db},queries,get released(){return released;},options:{pool:{connect:async()=>db},trustedAdminActorId:admin,loadManifest:async()=>manifest}};
}

test('uncertain review is inert without explicit read-only selection and rejects invalid pages',async()=>{
 let constructed=0;const result=await runUncertainAttemptReview({env:{},createPool(){constructed++;}});assert.equal(result.phase,'disabled');assert.equal(constructed,0);
 for(const value of [{limit:0},{limit:101},{afterAttemptId:'invalid'},{trustedAdminActorId:'wrong'}]){const f=fixture();assert.equal((await reviewUncertainAttempts({...f.options,...value})).phase,'blocked');assert.equal(f.queries.length,0);}
});
test('a read-only owner snapshot reports all five quarantine states without raw scope or error values',async()=>{
 const f=fixture({rows:uncertainAttemptStates.map(makeRow)}),result=await reviewUncertainAttempts(f.options);
 assert.equal(result.ok,true);assert.equal(result.counts.total,5);assert.equal(result.cases.length,5);assert.equal(result.snapshot.scope,'single_database_snapshot');
 for(const item of result.cases){assert.equal(item.retry,'disabled');assert.equal(item.action,'keep_quarantined');assert.equal(item.originalOutcome,'unknown');assert.ok(item.evidenceRequiresReview.includes('independent_remote_request_finality'));}
 assert.equal(result.policy.settlementProvider,'not_configured');assert.deepEqual(result.policy.insufficientEvidence,['matching_current_bid','elapsed_time','worker_termination','program_restart','manual_settled_flag']);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE|CUSTOMER|TOKEN/);assert.equal(f.released,1);assert.match(f.queries[0].text,/REPEATABLE READ READ ONLY/);assert.equal(f.queries.at(-1).text,'ROLLBACK');assert.ok(f.queries.every(x=>/^(BEGIN |SET LOCAL |SELECT |ROLLBACK$)/.test(x.text)));
 const empty=await reviewUncertainAttempts(fixture().options);assert.equal(empty.ok,true);assert.equal(empty.counts.total,0);assert.deepEqual(empty.cases,[]);assert.equal(empty.nextCursor,null);assert.equal(empty.hasMore,false);
});
test('owner and read-only checks fail closed before any case enumeration',async()=>{
 for(const options of [{owner:false},{readonly:false}]){const f=fixture(options),result=await reviewUncertainAttempts(f.options);assert.equal(result.phase,'blocked');assert.equal(result.cases,undefined);assert.equal(f.queries.some(x=>x.text.startsWith('SELECT a.id')),false);}
});
test('bounded pagination returns the last shown UUID only when there is another case',async()=>{
 const rows=Array.from({length:4},(_,i)=>makeRow('unconfirmed',i+1)),f=fixture({rows}),first=await reviewUncertainAttempts({...f.options,limit:2});
 assert.equal(first.counts.total,4);assert.equal(first.hasMore,true);assert.equal(first.nextCursor,rows[1].id);assert.equal(first.cases.length,2);
 const second=await reviewUncertainAttempts({...f.options,limit:2,afterAttemptId:first.nextCursor});assert.equal(second.hasMore,false);assert.equal(second.nextCursor,null);assert.equal(second.cases[0].attemptId,rows[2].id);
});
test('missing historical fields and changed generations require independent review rather than claiming verified scope',async()=>{
 const row={...makeRow('consumed'),historical_scope_fields_present:false,current_connection_matches_historical_fields:false,current_rule_matches_historical_fields:false},f=fixture({rows:[row]}),result=await reviewUncertainAttempts(f.options);
 assert.equal(result.cases[0].scopeFields.historicalPresent,false);assert.ok(result.cases[0].evidenceRequiresReview.includes('historical_scope_missing'));assert.ok(result.cases[0].evidenceRequiresReview.includes('current_connection_generation_differs_or_missing'));assert.equal(result.cases[0].classification,'dispatch_may_have_occurred');assert.equal(result.cases[0].retry,'disabled');
});
test('case read failures rollback and emit no raw provider, token or database details',async()=>{
 const f=fixture({failPage:true}),result=await reviewUncertainAttempts(f.options);assert.equal(result.phase,'failed');assert.equal(result.cases,undefined);assert.equal(f.queries.at(-1).text,'ROLLBACK');assert.equal(f.released,1);assert.doesNotMatch(JSON.stringify(result),/PRIVATE|postgres:\/\//);
});
test('runner rejects runtime roles and cross-project pooler owner identities before constructing any pool',async()=>{
 const base={KITS_ADMIN_UNCERTAIN_REVIEW:'read_only',KITS_ADMIN_REQUEST_ORIGIN:'https://kitsnode-admin.local',KITS_ADMIN_PUBLIC_ORIGIN:'https://127.0.0.1:8790',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_1234567890',KITS_ADMIN_ACTOR_ID:admin};
 let pools=0;for(const user of ['kitsnode_autobid_runtime.example','postgres.other']){const result=await runUncertainAttemptReview({env:{...base,KITS_AUTOBID_DATABASE_URL:`postgresql://${user}:PRIVATE@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=verify-full`},createPool(){pools++;}});assert.equal(result.ok,false);assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);}assert.equal(pools,0);
});
