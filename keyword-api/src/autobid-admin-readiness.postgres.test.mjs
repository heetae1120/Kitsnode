import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {inspectAdminReadiness} from './autobid-admin-readiness.mjs';

const enabled=Boolean(process.env.KITS_AUTOBID_TEST_DB_URL);
test('readiness checks real source migrations without treating privileged fixture owner as an application role',{skip:!enabled},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:2});
 await assertIsolatedAutobidPool(pool);
 const administrator=randomUUID();
 const before=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 t.after(async()=>{try{
  await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[administrator]);
  await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[before.ready,before.version]);
  await pool.query('DELETE FROM auth.users WHERE id=$1',[administrator]);
 }finally{await pool.end();}});
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[administrator]);
 await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[administrator]);
 await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 const result=await inspectAdminReadiness({pool,trustedAdminActorId:administrator});
 const checks=Object.fromEntries(result.checks.map(({id,ok})=>[id,ok]));
 assert.equal(checks.database_read_only,true);
 assert.equal(checks.schema_contract,true,JSON.stringify(result));
 assert.equal(checks.administrator_active,true,JSON.stringify(result));
 assert.equal(checks.execution_disabled,true);
 assert.equal(checks.server_role_isolated,false);
 assert.equal(result.ready,false);
 assert.equal(JSON.stringify(result).includes(administrator),false);
 assert.equal((await pool.query('SHOW transaction_read_only')).rows[0].transaction_read_only,'off');
 const runtimePool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:1,options:'-c role=kitsnode_autobid_config_server'});
 try{
  const dedicated=await inspectAdminReadiness({pool:runtimePool,trustedAdminActorId:administrator});
  assert.equal(dedicated.ready,true,JSON.stringify(dedicated));
  await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=true WHERE singleton');
  try{
   assert.equal((await inspectAdminReadiness({pool:runtimePool,trustedAdminActorId:administrator})).ready,false);
   const execution=await inspectAdminReadiness({pool:runtimePool,trustedAdminActorId:administrator,allowExecution:true});
   assert.equal(execution.ready,true,JSON.stringify(execution));assert.equal(execution.checks.find(x=>x.id==='execution_gate_valid').ok,true);
   assert.equal((await inspectAdminReadiness({pool:runtimePool,trustedAdminActorId:administrator,allowExecution:'true'})).ready,false);
  }finally{await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=false WHERE singleton');}

 }finally{await runtimePool.end();}
 await pool.query('UPDATE auth.users SET banned_until=clock_timestamp()+interval \'1 hour\' WHERE id=$1',[administrator]);
 const banned=await inspectAdminReadiness({pool,trustedAdminActorId:administrator});
 assert.equal(banned.checks.find(x=>x.id==='administrator_active').ok,false);
});

test('readiness rejects a missing historical withdrawal prerequisite without modifying the database',{skip:!enabled},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:2});await assertIsolatedAutobidPool(pool);
 let renamed=false;
 t.after(async()=>{try{if(renamed)await pool.query('ALTER FUNCTION public.kits_customer_withdraw_before_readiness_fixture(uuid,uuid[]) RENAME TO kits_customer_withdraw_before_autobid_retention');}finally{await pool.end();}});
 await pool.query('ALTER FUNCTION public.kits_customer_withdraw_before_autobid_retention(uuid,uuid[]) RENAME TO kits_customer_withdraw_before_readiness_fixture');renamed=true;
 const result=await inspectAdminReadiness({pool,trustedAdminActorId:randomUUID()});
 assert.equal(result.ready,false);
 assert.equal(result.checks.find(x=>x.id==='schema_contract').ok,false);
 assert.equal(result.checks.find(x=>x.id==='database_read_only').ok,true);
});
