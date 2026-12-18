// Local disposable PostgreSQL only; creates roles and schemas, never live data.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {withVerifiedRlsSubject} from '../rls-context-candidate.mjs';
const url=new URL(process.env.ADMIN_TEST_DATABASE_URL ?? '');
if(process.env.NODE_ENV==='production'||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||!url.pathname.startsWith('/admin_rls_'))throw Error('disposable_local_database_required');
const pool=new pg.Pool({connectionString:url.toString(),max:2}), role='admin_write_tester';
const ownerA=randomUUID(), ownerB=randomUUID(), employee=randomUUID();
const digest=createHash('sha256').update('one-time-test').digest();
try{
 const existing=await pool.query("select to_regnamespace('advertiser_admin_review') as s");if(existing.rows[0].s)throw Error('disposable_empty_database_required');
 const current=(await pool.query('select current_user as name')).rows[0].name;
 await pool.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
 await pool.query(`GRANT ${role} TO "${current.replaceAll('"','""')}"`);
 await pool.query("CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid primary key); CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$");
 await pool.query('INSERT INTO auth.users(id) VALUES($1),($2),($3)',[ownerA,ownerB,employee]);
 await pool.query(await readFile('docs/advertiser-admin/permissions-schema-review.sql','utf8'));
 await pool.query(await readFile('advertiser-admin-server/tests/write-routines-review.sql','utf8'));
 const act=(subject,email,sql,params=[])=>withVerifiedRlsSubject({pool,subject,role,work:async db=>{await db.query("select set_config('request.jwt.claim.email',$1,true)",[email]);return db.query(sql,params);}});
 const companyA=(await act(ownerA,'a@example.com','select advertiser_admin_write_review.create_company($1) id',['회사 A'])).rows[0].id;
 const companyB=(await act(ownerB,'b@example.com','select advertiser_admin_write_review.create_company($1) id',['회사 B'])).rows[0].id;
 const invite=(who,email,cid,mail='staff@example.com')=>act(who,email,'select advertiser_admin_write_review.create_invite($1,$2,$3,$4) id',[cid,mail,'ads',digest]);
 await assert.rejects(invite(ownerA,'a@example.com',companyB),/forbidden/);
 await invite(ownerA,'a@example.com',companyA);
 await assert.rejects(act(ownerB,'b@example.com','select advertiser_admin_write_review.accept_invite($1)',[digest]),/invalid invitation/);
 assert.equal((await act(employee,'staff@example.com','select advertiser_admin_write_review.accept_invite($1) id',[digest])).rows[0].id,companyA);
 await assert.rejects(act(employee,'staff@example.com','select advertiser_admin_write_review.accept_invite($1)',[digest]),/invalid invitation/);
 await assert.rejects(act(employee,'staff@example.com','select * from advertiser_admin_write_review.list_members($1)',[companyA]),/forbidden/);
 assert.equal((await act(ownerA,'a@example.com','select * from advertiser_admin_write_review.list_members($1)',[companyA])).rowCount,2);
 await assert.rejects(act(ownerA,'a@example.com','select * from advertiser_admin_write_review.list_members($1)',[companyB]),/forbidden/);
 const update=(who,email,cid,target,newRole,newStatus,readAds=false,readStock=false,editStock=false,editCalendar=false)=>act(who,email,'select advertiser_admin_write_review.set_member($1,$2,$3,$4,$5,$6,$7,$8)',[cid,target,newRole,newStatus,readAds,readStock,editStock,editCalendar]);
 await assert.rejects(update(ownerA,'a@example.com',companyB,ownerB,'viewer','removed'),/forbidden/);
 await assert.rejects(update(ownerA,'a@example.com',companyA,ownerA,'viewer','removed'),/last owner/);
 await assert.rejects(update(ownerA,'a@example.com',companyA,employee,'viewer','active',false,true,true,false),/invalid/);
 await update(ownerA,'a@example.com',companyA,employee,'viewer','removed');
 await assert.rejects(invite(employee,'staff@example.com',companyA,'x@example.com'),/forbidden/);
 await assert.rejects(act(ownerA,'a@example.com',"update advertiser_admin_review.memberships set role='owner' where user_id=$1",[employee]),/permission denied/);
 // Two active owners race to remove themselves. Company lock serializes both;
 // at most one removal succeeds and a last active owner remains.
 await update(ownerA,'a@example.com',companyA,employee,'owner','active',true,true,false,false);
 const race=await Promise.allSettled([
   update(ownerA,'a@example.com',companyA,ownerA,'viewer','removed'),
   update(employee,'staff@example.com',companyA,employee,'viewer','removed')
 ]);
 assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
 const owners=await pool.query("select count(*)::int n from advertiser_admin_review.memberships where company_id=$1 and role='owner' and status='active'",[companyA]);assert.equal(owners.rows[0].n,1);
 const audit=await pool.query('select count(*)::int n from advertiser_admin_review.audit_events where company_id=$1',[companyA]);assert.equal(audit.rows[0].n,6);
 const ctx=await pool.query("select current_user as role, current_setting('request.jwt.claim.sub',true) as subject,current_setting('request.jwt.claim.email',true) as email");
 assert.equal(ctx.rows[0].role,current);assert.ok(!ctx.rows[0].subject);assert.ok(!ctx.rows[0].email);
 console.log('local membership write routines passed: bootstrap, invite binding/replay, A/B, privilege escalation and last-owner');
}finally{await pool.end();}
