import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile,realpath} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {provisionAdminStandalone} from '../../scripts/provision-admin-standalone.mjs';
import {createRuntimeCredentials} from './autobid-runtime-credentials.mjs';

test('fresh standalone profile issues a recoverable restricted role with real SCRAM password authentication',{
 skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000,
},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:3});
 await assertIsolatedAutobidPool(pool);
 let runtimePool,hbaFile,originalHba,hbaChanged=false,created=false;
 t.after(async()=>{try{
  await runtimePool?.end();
  if(hbaChanged){await writeFile(hbaFile,originalHba);await pool.query('SELECT pg_reload_conf()');}
  if(created)await pool.query('DROP ROLE kitsnode_autobid_runtime');
 }finally{await pool.end();}});
 const administrator=randomUUID();await pool.query('INSERT INTO auth.users(id) VALUES($1)',[administrator]);
 const installed=await provisionAdminStandalone({pool,trustedAdminActorId:administrator,apply:true});assert.equal(installed.ok,true);
 let staged,activated=false,discarded=false;
 const issued=await createRuntimeCredentials({pool,trustedProjectRef:'fixture',sourceConnectionUrl:process.env.KITS_AUTOBID_TEST_DB_URL,
  storeSecret:async value=>{staged=value;return {commit:async()=>{activated=true;},rollback:async()=>{discarded=true;}};}});
 assert.equal(issued.ok,true,JSON.stringify(issued));created=true;assert.equal(activated,true);assert.equal(discarded,false);
 const state=(await pool.query("SELECT r.rolname,r.rolcanlogin,r.rolsuper,r.rolbypassrls,r.rolcreatedb,r.rolcreaterole,r.rolreplication,r.rolconnlimit,a.rolpassword,shobj_description(r.oid,'pg_authid') AS marker FROM pg_roles r JOIN pg_authid a ON a.oid=r.oid WHERE r.rolname='kitsnode_autobid_runtime'")).rows[0];
 assert.equal(state.rolcanlogin,true);assert.equal(state.rolconnlimit,6);assert.equal(state.rolsuper||state.rolbypassrls||state.rolcreatedb||state.rolcreaterole||state.rolreplication,false);
 assert.ok(/^SCRAM-SHA-256\$4096:/.test(state.rolpassword));assert.ok(state.marker.startsWith(`kitsnode_runtime_v1:${issued.operationId}:`));
 const memberships=(await pool.query("SELECT parent.rolname,m.admin_option FROM pg_auth_members m JOIN pg_roles parent ON parent.oid=m.roleid JOIN pg_roles member ON member.oid=m.member WHERE member.rolname='kitsnode_autobid_runtime'")).rows;
 assert.deepEqual(memberships,[{rolname:'kitsnode_autobid_config_server',admin_option:false}]);
 // This marker-verified fresh cluster uses trust by default. Change only this
 // generated role's loopback rule so success proves the password, not trust.
 const candidate=(await pool.query('SHOW hba_file')).rows[0].hba_file;
 hbaFile=await realpath(candidate);
 const base=await realpath(process.platform==='win32'?path.join(process.env.PUBLIC||'C:\\Users\\Public','kitsnode-autobid-test-temp'):os.tmpdir());
 const dataDirectory=path.dirname(hbaFile),clusterDirectory=path.dirname(dataDirectory);
 assert.equal(path.dirname(clusterDirectory),base);assert.match(path.basename(clusterDirectory),/^kitsnode-autobid-pg-/);assert.equal(path.basename(dataDirectory),'data');assert.equal(path.basename(hbaFile),'pg_hba.conf');
 originalHba=await readFile(hbaFile);
 await writeFile(hbaFile,Buffer.concat([Buffer.from('host all kitsnode_autobid_runtime 127.0.0.1/32 scram-sha-256\n'),originalHba]));hbaChanged=true;
 const before=(await pool.query('SELECT pg_conf_load_time() AS value')).rows[0].value.getTime();
 assert.equal((await pool.query('SELECT pg_reload_conf() AS ok')).rows[0].ok,true);
 let reloaded=false;for(let i=0;i<40;i++){await delay(50);if((await pool.query('SELECT pg_conf_load_time() AS value')).rows[0].value.getTime()>before){reloaded=true;break;}}assert.equal(reloaded,true);
 runtimePool=new pg.Pool({connectionString:staged.databaseUrl,max:1,connectionTimeoutMillis:2000});
 assert.equal((await runtimePool.query('SELECT current_user AS name')).rows[0].name,'kitsnode_autobid_runtime');
 assert.equal((await runtimePool.query("SELECT current_user='kitsnode_autobid_runtime' AND EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname=current_user AND shobj_description(r.oid,'pg_authid') ~ $1) AS ok",[`^kitsnode_runtime_v1:${issued.operationId}:[a-f0-9]{64}$`])).rows[0].ok,true);
 assert.equal((await runtimePool.query('SELECT enabled FROM kitsnode_autobid_execution.gate WHERE singleton')).rows[0].enabled,false);
 await assert.rejects(runtimePool.query('SELECT id FROM auth.users'),error=>error.code==='42501');
 await assert.rejects(runtimePool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=true'),error=>error.code==='42501');
 const wrong=new URL(staged.databaseUrl);wrong.password='synthetic-wrong-password';
 const badPool=new pg.Pool({connectionString:wrong.href,max:1,connectionTimeoutMillis:2000});
 try{await assert.rejects(badPool.query('SELECT 1'),error=>error.code==='28P01');}finally{await badPool.end();}
 const repeated=await createRuntimeCredentials({pool,trustedProjectRef:'fixture',sourceConnectionUrl:process.env.KITS_AUTOBID_TEST_DB_URL,storeSecret:async()=>{throw Error('collision must not stage');}});
 assert.equal(repeated.phase,'blocked');assert.equal((await pool.query("SELECT rolpassword FROM pg_authid WHERE rolname='kitsnode_autobid_runtime'")).rows[0].rolpassword,state.rolpassword);
 assert.equal((await pool.query('SELECT ready FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0].ready,false);
 assert.equal(JSON.stringify(issued).includes('postgresql:'),false);
});
