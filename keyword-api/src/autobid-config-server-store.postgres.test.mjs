import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidPersistentAdminService} from './autobid-persistent-admin-service.mjs';

test('nonowner configuration role authenticates, saves drafts and disconnects without Auth or delegation mutation privileges',{
 skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000,
},async t=>{
 const ownerPool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:3});
 await assertIsolatedAutobidPool(ownerPool);
 const role='autobid_config_fixture_'+randomUUID().replaceAll('-','');
 assert.match(role,/^autobid_config_fixture_[a-f0-9]{32}$/);
 let rolePool,created=false;
 t.after(async()=>{try{await rolePool?.end();if(created)await ownerPool.query(`DROP ROLE ${role}`);}finally{await ownerPool.end();}});
 await ownerPool.query(`CREATE ROLE ${role} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION; GRANT kitsnode_autobid_config_server TO ${role}`);created=true;
 const uri=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);uri.username=role;
 rolePool=new pg.Pool({connectionString:uri.href,max:3});
 const admin=randomUUID(),owner=randomUUID(),sid=randomUUID(),connectionId=randomUUID();
 const actor={id:admin,sessionId:sid};
 await ownerPool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[admin,owner]);
 await ownerPool.query("INSERT INTO auth.sessions(id,user_id,not_after) VALUES($1,$2,clock_timestamp()+interval '1 hour')",[sid,admin]);
 await ownerPool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);
 await ownerPool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 const ownerStore=createAutobidAdminPostgresStore({enabled:true,pool:ownerPool,trustedAdminActorId:admin});
 const customerId=BigInt('0x'+connectionId.replaceAll('-','').slice(0,12)).toString();
 const record={actor,connectionId,ownerId:owner,customerId,adAccountId:(BigInt(customerId)+1n).toString(),operationId:randomUUID(),expectedRevision:0,
  evidence:{reference:'isolated-reviewed-evidence',termsVersion:'fixture-v1',scope:'configuration-only fixture',expiresAt:new Date(Date.now()+3600000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:false}};
 const seeded=await ownerStore.recordConnection(record);assert.equal(seeded.ok,true);
 const store=createAutobidAdminPostgresStore({enabled:true,pool:rolePool,trustedAdminActorId:admin});
 assert.equal((await store.administratorState({actorId:admin,sessionId:sid})).active,true);
 assert.equal((await store.listConnections({actor,accessibleOnly:true})).items.some(x=>x.id===connectionId),true);
 assert.equal(await store.allowRequest(admin),true);
 const initial=await store.preferences.read({actor,scopeId:connectionId});assert.equal(initial.revision,0);
 const preferences={days:[1],startMinute:540,endMinute:1080,minBid:50,maxBid:1000,dailyBudget:10000,notes:'isolated setting'};
 const save={actor,scopeId:connectionId,generation:initial.generation,expectedRevision:0,operationId:randomUUID(),preferences};
 assert.equal((await store.preferences.save(save)).revision,1);
 assert.equal((await store.preferences.save(save)).replayed,true);
 assert.deepEqual((await store.preferences.read({actor,scopeId:connectionId})).preferences,preferences);
 const binding=await store.authorize({actorId:admin,sessionId:sid,connectionId});
 assert.equal(await store.recordCatalogTargets({actor,binding,campaignId:'cmp-fixture',groupId:'grp-fixture',productIds:['nad-fixture'],verifiedUntil:new Date(Date.now()+300000).toISOString()}),true);
 const draft=await store.productDrafts.read({actor,connectionId,productId:'nad-fixture'});
 const settings={minBid:50,maxBid:1000,maxChange:100,dailyBudget:10000,windows:[{day:1,startMinute:540,endMinute:1080,pcRank:1,mobileRank:2,maxBid:800}]};
 assert.equal((await store.productDrafts.save({actor,connectionId,productId:'nad-fixture',generation:draft.generation,expectedRevision:0,operationId:randomUUID(),settings})).revision,1);
 assert.deepEqual((await store.productDrafts.read({actor,connectionId,productId:'nad-fixture'})).settings,settings);
 const token=['e30',Buffer.from(JSON.stringify({sub:admin,session_id:sid,aud:'authenticated',exp:Math.floor(Date.now()/1000)+300})).toString('base64url'),'synthetic'].join('.');
 let providerCalls=0;
 const service=createAutobidPersistentAdminService({enabled:true,pool:rolePool,trustedAdminActorId:admin,origin:'https://desktop.invalid',
  authClient:{auth:{getUser:async access=>access===token?{data:{user:{id:admin,aud:'authenticated',is_anonymous:false}}}:{error:true}}},
  getOperatorCredentials:async()=>{providerCalls++;throw Error('provider forbidden');},fetcher:async()=>{providerCalls++;throw Error('provider forbidden');}});
 const request=()=>new Request('https://server.invalid/api/admin/session',{method:'POST',headers:{origin:'https://desktop.invalid',authorization:`Bearer ${token}`,'content-type':'application/json'},body:'{}'});
 assert.equal((await service(request())).status,200);assert.equal(providerCalls,0);
 for(const sql of ['SELECT id FROM auth.users','UPDATE auth.users SET banned_until=NULL','SELECT subject_id FROM kitsnode_member_private.protected_admin_subjects','UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=false','UPDATE kitsnode_autobid_admin.connections SET write_allowed=true','UPDATE kitsnode_autobid_execution.gate SET enabled=true']){
  await assert.rejects(rolePool.query(sql),error=>error.code==='42501');
 }
 await assert.rejects(store.recordConnection({...record,operationId:randomUUID(),expectedRevision:1}),error=>error.code==='42501');
 const disconnect={actor,connectionId,expectedRevision:1,operationId:randomUUID()};
 const stopped=await store.disconnectConnection(disconnect);assert.equal(stopped.ok,true);assert.equal(stopped.revision,2);assert.equal(stopped.lifecycle,'retained');
 assert.equal((await store.disconnectConnection(disconnect)).replayed,true);
 assert.equal(await store.preferences.read({actor,scopeId:connectionId}),null);
 await ownerPool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);
 assert.equal((await service(request())).status,401);
 assert.equal(providerCalls,0);
});
