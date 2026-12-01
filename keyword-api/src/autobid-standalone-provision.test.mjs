import test from 'node:test';
import assert from 'node:assert/strict';
import {provisionAdminStandalone,runAdminStandaloneProvision} from '../../scripts/provision-admin-standalone.mjs';
const administrator='11111111-1111-4111-8111-111111111111';
const sourceNames=[
 'keyword-api/sql/autobid-standalone-bootstrap.sql',
 'supabase/migrations/20261201124325_autobid_admin_persistent_store.sql',
 'supabase/migrations/20261201125651_autobid_persistent_execution_ledger.sql',
 'supabase/migrations/20261201130302_autobid_member_retention_lifecycle.sql',
 'supabase/migrations/20261201131013_autobid_attempt_reconciliation.sql',
 'supabase/migrations/20261201144336_autobid_configuration_server_role.sql',
];
const loadSources=async()=>sourceNames.map((source,index)=>({source,sql:`-- SYNTHETIC STATIC SOURCE ${index}`}));
function fixture({empty=true,auth=true,capable=true,healthy=true,off=true,fail}={}){
 const log=[];let released=0;
 const client={async query(sql,args){log.push({sql,args});if(fail?.(sql))throw Error('SECRET postgresql://private:password@host');
  if(sql.includes('pg_catalog.pg_namespace WHERE'))return {rows:[{ok:empty}]};
  if(sql.includes('FROM pg_catalog.pg_attribute'))return {rows:[{ok:auth}]};
  if(sql.includes('FROM pg_catalog.pg_roles r WHERE'))return {rows:[{ok:capable}]};
  if(sql.startsWith('SELECT id FROM auth.users'))return {rows:healthy?[{id:administrator}]:[]};
  if(sql.startsWith('UPDATE kitsnode_member_private.deployment_profile'))return {rows:[{singleton:true}]};
  if(sql.includes('bool_and(singleton AND NOT ready)'))return {rows:[{ok:off}]};
  return {rows:[]};
 },release(){released++;}};
 return {pool:{connect:async()=>client},log,get released(){return released;}};
}
test('default standalone review is read-only, rolls back, returns static digests and never applies source SQL',async()=>{
 const f=fixture(),result=await provisionAdminStandalone({pool:f.pool,trustedAdminActorId:administrator,loadSources});
 assert.equal(result.ok,true);assert.equal(result.phase,'dry_run');assert.equal(f.released,1);
 assert.match(f.log[0].sql,/READ ONLY/);assert.equal(f.log.at(-1).sql,'ROLLBACK');
 assert.equal(f.log.some(({sql})=>sql.startsWith('-- SYNTHETIC')||sql==='COMMIT'||sql.includes('pg_advisory_xact_lock')),false);
 assert.equal(result.manifest.length,6);assert.deepEqual(result.manifest.map(x=>x.source),sourceNames);
 assert.equal(result.manifest.every(x=>/^[a-f0-9]{64}$/.test(x.sha256)),true);
 assert.equal(JSON.stringify(result).includes(administrator),false);
 assert.equal(JSON.stringify(result).includes('SYNTHETIC STATIC'),false);
});
test('existing application state, missing Auth contract, insufficient install authority or unhealthy administrator block apply',async()=>{
 for(const condition of [{empty:false},{auth:false},{capable:false},{healthy:false}]){
  const f=fixture(condition),result=await provisionAdminStandalone({pool:f.pool,trustedAdminActorId:administrator,apply:true,loadSources});
  assert.equal(result.ok,false);assert.equal(result.phase,'blocked');assert.equal(f.log.at(-1).sql,'ROLLBACK');
  assert.equal(f.log.some(({sql})=>sql.startsWith('-- SYNTHETIC')||sql==='COMMIT'),false);
  assert.equal(f.released,1);
 }
});
test('explicit reviewed apply serializes and rechecks before six static sources; records profile with authority and execution OFF',async()=>{
 const f=fixture(),result=await provisionAdminStandalone({pool:f.pool,trustedAdminActorId:administrator,apply:true,loadSources});
 assert.equal(result.ok,true);assert.equal(result.phase,'applied');assert.equal(f.log.at(-1).sql,'COMMIT');
 const lock=f.log.findIndex(x=>x.sql.includes('pg_advisory_xact_lock'));
 const inspect=f.log.findIndex(x=>x.sql.includes('pg_catalog.pg_namespace WHERE'));
 const auth=f.log.findIndex(x=>x.sql.startsWith('SELECT id FROM auth.users'));
 const firstSource=f.log.findIndex(x=>x.sql==='-- SYNTHETIC STATIC SOURCE 0');
 assert.equal(lock<inspect&&inspect<auth&&auth<firstSource,true);assert.match(f.log[auth].sql,/FOR SHARE$/);
 assert.deepEqual(f.log.filter(x=>x.sql.startsWith('-- SYNTHETIC')).map(x=>x.sql),sourceNames.map((_,i)=>`-- SYNTHETIC STATIC SOURCE ${i}`));
 const stored=f.log.find(x=>x.sql.startsWith('UPDATE kitsnode_member_private.deployment_profile'));
 assert.deepEqual(Object.keys(JSON.parse(stored.args[0])),sourceNames);
 assert.equal(f.log.some(x=>x.sql.includes('bool_and(singleton AND NOT ready)')&&x.sql.includes('bool_and(singleton AND NOT enabled)')),true);
 assert.equal(JSON.stringify(result).includes(administrator),false);
});
test('source errors and unexpected activation roll back the entire install without returning SQL or error text',async()=>{
 for(const options of [{fail:sql=>sql==='-- SYNTHETIC STATIC SOURCE 2'},{off:false}]){
  const f=fixture(options),result=await provisionAdminStandalone({pool:f.pool,trustedAdminActorId:administrator,apply:true,loadSources});
  assert.equal(result.ok,false);assert.equal(result.code,'standalone_provision_failed');assert.equal(f.log.at(-1).sql,'ROLLBACK');
  assert.equal(f.log.some(x=>x.sql==='COMMIT'),false);assert.equal(f.released,1);
  assert.equal(JSON.stringify(result).includes('SECRET'),false);assert.equal(JSON.stringify(result).includes('postgresql:'),false);
 }
});
test('invalid actor, apply mode or source allowlist never reaches the database',async()=>{
 for(const options of [{trustedAdminActorId:'not-an-id'},{apply:'yes'},{loadSources:async()=>[{source:'tests/fixture.sql',sql:'SECRET'}]},{loadSources:async()=>{throw Error('SECRET')}}]){
  const f=fixture(),result=await provisionAdminStandalone({pool:f.pool,trustedAdminActorId:administrator,loadSources,...options});
  assert.equal(result.ok,false);assert.equal(f.log.length,0);assert.equal(JSON.stringify(result).includes('SECRET'),false);
 }
});
const env={KITS_ADMIN_STANDALONE_ENABLED:'new_project',KITS_AUTOBID_DATABASE_URL:'postgresql://fixture:DO-NOT-LOG@127.0.0.1/fixture',KITS_ADMIN_REQUEST_ORIGIN:'https://kitsnode-admin.local',KITS_ADMIN_PUBLIC_ORIGIN:'https://127.0.0.1:8790',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_abcdefghij',KITS_ADMIN_ACTOR_ID:administrator};
test('CLI requires standalone opt-in and exact apply mode and closes its read-only dry-run pool',async()=>{
 let created=false;
 const disabled=await runAdminStandaloneProvision({env:{},createPool:()=>{created=true;throw Error('forbidden')}});
 assert.equal(disabled.phase,'disabled');assert.equal(created,false);
 await runAdminStandaloneProvision({env:{...env,KITS_ADMIN_STANDALONE_APPLY:'yes'},createPool:()=>{created=true;throw Error('forbidden')}});assert.equal(created,false);
 const f=fixture();let options,ended=false;
 const result=await runAdminStandaloneProvision({env,createPool:value=>{options=value;return {...f.pool,end:async()=>{ended=true}}}});
 assert.equal(result.phase,'dry_run');assert.equal(options.max,1);assert.equal(options.options,'-c default_transaction_read_only=on');assert.equal(ended,true);
 assert.equal(f.log.some(x=>x.sql==='COMMIT'),false);
 assert.equal(JSON.stringify(result).includes('DO-NOT-LOG'),false);
});
test('hosted standalone CLI refuses a database endpoint belonging to another configured project',async()=>{
 for(const databaseUrl of ['postgresql://postgres:secret@db.other.supabase.co/postgres','postgresql://postgres.other:secret@aws-0-region.pooler.supabase.com/postgres','postgresql://postgres:secret@unknown.example/postgres']){
  let connected=false;
  const result=await runAdminStandaloneProvision({env:{...env,KITS_AUTOBID_DATABASE_URL:databaseUrl},createPool:()=>{connected=true;throw Error('unexpected')}});
  assert.equal(connected,false);assert.equal(result.ok,false);assert.equal(JSON.stringify(result).includes('secret'),false);
 }
});
test('dry-run requires bootstrap Auth metadata and installer trigger/reference/session-cleanup privileges',async()=>{
 const f=fixture({capable:false}),result=await provisionAdminStandalone({pool:f.pool,trustedAdminActorId:administrator,loadSources});
 assert.equal(result.phase,'blocked');assert.equal(result.checks.find(x=>x.id==='installer_capable').ok,false);
 const auth=f.log.find(x=>x.sql.includes('FROM pg_catalog.pg_attribute')).sql;
 assert.match(auth,/count\(\*\)=9/);assert.match(auth,/raw_app_meta_data/);assert.match(auth,/'jsonb'::regtype/);
 const capabilities=f.log.find(x=>x.sql.includes('FROM pg_catalog.pg_roles r WHERE')).sql;
 assert.match(capabilities,/'auth.users'\),'TRIGGER'/);assert.match(capabilities,/'auth.users'\),'REFERENCES'/);
 assert.match(capabilities,/'auth.sessions'\),'DELETE'/);assert.match(capabilities,/to_regnamespace\('auth'\),'USAGE'/);
});
