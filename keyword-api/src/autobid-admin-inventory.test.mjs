import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectAdminInventory,sanitizeAdminInventory,adminInventoryContract} from './autobid-admin-inventory.mjs';
const secret='DO-NOT-LOG postgresql://private-password@private-host';
function poolFixture({fail=false,rollbackFail=false,history=false}={}){
 const calls=[];let released=false;
 const client={async query(sql,args){calls.push({sql,args});
  if(fail&&sql.includes('pg_namespace'))throw Error(secret);
  if(rollbackFail&&sql==='ROLLBACK')throw Error(secret);
  if(sql.startsWith('SELECT current_setting'))return {rows:[{ok:true}]};
  if(sql.includes('nspname AS name'))return {rows:[{name:'auth',usage:true},{name:secret,usage:true}]};
  if(sql.includes('c.relrowsecurity'))return {rows:[{name:'auth.users',rls:false,can_select:true,column_types:{id:'uuid',aud:'text',deleted_at:'timestamp with time zone',is_anonymous:'boolean',banned_until:'timestamp with time zone'}},{name:secret,column_types:{}}]};
  if(sql.includes('expected.name'))return {rows:[{name:'public.kits_customer_withdraw_direct(uuid,uuid[])',present:true,security_definer:true,can_execute:true},{name:secret,present:true}]};
  if(sql.includes('AS role_exists'))return {rows:[{role_exists:false,role_restricted:false,current_isolated:true,current_member:false,secret}]};
  if(sql.includes('AS available'))return {rows:[{available:history}]};
  if(sql.startsWith('SELECT version'))return {rows:[{version:'20261201124325'},{version:secret}]};
  return {rows:[]};
 },release(){released=true;}};
 return {pool:{connect:async()=>client},calls,get released(){return released}};
}
test('inventory reads only fixed metadata in repeatable read and returns no arbitrary values',async()=>{
 const fixture=poolFixture({history:true});const result=await inspectAdminInventory({pool:fixture.pool});
 assert.equal(result.ok,true);assert.equal(result.readOnly,true);assert.equal(result.historyAvailable,true);assert.equal(fixture.released,true);
 assert.equal(fixture.calls[0].sql,'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.equal(fixture.calls.at(-1).sql,'ROLLBACK');
 assert.equal(fixture.calls.every(({sql})=>/^(BEGIN|SET LOCAL|SELECT|ROLLBACK)/.test(sql)),true);
 assert.equal(fixture.calls.some(({sql})=>/FROM auth\.|FROM kitsnode_autobid_admin\./.test(sql)),false);
 assert.equal(result.schemas.find(row=>row.name==='auth').present,true);assert.equal(result.schemas.find(row=>row.name==='kitsnode_autobid_admin').present,false);
 assert.equal(result.tables.find(row=>row.name==='auth.users').types,true);
 assert.equal(result.migrations[0].present,true);assert.equal(result.migrations[1].present,false);assert.equal(JSON.stringify(result).includes(secret),false);
});
test('missing migration history never queries the history table and does not fail metadata inventory',async()=>{
 const fixture=poolFixture();const result=await inspectAdminInventory({pool:fixture.pool});
 assert.equal(result.ok,true);assert.equal(result.historyAvailable,false);assert.equal(fixture.calls.some(({sql})=>sql.startsWith('SELECT version')),false);
 assert.equal(result.migrations.every(row=>!row.present),true);
});
test('catalog and rollback failures are generic, fail closed, and release the dedicated connection',async()=>{
 for(const options of [{fail:true},{rollbackFail:true}]){const fixture=poolFixture(options),result=await inspectAdminInventory({pool:fixture.pool});
  assert.equal(result.ok,false);assert.equal(result.code,'inventory_check_failed');assert.equal(fixture.released,true);assert.equal(fixture.calls.at(-1).sql,'ROLLBACK');assert.equal(JSON.stringify(result).includes(secret),false);
 }
 const result=await inspectAdminInventory({pool:{connect:async()=>{throw Error(secret)}}});assert.equal(result.ok,false);assert.equal(JSON.stringify(result).includes(secret),false);
});
test('inventory sanitizer emits only fixed names and exact booleans, rejecting duplicates and truthy strings',()=>{
 const name=adminInventoryContract.tables[0];const result=sanitizeAdminInventory({ok:true,readOnly:'yes',extra:secret,tables:[{name,present:true},{name,present:true},{name:secret,present:true}],functions:[{name:adminInventoryContract.functions[0],execute:'true',extra:secret}]});
 assert.equal(result.ok,false);assert.equal(result.readOnly,false);assert.equal(result.tables[0].present,false);assert.equal(result.functions[0].execute,false);assert.equal(JSON.stringify(result).includes(secret),false);
 assert.deepEqual(result.tables.map(row=>row.name),adminInventoryContract.tables);
});
