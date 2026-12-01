import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectAdminReadiness} from './autobid-admin-readiness.mjs';
const actor='11111111-1111-4111-8111-111111111111';
const columns='id owner_id customer_id ad_account_id revision connection_generation delegation_generation active read_allowed configure_allowed write_allowed delegation_expires_at retained_archive retain_until connection_id product_id campaign_id group_id verified_at verified_until generation preferences settings actor_id session_id kind payload result window_start count reason archived_at archive_id subject_id requested_at singleton enabled rule_version control_version running confirmed_bid rule_id day_kst spend_won observed_at_ms data_through_ms settings_fingerprint expires_at slot_id slot_ms state attempt_version operation_id event attempt_id binding settlement_evidence_ref original_outcome baseline_updated ready version aud deleted_at is_anonymous banned_until user_id not_after'.split(' ');
const column_types={...Object.fromEntries('id owner_id connection_generation delegation_generation connection_id rule_id operation_id attempt_id subject_id user_id'.split(' ').map(key=>[key,'uuid'])),...Object.fromEntries('active read_allowed configure_allowed write_allowed singleton enabled ready is_anonymous'.split(' ').map(key=>[key,'boolean'])),...Object.fromEntries('revision attempt_version version'.split(' ').map(key=>[key,'bigint'])),...Object.fromEntries('delegation_expires_at deleted_at banned_until not_after'.split(' ').map(key=>[key,'timestamp with time zone'])),...Object.fromEntries('customer_id ad_account_id state original_outcome aud'.split(' ').map(key=>[key,'text'])),binding:'jsonb'};
const runtime={connections:['select'],product_targets:['select','insert','update'],preferences:['select','insert','update'],product_drafts:['select','insert','update'],operations:['select','insert'],request_limits:['select','insert','update'],gate:['select']};
const functions=[['valid_preferences','jsonb'],['valid_settings','jsonb'],['valid_windows','jsonb, integer, integer'],['retain_connection','uuid, text'],['prepare_member_retention','uuid'],['purge_expired_retention',''],['registry_snapshot',''],['subject_health','uuid'],['session_active','uuid, uuid, bigint'],['lock_registry',''],['lock_subject','uuid'],['lock_session','uuid, uuid, bigint'],['lock_lifecycle','uuid'],['lifecycle_blocked','uuid'],['lock_connection','uuid'],['disconnect_connection','uuid, bigint']];
function fixture({missing=false,privilege=true,isolated=true,bound=true,active=true,gateOff=true,rls=true,wrongType=false,badPolicy=false,extraAuthority=false,fail,rollbackFail=false}={}){
 const log=[];let released=0;
 const client={async query(sql,args){log.push({sql,args});if(fail?.(sql))throw Error('SECRET postgres://credential@private-host');
  if(sql==='ROLLBACK'&&rollbackFail)throw Error('SECRET rollback');
  if(sql.startsWith('SELECT current_setting'))return {rows:[{ok:true}]};
  if(sql.includes('shobj_description'))return {rows:[{ok:bound}]};
  if(sql.includes('FROM pg_catalog.pg_roles')&&!sql.includes('FROM pg_catalog.pg_policy'))return {rows:[{ok:isolated}]};
  if(sql.includes('FROM pg_catalog.pg_class'))return {rows:args[0].filter((_,i)=>!missing||i>0).map(name=>{const caps=runtime[name.split('.')[1]]||[];return {name,columns,column_types:{...column_types,...(wrongType?{revision:'text'}:{})},rls:!name.startsWith('auth.')&&rls,owner:false,schema_usage:true,schema_create:false,...Object.fromEntries(['select','insert','update','delete'].map(cap=>[`can_${cap}`,privilege&&caps.includes(cap)||extraAuthority])),...Object.fromEntries(['select','insert','update'].map(cap=>[`column_${cap}`,caps.includes(cap)||extraAuthority]))};})};
  if(sql.includes('p.proname AS name'))return {rows:functions.map(([name,args],i)=>({name,args,can_execute:i<3||i>=6,definer:true,settings:['search_path=pg_catalog'],owner:false}))};
  if(sql.includes('FROM pg_catalog.pg_policy'))return {rows:args[0].flatMap(relation=>(runtime[relation.split('.')[1]]||[]).map(cap=>({relation,name:`config_server_${cap}`,command:({select:'r',insert:'a',update:'w'})[cap],permissive:true,exact_role:!badPolicy,using_true:cap!=='insert',check_true:cap!=='select'})))};
  if(sql.includes('bool_and(p.prosecdef)'))return {rows:[{ok:true}]};
  if(sql.includes('FROM kitsnode_autobid_admin.registry_snapshot()'))return {rows:[{ok:active}]};
  if(sql.includes('bool_and(singleton'))return {rows:[{ok:gateOff}]};
  return {rows:[]};
 },release(){released++;}};
 return {pool:{async connect(){return client;}},log,get released(){return released;}};
}
test('minimum readiness uses isolated repeatable read transaction and returns booleans only',async()=>{
 const f=fixture(),value=await inspectAdminReadiness({pool:f.pool,trustedAdminActorId:actor});
 assert.equal(value.ready,true);assert.equal(f.released,1);assert.match(f.log[0].sql,/REPEATABLE READ READ ONLY/);assert.equal(f.log.at(-1).sql,'ROLLBACK');
 assert.deepEqual(f.log.filter(x=>x.sql.startsWith('SET LOCAL')).map(x=>x.sql),["SET LOCAL statement_timeout='5s'","SET LOCAL lock_timeout='2s'"]);
 assert.equal(JSON.stringify(value).includes(actor),false);
 assert.deepEqual(f.log.filter(x=>x.sql.includes('FROM kitsnode_autobid_admin.registry_snapshot()'))[0].args,[actor]);
 assert.equal(f.log.some(x=>/^(INSERT|UPDATE|DELETE|CREATE|ALTER|GRANT|COMMIT)\b/.test(x.sql)),false);
});
test('missing source table does not query dependent registry or gate and is not ready',async()=>{
 const f=fixture({missing:true}),value=await inspectAdminReadiness({pool:f.pool,trustedAdminActorId:actor});
 assert.equal(value.ready,false);assert.equal(value.checks.find(x=>x.id==='schema_contract').ok,false);
 assert.equal(f.log.some(x=>x.sql.includes('FROM kitsnode_autobid_admin.registry_snapshot()')),false);
 assert.equal(f.log.at(-1).sql,'ROLLBACK');assert.equal(f.released,1);
});
test('RLS, missing SELECT privilege, privileged role, absent admin and enabled gate each block readiness',async()=>{
 for(const options of [{rls:false},{wrongType:true},{privilege:false},{isolated:false},{active:false},{gateOff:false},{badPolicy:true},{extraAuthority:true}]){
  const f=fixture(options),value=await inspectAdminReadiness({pool:f.pool,trustedAdminActorId:actor});assert.equal(value.ready,false,JSON.stringify(options));assert.equal(f.released,1);
 }
});
test('query errors are redacted and transaction is rolled back',async()=>{
 const f=fixture({fail:sql=>sql.includes('FROM pg_catalog.pg_class')}),value=await inspectAdminReadiness({pool:f.pool,trustedAdminActorId:actor});
 assert.equal(value.ready,false);assert.equal(value.code,'readiness_check_failed');assert.doesNotMatch(JSON.stringify(value),/SECRET|credential|private-host|postgres:/);
 assert.equal(f.log.at(-1).sql,'ROLLBACK');assert.equal(f.released,1);
});
test('rollback failure cannot produce ready result and still releases client',async()=>{
 const f=fixture({rollbackFail:true}),value=await inspectAdminReadiness({pool:f.pool,trustedAdminActorId:actor});assert.equal(value.ready,false);assert.equal(value.code,'readiness_check_failed');assert.equal(f.released,1);
});
test('invalid actor makes no database connection and connect errors are generic',async()=>{
 let connected=false;const pool={async connect(){connected=true;throw Error('SECRET');}};
 assert.equal((await inspectAdminReadiness({pool,trustedAdminActorId:'invalid'})).code,'invalid_configuration');assert.equal(connected,false);
 const value=await inspectAdminReadiness({pool,trustedAdminActorId:actor});assert.equal(value.code,'database_connection_failed');assert.doesNotMatch(JSON.stringify(value),/SECRET/);
});
test('connection errors expose only stable authentication, DNS and TLS categories',async()=>{
 for(const [code,expected] of [['28P01','database_authentication_failed'],['ENOTFOUND','database_dns_failed'],['ERR_TLS_CERT_ALTNAME_INVALID','database_tls_failed'],['ECONNREFUSED','database_connection_failed']]){
  const value=await inspectAdminReadiness({pool:{connect:async()=>{throw Object.assign(Error('SECRET private-host'),{code});}},trustedAdminActorId:actor});assert.equal(value.code,expected);assert.equal(value.ready,false);assert.doesNotMatch(JSON.stringify(value),/SECRET|private-host/);
 }
});

test('runtime vault operation must match the database role marker inside the read-only check',async()=>{
 for(const bound of [true,false]){
  const f=fixture({bound}),result=await inspectAdminReadiness({pool:f.pool,trustedAdminActorId:actor,runtimeOperationId:actor});
  assert.equal(result.ready,bound);assert.equal(result.checks.find(check=>check.id==='server_role_isolated').ok,bound);
  assert.match(f.log.find(entry=>entry.sql.includes('shobj_description')).args[0],/11111111-1111-4111-8111-111111111111/);
 }
 const f=fixture();assert.equal((await inspectAdminReadiness({pool:f.pool,trustedAdminActorId:actor,runtimeOperationId:'invalid'})).code,'invalid_configuration');assert.equal(f.log.length,0);
});
