import test from 'node:test';
import assert from 'node:assert/strict';
import {terminateRecoverySession,inspectRecoveryReadiness} from './terminate-admin-recovery-session.mjs';
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',operationId='33333333-3333-4333-8333-333333333333';

test('recovery readiness uses only restricted read-only credentials, closes pools and rejects owner or foreign URLs',async()=>{
 for(const mode of ['ready','not_ready','inspect_failed','owner','foreign','missing']){
  let inspected=0,closed=0,config;
  const url=mode==='missing'?undefined:`postgresql://${mode==='owner'?'postgres':'kitsnode_autobid_runtime'}:PRIVATE@db.${mode==='foreign'?'foreign':'example'}.supabase.co/postgres?sslmode=verify-full`;
  const ready=await inspectRecoveryReadiness({databaseUrl:url,project:'example',createPool:c=>{config=c;return {end:async()=>closed++}},inspect:async()=>{inspected++;if(mode==='inspect_failed')throw Error('PRIVATE');return {ready:mode!=='not_ready'}}});
  const valid=['ready','not_ready','inspect_failed'].includes(mode);assert.equal(ready,mode==='ready');assert.equal(inspected,valid?1:0);assert.equal(closed,valid?1:0);if(valid){assert.equal(config.options,'-c default_transaction_read_only=on');assert.equal(config.max,1);assert.equal(new URL(config.connectionString).username,'kitsnode_autobid_runtime');}
 }
});
test('exact recovery deletes only the journal-bound session and verifies before commit',async()=>{
 for(const mode of ['success','absent','wrong_owner','unknown_issuance','unprotected','changed_journal','false_proof','db_error']){
  const queries=[];let reads=0,released=false;
  const journal=JSON.stringify({version:1,pending:{actorId,sessionId,operationId,kind:mode==='unknown_issuance'?'refresh':'active'}});
  const db={release:()=>released=true,query:async(sql,args)=>{queries.push({sql,args});if(mode==='db_error'&&sql.startsWith('DELETE'))throw Error('PRIVATE');if(sql.includes('protected_admin_subjects'))return {rows:[{protected:mode!=='unprotected'}]};if(sql.startsWith('SELECT id,user_id'))return {rowCount:mode==='absent'?0:1,rows:mode==='absent'?[]:[{id:sessionId,user_id:mode==='wrong_owner'?operationId:actorId}]};if(sql.startsWith('DELETE'))return {rowCount:1,rows:[{id:sessionId}]};if(sql.includes('recovery_session_absent'))return {rows:[{absent:mode!=='false_proof'}]};return {rows:[]}}};
  const result=await terminateRecoverySession({pool:{connect:async()=>db},actorId,sessionId,operationId,trustedAdminActorId:actorId,readJournal:async()=>{reads++;return mode==='changed_journal'&&reads>1?'changed':journal}});
  assert.equal(result,['success','absent'].includes(mode),mode);assert.equal(queries.some(q=>q.sql==='COMMIT'),result);
  if(['wrong_owner','unknown_issuance','unprotected','absent'].includes(mode))assert.equal(queries.some(q=>q.sql.startsWith('DELETE')),false);
  for(const q of queries.filter(q=>q.sql.startsWith('DELETE')))assert.deepEqual(q.args,[sessionId,actorId]);
  if(mode!=='unknown_issuance')assert.equal(released,true);
 }
});
