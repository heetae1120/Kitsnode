// Run only against a disposable local PostgreSQL database initialized with
// permissions-schema-review.sql and account-request-review.sql. This inserts
// test-only users and records. It never connects to a remote database.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createAdvertiserMembershipService} from '../membership.mjs';
const url=new URL(process.env.ADMIN_TEST_DATABASE_URL ?? '');
if (process.env.NODE_ENV==='production'||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||!['postgres:','postgresql:'].includes(url.protocol)) throw Error('disposable_local_database_required');
const pool=new pg.Pool({connectionString:url.toString()});
const ids=[randomUUID(),randomUUID(),randomUUID()], emails=ids.map(id=>`${id}@example.com`);
for(const id of ids) await pool.query('INSERT INTO auth.users(id) VALUES($1)',[id]);
const authClient={auth:{async getUser(token){const i=Number(token);return {data:{user:ids[i]?{id:ids[i],email:emails[i],email_confirmed_at:'2026-01-01',aud:'authenticated'}:null},error:null};}}};
const service=createAdvertiserMembershipService({authClient,pool,inviteBaseUrl:'http://127.0.0.1:4178/accept'});
try {
  const company=await service.createCompany('0','local test');assert.equal(company.ok,true);
  // A valid, verified user from the shared Auth project has no admin company
  // access merely because they can log in to Kitsnode.
  assert.deepEqual((await service.listCompanies('2')).companies,[]);
  assert.equal((await service.listMembers('2',company.companyId)).code,'forbidden');
  assert.equal((await service.listAdRequests('2',company.companyId)).code,'forbidden');
  assert.equal((await service.createInvite('2',company.companyId,emails[1],'ads')).code,'forbidden');
  assert.equal((await service.createAdRequest('2',company.companyId,'12345')).code,'forbidden');
  assert.equal((await service.createAdRequest('0',company.companyId,'12345')).status,'pending');
  assert.equal((await service.createAdRequest('0',company.companyId,'12345')).code,'conflict');
  const invite=await service.createInvite('0',company.companyId,emails[1],'ads');assert.equal(invite.ok,true);
  const raw=new URLSearchParams(new URL(invite.inviteUrl).hash.slice(1)).get('invite');
  assert.equal((await service.acceptInvite('2',raw)).code,'invalid_invitation');
  assert.equal((await service.acceptInvite('1',raw)).ok,true);
  assert.equal((await service.acceptInvite('1',raw)).code,'invalid_invitation');
  assert.equal((await service.listMembers('0',company.companyId)).members.length,2);
  const changes={role:'viewer',status:'removed',canReadAds:false,canReadInventory:false,canEditInventory:false,canEditSharedCalendar:false};
  assert.equal((await service.setMember('0',company.companyId,ids[0],changes)).code,'last_owner');
  assert.equal((await service.setMember('0',company.companyId,ids[1],changes)).ok,true);
  assert.equal((await service.listCompanies('1')).companies.length,0);
  const count=await pool.query('SELECT count(*)::int AS n FROM advertiser_admin_review.audit_events WHERE company_id=$1',[company.companyId]);
  assert.equal(count.rows[0].n,5);
  console.log('isolated PostgreSQL membership integration passed');
} finally {await pool.end();}
