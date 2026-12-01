import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAdvertiserRequestHttp} from './advertiser-request-http.mjs';
import {createAutobidProductDraftHttp} from './autobid-product-draft-http.mjs';

const connectionString=process.env.KITS_AUTOBID_TEST_DB_URL;
const preferences={days:[1,2],startMinute:540,endMinute:1080,minBid:100,maxBid:500,dailyBudget:10000,notes:'광고주 요청'};
const settings={minBid:50,maxBid:1000,maxChange:100,windows:[{day:1,startMinute:540,endMinute:1080,pcRank:1,mobileRank:2,maxBid:800}],dailyBudget:10000};

test('persistent administrator store on throwaway PostgreSQL',{skip:!connectionString,timeout:60000},async t=>{
  const url=new URL(connectionString);assert.equal(url.hostname,'127.0.0.1');
  const pool=new pg.Pool({connectionString,max:8});
  await assertIsolatedAutobidPool(pool);
  const admin=randomUUID(),owner=randomUUID(),other=randomUUID(),sid=randomUUID(),otherSid=randomUUID(),connectionId=randomUUID();
  const actor={id:admin,sessionId:sid};
  const store=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:admin});
  const evidence={reference:'signed-test-evidence',termsVersion:'test-v1',scope:'쇼핑 상품 nad-test, 평일 09~18시 및 입찰·예산 범위 승인',expiresAt:new Date(Date.now()+3600000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:false};
  const record={actor,connectionId,ownerId:owner,customerId:'202',adAccountId:'303',operationId:randomUUID(),expectedRevision:0,evidence};
  let connected;
  try{
    await pool.query('INSERT INTO auth.users(id) VALUES($1),($2),($3)',[admin,owner,other]);
    await pool.query("INSERT INTO auth.sessions(id,user_id,not_after) VALUES($1,$2,clock_timestamp()+interval '1 hour'),($3,$4,clock_timestamp()+interval '1 hour')",[sid,admin,otherSid,other]);
    await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1),($2)',[admin,other]);
    await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1');

    await t.test('explicit reviewed delegation persists mapping and write remains separately denied',async()=>{
      connected=await store.recordConnection(record);assert.equal(connected.ok,true);assert.equal(connected.revision,1);
      assert.equal((await store.recordConnection(record)).replayed,true);
      assert.equal((await store.recordConnection({...record,evidence:{...evidence,scope:'tampered'}})).ok,false);
      const listed=await store.listConnections({actor});const row=listed.items.find(x=>x.id===connectionId);
      assert.equal(row.customer_id,'202');assert.equal(row.ad_account_id,'303');assert.equal(row.write_allowed,false);
      const b=await store.authorize({actorId:admin,sessionId:sid,connectionId});assert.equal(b.customerId,'202');
      assert.equal((await store.resolveConnection(b,{actor})).adAccountId,'303');
      assert.equal(await store.resolveConnection({...b,customerId:'999'},{actor}),null);
    });
    await t.test('preferences HTTP stores actual PostgreSQL revision and idempotent operation',async()=>{
      const origin='https://admin.invalid';
      const http=createAdvertiserRequestHttp({enabled:true,origin,verifySession:async()=>actor,verifyOperator:async id=>id===admin,allowRequest:async()=>true,store:store.preferences});
      const request=body=>new Request(origin+'/api/advertiser-requests',{method:'POST',headers:{origin,'content-type':'application/json',authorization:'Bearer test'},body:JSON.stringify(body)});
      const initial=await (await http(request({action:'read',scopeId:connectionId}))).json();assert.equal(initial.revision,0);
      const body={action:'save',scopeId:connectionId,operationId:randomUUID(),generation:initial.generation,expectedRevision:0,preferences};
      const results=await Promise.all([http(request(body)),http(request(body))]);assert.deepEqual(results.map(x=>x.status),[200,200]);
      assert.deepEqual((await Promise.all(results.map(x=>x.json()))).map(x=>x.replayed).sort(),[false,true]);
      const current=await (await http(request({action:'read',scopeId:connectionId}))).json();assert.equal(current.revision,1);assert.deepEqual(current.preferences,preferences);
      assert.equal((await http(request({...body,operationId:randomUUID()}))).status,409);
      assert.equal((await http(request({...body,preferences:{...preferences,notes:'changed'}}))).status,409);
    });
    await t.test('product draft requires persisted catalog proof and never starts execution',async()=>{
      const identity={actor,connectionId,productId:'nad-test'};
      assert.equal(await store.productDrafts.read(identity),null);
      assert.deepEqual(await store.recordVerifiedTarget({...identity,campaignId:'cmp-test',groupId:'grp-test',connectionGeneration:connected.connectionGeneration,delegationGeneration:connected.delegationGeneration,verifiedUntil:new Date(Date.now()+3600000).toISOString()}),{ok:true});
      const origin='https://admin.invalid',http=createAutobidProductDraftHttp({enabled:true,origin,verifySession:async()=>actor,verifyOperator:async()=>true,allowRequest:async()=>true,store:store.productDrafts});
      const request=body=>new Request(origin+'/api/autobid-product-drafts',{method:'POST',headers:{origin,'content-type':'application/json',authorization:'Bearer test'},body:JSON.stringify(body)});
      const initial=await (await http(request({action:'read',connectionId,productId:'nad-test'}))).json();
      const body={action:'save',connectionId,productId:'nad-test',generation:initial.generation,operationId:randomUUID(),expectedRevision:0,settings};
      assert.equal((await http(request(body))).status,200);
      const current=await (await http(request({action:'read',connectionId,productId:'nad-test'}))).json();assert.deepEqual(current.settings,settings);assert.equal(current.execution,'disabled');
      assert.equal((await http(request({...body,productId:'nad-foreign',operationId:randomUUID()}))).status,409);
      await assert.rejects(pool.query('UPDATE kitsnode_autobid_admin.product_drafts SET settings=$1::jsonb WHERE connection_id=$2',[JSON.stringify({...settings,maxBid:1}),connectionId]),/check constraint/);
    });
    await t.test('server restart retains values without an in-memory authority or revision cache',async()=>{
      const restarted=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:admin});
      assert.deepEqual((await restarted.preferences.read({actor,scopeId:connectionId})).preferences,preferences);
      assert.deepEqual((await restarted.productDrafts.read({actor,connectionId,productId:'nad-test'})).settings,settings);
    });
    await t.test('verified catalog callback persists bounded targets with exact authority and finite delegation lifetime',async()=>{
      const binding=await store.authorize({actorId:admin,sessionId:sid,connectionId});
      const proof={actor,binding,campaignId:'cmp-test',groupId:'grp-test',productIds:['nad-catalog-a','nad-catalog-b'],verifiedUntil:new Date(Date.now()+300000).toISOString()};
      assert.equal(await store.recordCatalogTargets({...proof,binding:{...binding,connectionRevision:0}}),null);
      assert.equal(await store.recordCatalogTargets({...proof,verifiedUntil:new Date(Date.now()+7200000).toISOString()}),true);
      assert.equal((await pool.query('SELECT bool_and(p.verified_until<=c.delegation_expires_at) AS clamped FROM kitsnode_autobid_admin.product_targets p JOIN kitsnode_autobid_admin.connections c ON c.id=p.connection_id WHERE p.connection_id=$1',[connectionId])).rows[0].clamped,true);
      assert.equal(await store.recordCatalogTargets({...proof,productIds:['nad-test','nad-test']}),null);
      assert.equal(await store.recordCatalogTargets({...proof,productIds:Array(1001).fill('nad-test')}),null);
      assert.equal(await store.recordCatalogTargets(proof),true);
      assert.equal(await store.recordCatalogTargets({...proof,productIds:[]}),true);
      for(const productId of proof.productIds){const result=await store.productDrafts.read({actor,connectionId,productId});assert.equal(result.revision,0);assert.equal(result.settings,null);}
      // Unknown provider pagination never invalidates a prior verified product.
      assert.equal((await store.productDrafts.read({actor,connectionId,productId:'nad-test'})).revision,1);
    });
    await t.test('configured identity, session, user status and live registry are independently enforced',async()=>{
      assert.equal(await store.preferences.read({actor:{id:other,sessionId:otherSid},scopeId:connectionId}),null);
      assert.equal(await store.preferences.read({actor:{id:admin,sessionId:otherSid},scopeId:connectionId}),null);
      const before=(await store.administratorState({actorId:admin,sessionId:sid})).generation;
      await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=false,version=version+1');
      assert.equal(await store.preferences.read({actor,scopeId:connectionId}),null);
      await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1');
      assert.notEqual((await store.administratorState({actorId:admin,sessionId:sid})).generation,before);
      for(const column of ['is_anonymous','deleted_at','banned_until']){
        const value=column==='is_anonymous'?true:new Date(Date.now()+3600000);
        await pool.query(`UPDATE auth.users SET ${column}=$2 WHERE id=$1`,[admin,value]);
        assert.equal(await store.preferences.read({actor,scopeId:connectionId}),null);
        await pool.query(`UPDATE auth.users SET ${column}=$2 WHERE id=$1`,[admin,column==='is_anonymous'?false:null]);
      }
    });
    await t.test('accessible account list hides lifecycle-blocked, deleted and banned owners',async()=>{
      const accessible=async()=> (await store.listConnections({actor,accessibleOnly:true})).items.some(row=>row.id===connectionId);
      assert.equal(await accessible(),true);
      for(const table of ['kitsnode_member_private.deletion_access_blocks','kitsnode_autobid_admin.member_lifecycle_blocks']){
        if(table.includes('deletion_access_blocks'))await pool.query(`INSERT INTO ${table}(subject_id,request_id) VALUES($1,$2)`,[owner,randomUUID()]);
        else await pool.query(`INSERT INTO ${table}(subject_id) VALUES($1)`,[owner]);
        assert.equal(await accessible(),false);
        assert.equal((await store.listConnections({actor})).items.some(row=>row.id===connectionId),true);
        await pool.query(`DELETE FROM ${table} WHERE subject_id=$1`,[owner]);
      }
      for(const column of ['deleted_at','banned_until']){
        await pool.query(`UPDATE auth.users SET ${column}=clock_timestamp()+interval '1 hour' WHERE id=$1`,[owner]);
        assert.equal(await accessible(),false);
        await pool.query(`UPDATE auth.users SET ${column}=NULL WHERE id=$1`,[owner]);
      }
      assert.equal(await accessible(),true);
    });
    await t.test('disconnect wins a concurrent row lock and blocks subsequent reads',async()=>{
      const blocker=await pool.connect();await blocker.query('BEGIN');await blocker.query('UPDATE kitsnode_autobid_admin.connections SET active=false WHERE id=$1',[connectionId]);
      const pending=store.preferences.read({actor,scopeId:connectionId});
      await new Promise(r=>setTimeout(r,100));await blocker.query('COMMIT');blocker.release();
      assert.equal(await pending,null);
      await pool.query('UPDATE kitsnode_autobid_admin.connections SET active=true WHERE id=$1',[connectionId]);
    });
    await t.test('token expiry while waiting for the connection lock rolls back a pending save',async()=>{
      const blocker=await pool.connect();await blocker.query('BEGIN');await blocker.query('SELECT id FROM kitsnode_autobid_admin.connections WHERE id=$1 FOR UPDATE',[connectionId]);
      const operationId=randomUUID();
      const pending=store.preferences.save({actor:{...actor,expiresAtMs:Date.now()+100},scopeId:connectionId,generation:connected.delegationGeneration,operationId,expectedRevision:1,preferences:{...preferences,notes:'must not save'}});
      await new Promise(r=>setTimeout(r,200));await blocker.query('COMMIT');blocker.release();assert.equal(await pending,null);
      assert.equal((await store.preferences.read({actor,scopeId:connectionId})).revision,1);
      assert.equal((await pool.query('SELECT id FROM kitsnode_autobid_admin.operations WHERE id=$1',[operationId])).rows.length,0);
    });
    await t.test('delegation expiry during a connection lock wait denies data after the wait',async()=>{
      await pool.query("UPDATE kitsnode_autobid_admin.connections SET delegation_expires_at=clock_timestamp()+interval '100 milliseconds' WHERE id=$1",[connectionId]);
      const blocker=await pool.connect();await blocker.query('BEGIN');await blocker.query('SELECT id FROM kitsnode_autobid_admin.connections WHERE id=$1 FOR UPDATE',[connectionId]);
      const pending=store.preferences.read({actor,scopeId:connectionId});
      await new Promise(r=>setTimeout(r,200));await blocker.query('COMMIT');blocker.release();assert.equal(await pending,null);
      await pool.query("UPDATE kitsnode_autobid_admin.connections SET delegation_expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[connectionId]);
    });
    await t.test('atomic quota is shared across concurrent server instances and private tables deny API roles',async()=>{
      const otherStore=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:admin});
      const results=await Promise.all(Array.from({length:125},(_,i)=>(i%2?store:otherStore).allowRequest(admin)));
      assert.equal(results.filter(Boolean).length,120);assert.equal(await store.allowRequest(other),false);
      for(const role of ['anon','authenticated','service_role'])assert.equal((await pool.query("SELECT has_table_privilege($1,'kitsnode_autobid_admin.connections','SELECT') AS allowed",[role])).rows[0].allowed,false);
    });
    await t.test('reconnection rotates generations, rejects stale saves and begins a new document revision',async()=>{
      const disconnect={actor,connectionId,operationId:randomUUID(),expectedRevision:1};
      const disconnected=await store.disconnectConnection(disconnect);assert.equal(disconnected.ok,true);
      assert.equal(await store.preferences.read({actor,scopeId:connectionId}),null);
      assert.equal((await store.recordConnection(record)).ok,false);
      const next=await store.recordConnection({...record,operationId:randomUUID(),expectedRevision:2});assert.equal(next.ok,true);assert.notEqual(next.delegationGeneration,connected.delegationGeneration);
      assert.equal((await store.disconnectConnection(disconnect)).ok,false);
      assert.equal(await store.preferences.save({actor,scopeId:connectionId,generation:connected.delegationGeneration,operationId:randomUUID(),expectedRevision:1,preferences}),null);
      const current=await store.preferences.read({actor,scopeId:connectionId});assert.equal(current.revision,0);assert.equal(current.preferences,null);
      assert.equal(await store.productDrafts.read({actor,connectionId,productId:'nad-test'}),null);
      const saved=await store.preferences.save({actor,scopeId:connectionId,generation:next.delegationGeneration,operationId:randomUUID(),expectedRevision:0,preferences});assert.equal(saved.revision,1);
    });
  }finally{await pool.end();}
});
