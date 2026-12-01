import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {inspectAdminInventory,adminInventoryContract} from './autobid-admin-inventory.mjs';
test('real isolated source inventory identifies exact columns, types and absent history without reading application rows',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:2});await assertIsolatedAutobidPool(pool);t.after(()=>pool.end());
 const result=await inspectAdminInventory({pool});assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.readOnly,true);
 const required=result.tables.filter(row=>row.name!=='kitsnode_member_private.deployment_profile');
 assert.equal(required.every(row=>row.present&&row.columns&&row.types),true,JSON.stringify(required.filter(row=>!row.present||!row.columns||!row.types)));
 assert.equal(result.schemas.every(row=>row.present),true);assert.equal(result.functions.find(row=>row.name==='public.kits_customer_withdraw_before_autobid_retention(uuid,uuid[])').present,true);
 assert.equal(result.historyAvailable,false);assert.equal((await pool.query('SHOW transaction_read_only')).rows[0].transaction_read_only,'off');
 assert.deepEqual(result.tables.map(row=>row.name),adminInventoryContract.tables);
});
test('inventory reports known migration versions only and preserves history data',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:2});await assertIsolatedAutobidPool(pool);let created=false;
 t.after(async()=>{try{if(created)await pool.query('DROP SCHEMA supabase_migrations CASCADE');}finally{await pool.end();}});
 assert.equal((await pool.query("SELECT to_regnamespace('supabase_migrations') IS NULL AS absent")).rows[0].absent,true);
 await pool.query('CREATE SCHEMA supabase_migrations; CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY)');created=true;
 await pool.query("INSERT INTO supabase_migrations.schema_migrations(version) VALUES('20261201124325'),('UNRELATED-SECRET-VERSION')");
 const result=await inspectAdminInventory({pool});assert.equal(result.ok,true);assert.equal(result.historyAvailable,true);assert.equal(result.migrations[0].present,true);assert.equal(result.migrations[1].present,false);
 assert.equal(JSON.stringify(result).includes('UNRELATED'),false);assert.equal((await pool.query('SELECT count(*)::int AS total FROM supabase_migrations.schema_migrations')).rows[0].total,2);
});
test('inventory remains available when the entire new administrator schema is absent',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:2});await assertIsolatedAutobidPool(pool);let renamed=false;
 t.after(async()=>{try{if(renamed)await pool.query('ALTER SCHEMA kitsnode_autobid_inventory_fixture RENAME TO kitsnode_autobid_admin');}finally{await pool.end();}});
 await pool.query('ALTER SCHEMA kitsnode_autobid_admin RENAME TO kitsnode_autobid_inventory_fixture');renamed=true;
 const result=await inspectAdminInventory({pool});assert.equal(result.ok,true,JSON.stringify(result));
 assert.equal(result.schemas.find(row=>row.name==='kitsnode_autobid_admin').present,false);
 assert.equal(result.tables.filter(row=>row.name.startsWith('kitsnode_autobid_admin.')).every(row=>!row.present),true);
 assert.equal(result.functions.filter(row=>row.name.startsWith('kitsnode_autobid_admin.')).every(row=>!row.present),true);
});
