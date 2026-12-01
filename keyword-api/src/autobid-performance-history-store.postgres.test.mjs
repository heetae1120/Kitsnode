import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidPerformanceHistoryStore} from './autobid-performance-history-store.mjs';
const DAY=86400000;
test('normalized performance history uses a restricted role, fixed metric-date expiry and anonymous revocation retention',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:20000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:6});await assertIsolatedAutobidPool(pool);
 const admin=randomUUID(),sid=randomUUID(),owner=randomUUID(),connectionId=randomUUID(),login='history_fixture_'+randomUUID().replaceAll('-','');
 const previous=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];let runtimePool,created=false;const historyIds=new Set();
 const remember=async()=>{for(const row of (await pool.query('SELECT id FROM kitsnode_autobid_admin.performance_days WHERE connection_id=$1',[connectionId])).rows)historyIds.add(row.id);};
 const ownIds=()=>[...historyIds];
 t.after(async()=>{try{await runtimePool?.end();await pool.query('DELETE FROM kitsnode_autobid_admin.performance_days WHERE id=ANY($1::uuid[]) OR connection_id=$2',[ownIds(),connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.operations WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId]);await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[previous.ready,previous.version]);await pool.query('DELETE FROM auth.users WHERE id=ANY($1::uuid[])',[[admin,owner]]);if(created)await pool.query(`DROP ROLE ${login}`);}finally{await pool.end();}});
 await pool.query(`CREATE ROLE ${login} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; GRANT kitsnode_autobid_config_server TO ${login}`);created=true;
 const url=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);url.username=login;runtimePool=new pg.Pool({connectionString:url.href,max:4});
 await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[admin,owner]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,admin]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 const actor={id:admin,sessionId:sid,expiresAtMs:Date.now()+300000},seed=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:admin});
 assert.equal((await seed.recordConnection({actor,connectionId,ownerId:owner,customerId:'920202',adAccountId:'920303',operationId:randomUUID(),expectedRevision:0,evidence:{reference:'synthetic history delegation',termsVersion:'fixture-v1',scope:'read performance only',expiresAt:new Date(Date.now()+3600000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:false}})).ok,true);
 const connection=(await pool.query('SELECT connection_generation,delegation_generation FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId])).rows[0];
 assert.equal((await seed.recordVerifiedTarget({actor,connectionId,productId:'nad-history',campaignId:'cmp-history',groupId:'grp-history',connectionGeneration:connection.connection_generation,delegationGeneration:connection.delegation_generation,verifiedUntil:new Date(Date.now()+300000).toISOString()})).ok,true);
 const binding=await seed.resolveReportTarget({actor,connectionId,productId:'nad-history'}),history=createAutobidPerformanceHistoryStore({enabled:true,pool:runtimePool,trustedAdminActorId:admin}),maintenance=createAutobidPerformanceHistoryStore({enabled:true,pool,trustedAdminActorId:admin});
 const today=new Date(Date.now()+32400000).toISOString().slice(0,10),date=offset=>new Date(Date.parse(today+'T00:00:00Z')-offset*DAY).toISOString().slice(0,10);
 const result=(day=date(10),observedAtMs=Date.now()-DAY,cost=100)=>({status:'observed',source:'naver_searchad_stats',kind:'hourly',binding:{customerId:'920202',targetId:'nad-history',date:day},observedAtMs,currency:'KRW',vatIncluded:true,coverage:'unverified',dataThroughMs:null,budgetEligible:false,sourceTimes:{compTm:null,cycleBaseTm:null},hours:[{hour:10,impressions:10,clicks:1,spendWon:cost,purchases:null,purchaseRevenue:null,conversionType:'unknown'}]});
 await t.test('ordinary login stores nullable values and updates only newer observations without extending expiry',async()=>{
  const first=result();assert.deepEqual(await history.saveDay({actor,binding,result:first}),{ok:true,stored:true});await remember();assert.deepEqual(await history.saveDay({actor,binding,result:{...first,hours:first.hours.map(r=>({...r,spendWon:999}))}}),{ok:true,stored:false});
  assert.deepEqual(await history.saveDay({actor,binding,result:result(date(10),Date.now()-1000,110)}),{ok:true,stored:true});
  const read=await history.readDays({actor,binding,since:date(10),until:date(10)});assert.equal(read.days[0].hours[0].spendWon,110);assert.equal(read.days[0].hours[0].purchaseRevenue,null);assert.equal(read.days[0].budgetEligible,false);
  const stored=(await pool.query("SELECT payload,expires_at=((metric_date+365)::timestamp AT TIME ZONE 'Asia/Seoul') AS fixed FROM kitsnode_autobid_admin.performance_days WHERE connection_id=$1",[connectionId])).rows[0];assert.equal(stored.fixed,true);assert.doesNotMatch(JSON.stringify(stored.payload),/920202|nad-history|ownerId|token|customerId|binding/);
 });
 await t.test('scope mismatches, foreign actor and expired or future dates produce no data',async()=>{
  assert.equal(await history.readDays({actor,binding:{...binding,delegationGeneration:randomUUID()},since:date(10),until:date(10)}),null);
  assert.equal(await history.readDays({actor:{...actor,id:owner},binding,since:date(10),until:date(10)}),null);
  assert.equal(await history.saveDay({actor,binding,result:result(date(365))}),null);assert.equal(await history.saveDay({actor,binding,result:result(date(1),Date.now()+DAY)}),null);
  const invalid=result();invalid.sourceTimes.compTm='RAW-SECRET';assert.equal(await history.saveDay({actor,binding,result:invalid}),null);
 });
 await t.test('SQL payload validation rejects JSON null and malformed fields rather than passing NULL checks',async()=>{
  const good={status:'observed',hours:result().hours,sourceTimes:{compTm:null,cycleBaseTm:null}};
  assert.equal((await pool.query('SELECT kitsnode_autobid_admin.valid_performance_payload($1::jsonb) AS valid',[JSON.stringify(good)])).rows[0].valid,true);
  const bad=[null,{...good,status:null},{...good,hours:null},{...good,hours:[{...good.hours[0],hour:null}]},{...good,hours:[{...good.hours[0],conversionType:null}]},{...good,hours:[{...good.hours[0],spendWon:{raw:'SECRET'}}]},{...good,sourceTimes:{compTm:'202602301300',cycleBaseTm:null}},{...good,token:'SECRET'}];
  for(const value of bad)assert.equal((await pool.query('SELECT kitsnode_autobid_admin.valid_performance_payload($1::jsonb) AS valid',[JSON.stringify(value)])).rows[0].valid,false);
 });
 await t.test('expiry crossed while waiting for the connection lock prevents a history write',async()=>{
  const blocker=await pool.connect();await blocker.query('BEGIN');await blocker.query('UPDATE kitsnode_autobid_admin.connections SET delegation_expires_at=clock_timestamp()+interval \'150 milliseconds\' WHERE id=$1',[connectionId]);
  const pending=history.saveDay({actor,binding,result:result(date(9),Date.now()-1000)});await new Promise(resolve=>setTimeout(resolve,250));await blocker.query('COMMIT');blocker.release();assert.equal(await pending,null);
  await pool.query("UPDATE kitsnode_autobid_admin.connections SET delegation_expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[connectionId]);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM kitsnode_autobid_admin.performance_days WHERE id=ANY($1::uuid[])',[ownIds()])).rows[0].n,1);
 });
 await t.test('revocation atomically detaches identifiers and renewed permission cannot expose the old history',async()=>{
  await pool.query('UPDATE kitsnode_autobid_admin.connections SET read_allowed=false,configure_allowed=false WHERE id=$1',[connectionId]);assert.equal(await history.readDays({actor,binding,since:date(10),until:date(10)}),null);
  const anon=(await pool.query('SELECT connection_id,product_id,binding_fingerprint,payload FROM kitsnode_autobid_admin.performance_days WHERE id=ANY($1::uuid[])',[ownIds()])).rows[0];assert.equal(anon.connection_id,null);assert.equal(anon.product_id,null);assert.equal(anon.binding_fingerprint,null);assert.equal(anon.payload.hours[0].spendWon,110);
  assert.equal((await runtimePool.query('SELECT * FROM kitsnode_autobid_admin.performance_days WHERE id=ANY($1::uuid[])',[ownIds()])).rowCount,0);
  await pool.query('UPDATE kitsnode_autobid_admin.connections SET read_allowed=true WHERE id=$1',[connectionId]);assert.deepEqual((await history.readDays({actor,binding,since:date(10),until:date(10)})).days,[]);
 });
 await t.test('owner-only bounded purge removes expired rows while runtime and public API roles cannot purge',async()=>{
  assert.equal(await history.purgeExpired(),null);assert.equal(await maintenance.purgeExpired({limit:1001}),null);await pool.query('UPDATE kitsnode_autobid_admin.performance_days SET metric_date=$1 WHERE id=ANY($2::uuid[])',[date(365),ownIds()]);assert.deepEqual(await maintenance.purgeExpired({limit:1}),{ok:true,removed:1});
  for(const role of ['anon','authenticated','service_role']){const privileges=(await pool.query("SELECT has_table_privilege($1,'kitsnode_autobid_admin.performance_days','SELECT') AS readable,has_function_privilege($1,'kitsnode_autobid_admin.purge_performance_history(integer)','EXECUTE') AS purge",[role])).rows[0];assert.equal(privileges.readable,false);assert.equal(privileges.purge,false);}
 });
 await t.test('connection deletion detaches scoped history before foreign-key cascades and preserves anonymous metrics',async()=>{
  assert.deepEqual(await history.saveDay({actor,binding,result:result(date(8),Date.now()-1000,120)}),{ok:true,stored:true});await remember();
  await pool.query('DELETE FROM kitsnode_autobid_admin.operations WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId]);
  const rows=(await pool.query('SELECT connection_id,product_id,binding_fingerprint,payload FROM kitsnode_autobid_admin.performance_days WHERE id=ANY($1::uuid[])',[ownIds()])).rows;assert.equal(rows.length,1);assert.equal(rows[0].connection_id,null);assert.equal(rows[0].product_id,null);assert.equal(rows[0].binding_fingerprint,null);assert.equal(rows[0].payload.hours[0].spendWon,120);
 });
});
