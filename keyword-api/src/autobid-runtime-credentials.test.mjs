import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac,pbkdf2Sync} from 'node:crypto';
import {createRuntimeCredentials} from './autobid-runtime-credentials.mjs';

const names=['keyword-api/sql/autobid-standalone-bootstrap.sql','supabase/migrations/20261201124325_autobid_admin_persistent_store.sql','supabase/migrations/20261201125651_autobid_persistent_execution_ledger.sql','supabase/migrations/20261201130302_autobid_member_retention_lifecycle.sql','supabase/migrations/20261201131013_autobid_attempt_reconciliation.sql','supabase/migrations/20261201144336_autobid_configuration_server_role.sql'];
const manifest=Object.fromEntries(names.map((name,i)=>[name,createHash('sha256').update(String(i)).digest('hex')]));
const base={trustedProjectRef:'example',sourceConnectionUrl:'postgresql://postgres.example:INSTALLER-SECRET@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=verify-full&options=installer-role',loadManifest:async()=>manifest};
function fixture({profile='standalone_v1',storedManifest=manifest,safe=true,off=true,issued=true,fail}={}){
 const events=[];let released;
 const client={async query(sql,args){events.push({kind:'sql',sql,args});if(fail?.(sql))throw Error('DO-NOT-LOG postgresql://password@host');
  if(sql.includes('SELECT profile,source_manifest'))return {rows:[{profile,source_manifest:storedManifest}]};
  if(sql.includes('EXISTS(SELECT 1 FROM pg_catalog.pg_roles r'))return {rows:[{ok:safe}]};
  if(sql.startsWith('SELECT singleton,ready'))return {rows:[{singleton:true,ready:!off}]};
  if(sql.startsWith('SELECT singleton,enabled'))return {rows:[{singleton:true,enabled:!off}]};
  if(sql.includes('SELECT r.rolcanlogin'))return {rows:[{ok:issued}]};
  return {rows:[]};
 },release(error){released=error||'released';}};
 return {pool:{connect:async()=>client},events,get released(){return released;}};
}
test('initial role receives only a SCRAM verifier; vault staging precedes commit and activation follows it',async()=>{
 const f=fixture();let staged;
 const result=await createRuntimeCredentials({...base,pool:f.pool,storeSecret:async value=>{staged=value;f.events.push({kind:'stage'});return {commit:async()=>f.events.push({kind:'activate'}),rollback:async()=>f.events.push({kind:'discard'})};}});
 assert.equal(result.ok,true);assert.equal(result.phase,'created');assert.equal(f.released,'released');
 assert.deepEqual(Object.keys(staged).sort(),['databaseUrl','operationId','roleName']);assert.equal(staged.operationId,result.operationId);
 const url=new URL(staged.databaseUrl),password=decodeURIComponent(url.password);
 assert.equal(url.username,'kitsnode_autobid_runtime.example');assert.equal(url.searchParams.has('options'),false);assert.equal(url.searchParams.get('sslmode'),'verify-full');
 assert.match(password,/^[A-Za-z0-9_-]{64}$/);
 const created=f.events.find(x=>x.sql?.startsWith('CREATE ROLE')).sql;
 assert.ok(!created.includes(password));assert.ok(!JSON.stringify(f.events).includes(password));
 assert.match(created,/CONNECTION LIMIT 6 PASSWORD 'SCRAM-SHA-256\$/);
 const verifier=/'SCRAM-SHA-256\$(\d+):([^$]+)\$([^:]+):([^']+)'/.exec(created);assert.ok(verifier);
 const salted=pbkdf2Sync(password,Buffer.from(verifier[2],'base64'),Number(verifier[1]),32,'sha256');
 const clientKey=createHmac('sha256',salted).update('Client Key').digest();
 assert.ok(createHash('sha256').update(clientKey).digest('base64')===verifier[3]);
 assert.ok(createHmac('sha256',salted).update('Server Key').digest('base64')===verifier[4]);
 const stage=f.events.findIndex(x=>x.kind==='stage'),commit=f.events.findIndex(x=>x.sql==='COMMIT'),activate=f.events.findIndex(x=>x.kind==='activate');assert.ok(stage<commit&&commit<activate);
 assert.match(f.events.find(x=>x.sql?.startsWith('COMMENT ON ROLE')).sql,new RegExp(`kitsnode_runtime_v1:${result.operationId}:[a-f0-9]{64}`));
 assert.ok(!JSON.stringify(result).includes(password));assert.equal(JSON.stringify(result).includes('postgresql:'),false);assert.equal(JSON.stringify(f.events).includes('INSTALLER-SECRET'),false);
});
test('wrong installed source profile, unsafe/colliding group state and enabled authority block before vault or role changes',async()=>{
 for(const options of [{profile:'legacy'},{storedManifest:{...manifest,unexpected:'x'}},{storedManifest:{...manifest,[names[0]]:'f'.repeat(64)}},{safe:false},{off:false}]){
  const f=fixture(options);let staged=false;
  const result=await createRuntimeCredentials({...base,pool:f.pool,storeSecret:async()=>{staged=true;}});
  assert.equal(result.phase,'blocked');assert.equal(staged,false);assert.equal(f.events.some(x=>x.sql?.startsWith('CREATE ROLE')),false);assert.equal(f.events.at(-1).sql,'ROLLBACK');
 }
});
test('failed role verification rolls back and never stages a credential',async()=>{
 const f=fixture({issued:false});let staged=false;
 const result=await createRuntimeCredentials({...base,pool:f.pool,storeSecret:async()=>{staged=true;}});
 assert.equal(result.ok,false);assert.equal(staged,false);assert.equal(f.events.at(-1).sql,'ROLLBACK');assert.equal(f.events.some(x=>x.sql==='COMMIT'),false);
});
test('unknown commit outcome and postcommit vault failure keep the staged secret without rollback deletion',async()=>{
 for(const options of [{fail:sql=>sql==='COMMIT'},{localCommitFails:true}]){
  const f=fixture(options);let discarded=false;
  const result=await createRuntimeCredentials({...base,pool:f.pool,storeSecret:async()=>({commit:async()=>{if(options.localCommitFails)throw Error('SECRET');},rollback:async()=>{discarded=true;}})});
  assert.equal(result.phase,'credential_commit_pending');assert.equal(discarded,false);assert.equal(f.events.some(x=>x.sql==='ROLLBACK'),false);
  assert.equal(JSON.stringify(result).includes('SECRET'),false);
 }
});
test('stage failure retains unknown local evidence; invalid receipt discards only after confirmed database rollback',async()=>{
 const f=fixture(),unknown=await createRuntimeCredentials({...base,pool:f.pool,storeSecret:async()=>{throw Error('SECRET')}});
 assert.equal(unknown.phase,'credential_commit_pending');assert.equal(f.events.at(-1).sql,'ROLLBACK');
 for(const rollbackFails of [false,true]){
  const inner=fixture({fail:sql=>rollbackFails&&sql==='ROLLBACK'});let discarded=false;
  const result=await createRuntimeCredentials({...base,pool:inner.pool,storeSecret:async()=>({rollback:async()=>{discarded=true;}})});
  assert.equal(discarded,!rollbackFails);assert.equal(result.phase,rollbackFails?'credential_commit_pending':'failed');
 }
});
test('invalid role identifiers, project endpoints and source manifests never connect and never expose supplied values',async()=>{
 for(const options of [{roleName:'other_role'},{sourceConnectionUrl:'postgresql://postgres.other:SECRET@aws-0-region.pooler.supabase.com/postgres'},{sourceConnectionUrl:base.sourceConnectionUrl+'&sslmode=disable'},{loadManifest:async()=>({})}]){
  const f=fixture(),result=await createRuntimeCredentials({...base,...options,pool:f.pool,storeSecret:async()=>{throw Error('unexpected')}});
  assert.equal(result.ok,false);assert.equal(f.events.length,0);assert.equal(JSON.stringify(result).includes('SECRET'),false);
 }
});
