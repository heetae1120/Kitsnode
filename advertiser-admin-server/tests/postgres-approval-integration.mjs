// Disposable localhost database only. Source connections below are mock data.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createAdvertiserMembershipService} from '../membership.mjs';
import {createAdvertiserApprovalService} from '../approval.mjs';
const url=new URL(process.env.ADMIN_TEST_DATABASE_URL ?? '');
if(process.env.NODE_ENV==='production'||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||!['postgres:','postgresql:'].includes(url.protocol)) throw Error('disposable_local_database_required');
const pool=new pg.Pool({connectionString:url.toString()});
try {
 // Schema must not exist: never replace a real autobid schema.
 if ((await pool.query("select 1 from information_schema.schemata where schema_name='kitsnode_autobid_admin'")).rowCount) throw Error('test_source_schema_already_exists');
 await pool.query('create schema kitsnode_autobid_admin');
 await pool.query('create table kitsnode_autobid_admin.connections(id uuid primary key,customer_id text,ad_account_id text,revision bigint,connection_generation uuid,delegation_generation uuid,active boolean,read_allowed boolean,delegation_expires_at timestamptz)');
 const owner=randomUUID(),operator=randomUUID(),connection=randomUUID(),gen=randomUUID(),del=randomUUID();
 for(const id of [owner,operator]) await pool.query('insert into auth.users(id) values($1)',[id]);
 await pool.query('insert into kitsnode_autobid_admin.connections values($1,$2,$3,$4,$5,$6,true,true,null)',[connection,'314159','24680',1,gen,del]);
 const auth={auth:{async getUser(){return {data:{user:{id:owner,email:'owner@example.com',email_confirmed_at:'2026-01-01',aud:'authenticated'}},error:null};}}};
 const member=createAdvertiserMembershipService({authClient:auth,pool,inviteBaseUrl:'http://127.0.0.1:4178/'});
 const company=await member.createCompany('x','local approval test');assert.equal(company.ok,true);
 const req=await member.createAdRequest('x',company.companyId,'314159');assert.equal(req.ok,true);
 const deps={pool,verifySession:async()=>({id:operator}),verifyOperator:async id=>id===operator,verifyEvidence:async input=>({...input,verified:true,expiresAt:'2099-01-01T00:00:00Z'})};
 const service=createAdvertiserApprovalService(deps);
 const result=await service.approve('token',req.requestId,connection,'proof_ref_1234567890');assert.equal(result.ok,true);
 const row=await pool.query('select approval_status,external_connection_id from advertiser_admin_review.ad_connections where id=$1',[result.mappingId]);assert.equal(row.rows[0].approval_status,'approved');assert.equal(row.rows[0].external_connection_id,connection);
 assert.equal((await service.approve('token',req.requestId,connection,'proof_ref_1234567890')).code,'not_found');
 const company2=await member.createCompany('x','second local company');
 const req2=await member.createAdRequest('x',company2.companyId,'314159');
 assert.equal((await service.approve('token',req2.requestId,connection,'proof_ref_1234567890')).code,'already_connected');
 assert.equal((await service.revoke('token',req.requestId)).ok,true);
 const revoked=await pool.query('select approval_status,revoked_at from advertiser_admin_review.ad_connections where id=$1',[result.mappingId]);assert.equal(revoked.rows[0].approval_status,'revoked');assert.ok(revoked.rows[0].revoked_at);
 const audits=await pool.query("select count(*)::int n from advertiser_admin_review.audit_events where company_id=$1 and action in ('advertising_connection.approved','advertising_connection.revoked')",[company.companyId]);assert.equal(audits.rows[0].n,2);
 console.log('isolated PostgreSQL approval integration passed');
} finally {await pool.end();}
