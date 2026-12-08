import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidPersistentAdminService} from './autobid-persistent-admin-service.mjs';
import {createAutobidNodeServer} from './autobid-node-server.mjs';
import {managedConnectionStandingPolicy} from './autobid-managed-connection-policy.mjs';
test('persistent HTTP manages a readonly advertiser through genuine JWT subject/session checks and an ordinary DB role',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const owner=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:4});await assertIsolatedAutobidPool(owner);let runtime,server;
 const admin=randomUUID(),sid=randomUUID(),role='managed_http_'+randomUUID().replaceAll('-','');let enrolledId;
 const previous=(await owner.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 t.after(async()=>{try{await server?.close();await runtime?.end();await owner.query('UPDATE kitsnode_autobid_execution.gate SET enabled=false');await owner.query('DELETE FROM kitsnode_autobid_admin.operations WHERE actor_id=$1',[admin]);await owner.query('DELETE FROM kitsnode_autobid_admin.request_limits WHERE actor_id=$1',[admin]);if(enrolledId)await owner.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1',[enrolledId]);await owner.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);await owner.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[admin]);await owner.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[previous.ready,previous.version]);await owner.query('DELETE FROM auth.users WHERE id=$1',[admin]);await owner.query('DROP ROLE IF EXISTS '+role);await owner.query('DROP FUNCTION IF EXISTS kitsnode_autobid_admin.managed_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid)');}finally{await owner.end();}});
 await owner.query(await readFile(new URL('../../supabase/migrations/20261202105356_autobid_managed_connection.sql',import.meta.url),'utf8'));
 await owner.query('CREATE ROLE '+role+' LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION; GRANT kitsnode_autobid_config_server TO '+role);
 const uri=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);uri.username=role;runtime=new pg.Pool({connectionString:uri.href,max:3});
 await owner.query('INSERT INTO auth.users(id) VALUES($1)',[admin]);await owner.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,admin]);await owner.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);await owner.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 const exp=Math.floor(Date.now()/1000)+3600,token=['e30',Buffer.from(JSON.stringify({sub:admin,session_id:sid,aud:'authenticated',exp})).toString('base64url'),'synthetic'].join('.');let reads=0,providerUnavailable=false;
 const handle=createAutobidPersistentAdminService({enabled:true,pool:runtime,trustedAdminActorId:admin,origin:'https://desktop.invalid',
  authClient:{auth:{getUser:async access=>access===token?{data:{user:{id:admin,aud:'authenticated',is_anonymous:false}}}:{error:true}}},
  getOperatorCredentials:async()=>({apiKey:'SYNTHETIC',secretKey:'SYNTHETIC',principalCustomerId:'957101'}),
  fetcher:async(url,init)=>{assert.equal(init.method,'GET');assert.equal(init.headers['X-Customer'],'957101');assert.ok(['/ad-accounts','/manager-accounts'].includes(url.pathname));reads++;if(providerUnavailable)throw Error('synthetic outage');return Response.json({content:url.pathname==='/manager-accounts'?[]:[{adAccountNo:957303,roleName:'MASTER',adAccount:{masterCustomerId:957202,name:'synthetic advertiser'}}],last:true});},
  performanceReportsEnabled:false,performanceHistoryEnabled:false,performanceCollectionEnabled:false,dailyBudgetEnabled:false,executionControlEnabled:false,rulePreparationEnabled:false});
 server=createAutobidNodeServer({handle,publicOrigin:'https://server.invalid'});const port=await server.listen();
 const request=(path,body,bearer=token)=>fetch(`http://127.0.0.1:${port}${path}`,{method:'POST',headers:{origin:'https://desktop.invalid',authorization:`Bearer ${bearer}`,'content-type':'application/json'},body:JSON.stringify(body)});
 const managed=body=>request('/api/admin/connections',body);
 assert.equal((await request('/api/admin/session',{})).status,200);
 const discovered=await (await managed({action:'discover'})).json();assert.equal(discovered.ok,true);assert.equal(discovered.items.length,1);
 const preview=await managed({action:'review',mode:'connect',adAccountId:'957303',customerId:'957202'});assert.equal(preview.status,200);const review=(await preview.json()).review;enrolledId=review.connectionId;assert.equal('sessionId' in review,false);assert.deepEqual(review.evidence,managedConnectionStandingPolicy);assert.ok(review.expiresAtMs<=Date.now()+120000);
 assert.equal((await managed({action:'apply',operationId:randomUUID(),review:{...review,customerId:'957204'}})).status,403);
 const applied=await managed({action:'apply',operationId:randomUUID(),review});assert.equal(applied.status,200);assert.equal((await applied.json()).ok,true);
 const listed=await (await request('/api/advertiser-accounts',{action:'list',cursor:null})).json();assert.deepEqual(listed.items,[{connectionId:review.connectionId,adAccountId:'957303',customerId:'957202',accountSuffix:'7303'}]);
 const row=(await owner.query('SELECT active,read_allowed,configure_allowed,write_allowed,owner_id FROM kitsnode_autobid_admin.connections WHERE id=$1',[review.connectionId])).rows[0];assert.deepEqual(row,{active:true,read_allowed:true,configure_allowed:false,write_allowed:false,owner_id:admin});
 await owner.query('UPDATE kitsnode_autobid_execution.gate SET enabled=true');providerUnavailable=true;const before=reads;
 const disconnect=await (await managed({action:'review',mode:'disconnect',connectionId:review.connectionId})).json();assert.equal(disconnect.ok,true);
 assert.equal((await managed({action:'apply',operationId:randomUUID(),review:disconnect.review})).status,200);assert.equal(reads,before);
 assert.deepEqual((await (await request('/api/advertiser-accounts',{action:'list',cursor:null})).json()).items,[]);
 await owner.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);assert.equal((await managed({action:'discover'})).status,401);
 assert.equal((await owner.query('SELECT count(*)::int AS n FROM kitsnode_autobid_execution.attempts')).rows[0].n,0);
});
