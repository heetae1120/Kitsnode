import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidPersistentAdminService} from './autobid-persistent-admin-service.mjs';
import {createAutobidNodeServer} from './autobid-node-server.mjs';
import {createAutobidRulePreparationStore} from './autobid-rule-preparation-store.mjs';

test('persistent HTTP composition serves a real DB through a loopback listener',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:6});await assertIsolatedAutobidPool(pool);t.after(()=>pool.end());
 const admin=randomUUID(),sid=randomUUID(),owner=randomUUID(),connectionId=randomUUID();
 const actor={id:admin,sessionId:sid};
 await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[admin,owner]);
 await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,admin]);
 await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1');
 await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);
 const store=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:admin});
 const evidence={reference:'synthetic-reviewed-only',termsVersion:'fixture-v1',scope:'READ_ONLY',expiresAt:new Date(Date.now()+3600000).toISOString(),readAllowed:true,configureAllowed:false,writeAllowed:false};
 await store.recordConnection({actor,connectionId,ownerId:owner,customerId:'202',adAccountId:'303',operationId:randomUUID(),expectedRevision:0,evidence});
 const expires=Math.floor(Date.now()/1000)+300,token=['e30',Buffer.from(JSON.stringify({sub:admin,session_id:sid,aud:'authenticated',exp:expires})).toString('base64url'),'synthetic'].join('.');
 let providerReads=0;
 const handle=createAutobidPersistentAdminService({enabled:true,pool,trustedAdminActorId:admin,origin:'https://desktop.invalid',
  authClient:{auth:{getUser:async access=>access===token?{data:{user:{id:admin,aud:'authenticated',is_anonymous:false}}}:{error:true}}},
  getOperatorCredentials:async()=>({apiKey:'operator-fixture',secretKey:'secret-fixture',principalCustomerId:'101'}),
  fetcher:async(url,init)=>{
   providerReads++;assert.equal(init.method,'GET');
   if(url.pathname==='/ad-accounts')return Response.json({content:[{adAccountNo:303,roleName:'READ_ONLY',adAccount:{masterCustomerId:202}}],last:true});
   if(url.pathname==='/ncc/campaigns')return Response.json([{customerId:202,nccCampaignId:'cmp-one',name:'합성 캠페인',status:'ELIGIBLE',campaignTp:'SHOPPING'}]);
   if(url.pathname==='/ncc/adgroups')return Response.json([{customerId:202,nccCampaignId:'cmp-one',nccAdgroupId:'grp-one',name:'합성 그룹',status:'ELIGIBLE',adgroupType:'SHOPPING',bidAmt:300}]);
   if(url.pathname==='/ncc/ads')return Response.json([{customerId:202,nccAdgroupId:'grp-one',nccAdId:'nad-one',type:'SHOPPING_PRODUCT_AD',status:'ELIGIBLE',referenceData:{productName:'합성 상품'},adAttr:{useGroupBidAmt:false,bidAmt:300}}]);
   throw Error('unexpected provider request');
  }});
 const server=createAutobidNodeServer({handle,publicOrigin:'https://server.invalid'}),port=await server.listen();t.after(()=>server.close());
 const request=(path,body={},bearer=token)=>fetch(`http://127.0.0.1:${port}${path}`,{method:'POST',headers:{origin:'https://desktop.invalid',authorization:`Bearer ${bearer}`,'content-type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await request('/api/admin/session')).status,200);
 const listed=await (await request('/api/advertiser-accounts',{action:'list',cursor:null})).json();
 assert.equal(listed.ok,true);assert.deepEqual(listed.items.find(row=>row.connectionId===connectionId),{connectionId,accountSuffix:'0303'});
 const initial=await (await request('/api/advertiser-requests',{action:'read',scopeId:connectionId})).json();
 assert.equal(initial.revision,0);
 const preferences={days:[0],startMinute:540,endMinute:1080,minBid:50,maxBid:1000,dailyBudget:10000,notes:'실제 DB 합성 저장'};
 const save={action:'save',scopeId:connectionId,generation:initial.generation,operationId:randomUUID(),expectedRevision:0,preferences};
 // The opt-in belongs to the designated program composition, not the public
 // store default or a submitted document. Read-only provider access is intact.
 assert.equal(await store.preferences.save({actor,scopeId:connectionId,generation:initial.generation,operationId:randomUUID(),expectedRevision:0,preferences}),null);
 assert.equal((await request('/api/advertiser-requests',save)).status,200);
 assert.deepEqual((await (await request('/api/advertiser-requests',{action:'read',scopeId:connectionId})).json()).preferences,preferences);
 const catalog=await request('/api/admin/catalog',{action:'campaigns',connectionId});assert.equal(catalog.status,200);assert.equal(providerReads,2);
 const productQuery={action:'products',connectionId,campaignId:'cmp-one',groupId:'grp-one'};
 const products=await request('/api/admin/catalog',productQuery);assert.equal(products.status,200);
 assert.equal((await products.json()).items[0].id,'nad-one');assert.equal(providerReads,6);
 const draftIdentity={action:'read',connectionId,productId:'nad-one'};
 const initialDraft=await (await request('/api/autobid-product-drafts',draftIdentity)).json();assert.equal(initialDraft.revision,0);
 const settings={minBid:50,maxBid:1000,maxChange:100,dailyBudget:10000,windows:[{day:0,startMinute:540,endMinute:1080,pcRank:1,mobileRank:2,maxBid:800}]};
 assert.equal((await request('/api/autobid-product-drafts',{action:'save',connectionId,productId:'nad-one',generation:initialDraft.generation,operationId:randomUUID(),expectedRevision:0,settings})).status,200);
 assert.deepEqual((await (await request('/api/autobid-product-drafts',draftIdentity)).json()).settings,settings);
 assert.equal(await store.productDrafts.save({actor,connectionId,productId:'nad-one',generation:initialDraft.generation,operationId:randomUUID(),expectedRevision:1,settings}),null);
 const flags=(await pool.query('SELECT read_allowed,configure_allowed,write_allowed FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId])).rows[0];
 assert.deepEqual(flags,{read_allowed:true,configure_allowed:false,write_allowed:false});
 if((await pool.query("SELECT to_regprocedure('kitsnode_autobid_admin.rule_preparation(uuid,uuid,bigint,uuid,text,text,jsonb,jsonb)') IS NOT NULL AS present")).rows[0].present){
  const preparation=createAutobidRulePreparationStore({enabled:true,pool,trustedAdminActorId:admin});
  const target={actor:{...actor,expiresAtMs:expires*1000},connectionId,productId:'nad-one'};
  assert.equal(await preparation.call({...target,action:'context'}),null);
  assert.equal(await preparation.call({...target,action:'prepare'}),null);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM kitsnode_autobid_execution.rule_preparations WHERE connection_id=$1',[connectionId])).rows[0].n,0);
 }
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM kitsnode_autobid_execution.rules WHERE connection_id=$1',[connectionId])).rows[0].n,0);
 assert.equal((await request('/api/autobid-product-drafts',{...draftIdentity,productId:'nad-unverified'})).status,409);
 assert.equal((await request('/api/admin/start',{})).status,404);
 assert.equal((await request('/api/admin/session',{},'forged-token')).status,401);
 await t.test('expired existing connection remains metadata-only for renewal while all reads stay blocked',async()=>{
  await pool.query("UPDATE kitsnode_autobid_admin.connections SET delegation_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[connectionId]);
  assert.equal((await store.listConnections({actor,accessibleOnly:true})).items.some(row=>row.id===connectionId),false);
  assert.equal((await store.listConnections({actor,accessibleOnly:true,includeExpiredMetadata:true})).items.some(row=>row.id===connectionId),true);
  assert.equal(await store.listConnections({actor,includeExpiredMetadata:true}),null);
  const listing=await request('/api/advertiser-accounts',{action:'list',cursor:null});assert.equal(listing.status,200);assert.deepEqual((await listing.json()).items.find(row=>row.connectionId===connectionId),{connectionId,accountSuffix:'0303',delegationExpired:true});
  const beforeReads=providerReads;
  for(const capability of ['read','configure','write'])assert.equal(await store.authorize({actor,connectionId,capability}),null);
  assert.notEqual((await request('/api/admin/catalog',{action:'campaigns',connectionId})).status,200);
  assert.notEqual((await request('/api/advertiser-requests',{action:'read',scopeId:connectionId})).status,200);
  assert.notEqual((await request('/api/autobid-product-drafts',draftIdentity)).status,200);
  assert.equal(providerReads,beforeReads);
  await pool.query('UPDATE kitsnode_autobid_admin.connections SET read_allowed=false WHERE id=$1',[connectionId]);
  assert.equal((await (await request('/api/advertiser-accounts',{action:'list',cursor:null})).json()).items.some(row=>row.connectionId===connectionId),false);
  await pool.query('UPDATE kitsnode_autobid_admin.connections SET read_allowed=true WHERE id=$1',[connectionId]);
  await pool.query("UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id=$1",[owner]);
  assert.equal((await (await request('/api/advertiser-accounts',{action:'list',cursor:null})).json()).items.some(row=>row.connectionId===connectionId),false);
  await pool.query('UPDATE auth.users SET banned_until=NULL WHERE id=$1',[owner]);
  await pool.query('INSERT INTO kitsnode_member_private.deletion_access_blocks(subject_id,request_id) VALUES($1,$2)',[owner,randomUUID()]);
  assert.equal((await (await request('/api/advertiser-accounts',{action:'list',cursor:null})).json()).items.some(row=>row.connectionId===connectionId),false);
  await pool.query('DELETE FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=$1',[owner]);
  assert.equal((await (await request('/api/advertiser-accounts',{action:'list',cursor:null})).json()).items.some(row=>row.connectionId===connectionId),true);
 });
 await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);
 assert.equal((await request('/api/advertiser-accounts',{action:'list',cursor:null})).status,401);
 assert.equal((await request('/api/advertiser-requests',{...save,operationId:randomUUID(),expectedRevision:1})).status,401);
 assert.equal((await pool.query('SELECT revision FROM kitsnode_autobid_admin.preferences WHERE connection_id=$1',[connectionId])).rows[0].revision,'1');
});
