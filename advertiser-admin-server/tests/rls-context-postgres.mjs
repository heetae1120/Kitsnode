// Run only with an empty disposable LOCAL Postgres cluster, not production.
// The test intentionally creates roles/schema and data, then drops them.
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import pg from 'pg';
import {withVerifiedRlsSubject} from '../rls-context-candidate.mjs';
const url=new URL(process.env.ADMIN_TEST_DATABASE_URL ?? '');
if(process.env.NODE_ENV==='production'||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||!['postgres:','postgresql:'].includes(url.protocol)) throw Error('disposable_local_database_required');
const suffix=randomBytes(6).toString('hex'), schema=`rls_test_${suffix}`, role=`rls_actor_${suffix}`;
const pool=new pg.Pool({connectionString:url.toString(),max:1});
const a=randomUUID(),b=randomUUID(),companyA=randomUUID(),companyB=randomUUID();
let madeRole=false,madeSchema=false;
try {
  const current=(await pool.query('select current_user as name')).rows[0].name;
  await pool.query(`CREATE ROLE "${role}" NOLOGIN NOSUPERUSER NOBYPASSRLS`); madeRole=true;
  await pool.query(`GRANT "${role}" TO "${current.replaceAll('"','""')}"`);
  await pool.query(`CREATE SCHEMA "${schema}"`); madeSchema=true;
  await pool.query(`CREATE TABLE "${schema}".membership (company_id uuid NOT NULL, user_id uuid NOT NULL, active boolean NOT NULL, PRIMARY KEY(company_id,user_id))`);
  await pool.query(`CREATE TABLE "${schema}".metric (company_id uuid NOT NULL, value text NOT NULL)`);
  await pool.query(`INSERT INTO "${schema}".membership VALUES ($1,$2,true),($3,$4,true)`,[companyA,a,companyB,b]);
  await pool.query(`INSERT INTO "${schema}".metric VALUES ($1,'company-a'),($2,'company-b')`,[companyA,companyB]);
  await pool.query(`GRANT USAGE ON SCHEMA "${schema}" TO "${role}"`);
  await pool.query(`GRANT SELECT ON "${schema}".membership,"${schema}".metric TO "${role}"`);
  for (const table of ['membership','metric']) {await pool.query(`ALTER TABLE "${schema}".${table} ENABLE ROW LEVEL SECURITY`);await pool.query(`ALTER TABLE "${schema}".${table} FORCE ROW LEVEL SECURITY`);}
  await pool.query(`CREATE POLICY own_membership ON "${schema}".membership FOR SELECT TO "${role}" USING (active AND user_id=NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid)`);
  await pool.query(`CREATE POLICY member_metric ON "${schema}".metric FOR SELECT TO "${role}" USING (EXISTS (SELECT 1 FROM "${schema}".membership m WHERE m.company_id=metric.company_id AND m.active AND m.user_id=NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid))`);
  const read=subject=>withVerifiedRlsSubject({pool,subject,role,work:db=>db.query(`SELECT company_id,value FROM "${schema}".metric ORDER BY value`)});
  assert.deepEqual((await read(a)).rows.map(row=>row.value),['company-a']);
  assert.deepEqual((await read(b)).rows.map(row=>row.value),['company-b']);
  // A client-supplied B company identifier cannot expand A's RLS visibility.
  const forced=await withVerifiedRlsSubject({pool,subject:a,role,work:db=>db.query(`SELECT value FROM "${schema}".metric WHERE company_id=$1`,[companyB])});
  assert.equal(forced.rowCount,0);
  // max:1 makes every request reuse the same connection. Verify SET LOCAL is
  // cleared after success AND rollback, and role reverts at the transaction end.
  let reset=await pool.query("SELECT current_user as name,current_setting('request.jwt.claim.sub',true) as subject");
  assert.equal(reset.rows[0].name,current); assert.ok(!reset.rows[0].subject);
  await assert.rejects(withVerifiedRlsSubject({pool,subject:a,role,work:async()=>{throw Error('rollback');}}));
  reset=await pool.query("SELECT current_user as name,current_setting('request.jwt.claim.sub',true) as subject");
  assert.equal(reset.rows[0].name,current); assert.ok(!reset.rows[0].subject);
  await pool.query(`UPDATE "${schema}".membership SET active=false WHERE user_id=$1`,[a]);
  assert.equal((await read(a)).rowCount,0);
  assert.deepEqual((await read(b)).rows.map(row=>row.value),['company-b']);
  await assert.rejects(withVerifiedRlsSubject({pool,subject:'invalid',role,work:()=>{throw Error('unreachable');}}),/invalid_input/);
  console.log('isolated PostgreSQL RLS context, tenant isolation, pooling and revocation passed');
} finally {
  if(madeSchema) await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
  if(madeRole) await pool.query(`DROP ROLE "${role}"`);
  await pool.end();
}
