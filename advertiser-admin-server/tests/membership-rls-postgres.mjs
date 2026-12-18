// Disposable LOCAL database ONLY. This is a narrow RLS write experiment;
// it does not implement owner bootstrap, invitations, or production policies.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {createAdvertiserMembershipService} from '../membership.mjs';
import {withVerifiedRlsSubject} from '../rls-context-candidate.mjs';
const url=new URL(process.env.ADMIN_TEST_DATABASE_URL ?? '');
if(process.env.NODE_ENV==='production'||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||!url.pathname.startsWith('/admin_rls_'))throw Error('disposable_local_database_required');
const pool=new pg.Pool({connectionString:url.toString(),max:1});
const role='rls_actor_'+randomBytes(6).toString('hex');
const a=randomUUID(),b=randomUUID(),companyA=randomUUID(),companyB=randomUUID();
let createdRole=false;
try {
  const exists=await pool.query("select to_regnamespace('advertiser_admin_review') as schema");
  if(exists.rows[0].schema) throw Error('disposable_empty_database_required');
  const current=(await pool.query('select current_user as name')).rows[0].name;
  await pool.query(`CREATE ROLE "${role}" NOLOGIN NOSUPERUSER NOBYPASSRLS`);createdRole=true;
  await pool.query(`GRANT "${role}" TO "${current.replaceAll('"','""')}"`);
  await pool.query('CREATE SCHEMA advertiser_admin_review');
  await pool.query(`CREATE TABLE advertiser_admin_review.companies(id uuid primary key,name text not null,status text not null)`);
  await pool.query(`CREATE TABLE advertiser_admin_review.memberships(company_id uuid,user_id uuid,role text,status text,can_read_ads boolean default false,can_read_inventory boolean default false,can_edit_inventory boolean default false,can_edit_shared_calendar boolean default false,primary key(company_id,user_id))`);
  await pool.query(`CREATE TABLE advertiser_admin_review.ad_connection_requests(id uuid primary key,company_id uuid,requested_by uuid,customer_id text,status text,created_at timestamptz default now())`);
  await pool.query(`CREATE TABLE advertiser_admin_review.audit_events(id uuid primary key,company_id uuid,actor_user_id uuid,action text,outcome text)`);
  await pool.query(`INSERT INTO advertiser_admin_review.companies VALUES($1,'A','active'),($2,'B','active')`,[companyA,companyB]);
  await pool.query(`INSERT INTO advertiser_admin_review.memberships(company_id,user_id,role,status) VALUES($1,$2,'owner','active'),($3,$4,'owner','active')`,[companyA,a,companyB,b]);
  await pool.query(`GRANT USAGE ON SCHEMA advertiser_admin_review TO "${role}"`);
  await pool.query(`GRANT SELECT ON advertiser_admin_review.memberships TO "${role}"`);
  await pool.query(`GRANT SELECT,UPDATE ON advertiser_admin_review.companies TO "${role}"`);
  await pool.query(`GRANT SELECT,INSERT ON advertiser_admin_review.ad_connection_requests TO "${role}"`);
  await pool.query(`GRANT INSERT ON advertiser_admin_review.audit_events TO "${role}"`);
  for(const t of ['companies','memberships','ad_connection_requests','audit_events']) {await pool.query(`ALTER TABLE advertiser_admin_review.${t} ENABLE ROW LEVEL SECURITY`);await pool.query(`ALTER TABLE advertiser_admin_review.${t} FORCE ROW LEVEL SECURITY`);}
  const subject="nullif(current_setting('request.jwt.claim.sub',true),'')::uuid";
  const owner=`EXISTS (SELECT 1 FROM advertiser_admin_review.memberships m WHERE m.company_id=companies.id AND m.user_id=${subject} AND m.status='active' AND m.role='owner')`;
  const ownerRequest=`EXISTS (SELECT 1 FROM advertiser_admin_review.memberships m WHERE m.company_id=ad_connection_requests.company_id AND m.user_id=${subject} AND m.status='active' AND m.role='owner')`;
  const ownerAudit=`EXISTS (SELECT 1 FROM advertiser_admin_review.memberships m WHERE m.company_id=audit_events.company_id AND m.user_id=${subject} AND m.status='active' AND m.role='owner')`;
  await pool.query(`CREATE POLICY own_membership ON advertiser_admin_review.memberships FOR SELECT TO "${role}" USING (user_id=${subject} AND status='active')`);
  await pool.query(`CREATE POLICY own_company_select ON advertiser_admin_review.companies FOR SELECT TO "${role}" USING (${owner})`);
  await pool.query(`CREATE POLICY own_company_lock ON advertiser_admin_review.companies FOR UPDATE TO "${role}" USING (${owner}) WITH CHECK (${owner})`);
  await pool.query(`CREATE POLICY own_request_read ON advertiser_admin_review.ad_connection_requests FOR SELECT TO "${role}" USING (${ownerRequest})`);
  await pool.query(`CREATE POLICY own_request_insert ON advertiser_admin_review.ad_connection_requests FOR INSERT TO "${role}" WITH CHECK (requested_by=${subject} AND status='pending' AND ${ownerRequest})`);
  await pool.query(`CREATE POLICY own_audit_insert ON advertiser_admin_review.audit_events FOR INSERT TO "${role}" WITH CHECK (actor_user_id=${subject} AND ${ownerAudit})`);
  const authClient={auth:{async getUser(token){const id=token==='a'?a:token==='b'?b:null;return {data:{user:id?{id,email:`${token}@example.com`,email_confirmed_at:'2026-01-01',aud:'authenticated'}:null},error:null};}}};
  const service=createAdvertiserMembershipService({authClient,pool,inviteBaseUrl:'http://127.0.0.1:4178',runTransaction:({pool,subject,work})=>withVerifiedRlsSubject({pool,subject,role,work})});
  assert.deepEqual((await service.listCompanies('a')).companies.map(c=>c.id),[companyA]);
  assert.deepEqual((await service.listCompanies('b')).companies.map(c=>c.id),[companyB]);
  assert.equal((await service.createAdRequest('a',companyB,'12345')).code,'forbidden');
  assert.equal((await service.createAdRequest('a',companyA,'12345')).status,'pending');
  await assert.rejects(withVerifiedRlsSubject({pool,subject:a,role,work:db=>db.query("INSERT INTO advertiser_admin_review.ad_connection_requests(id,company_id,requested_by,customer_id,status) VALUES($1,$2,$3,'54321','pending')",[randomUUID(),companyB,a])}),/row-level security/);
  await pool.query("UPDATE advertiser_admin_review.memberships SET status='removed' WHERE user_id=$1",[a]);
  assert.equal((await service.createAdRequest('a',companyA,'99999')).code,'forbidden');
  assert.deepEqual((await service.listCompanies('a')).companies,[]);
  assert.equal((await service.listAdRequests('b',companyB)).requests.length,0);
  console.log('isolated membership service RLS request/write test passed; bootstrap and invitations not covered');
} finally {
  await pool.end();
}
