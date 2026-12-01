import {randomBytes,randomUUID,createHash,createHmac,pbkdf2Sync} from 'node:crypto';
import {readStandaloneSourceManifest} from '../../scripts/provision-admin-standalone.mjs';

const role='kitsnode_autobid_runtime',group='kitsnode_autobid_config_server';
const sourceNames=[
 'keyword-api/sql/autobid-standalone-bootstrap.sql',
 'supabase/migrations/20261201124325_autobid_admin_persistent_store.sql',
 'supabase/migrations/20261201125651_autobid_persistent_execution_ledger.sql',
 'supabase/migrations/20261201130302_autobid_member_retention_lifecycle.sql',
 'supabase/migrations/20261201131013_autobid_attempt_reconciliation.sql',
 'supabase/migrations/20261201144336_autobid_configuration_server_role.sql',
];
const exactManifest=value=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===sourceNames.length
 &&sourceNames.every(name=>typeof value[name]==='string'&&/^[a-f0-9]{64}$/.test(value[name]));
function scramVerifier(password){
 const salt=randomBytes(16),iterations=4096;
 const salted=pbkdf2Sync(password,salt,iterations,32,'sha256');
 const clientKey=createHmac('sha256',salted).update('Client Key').digest();
 const storedKey=createHash('sha256').update(clientKey).digest('base64');
 const serverKey=createHmac('sha256',salted).update('Server Key').digest('base64');
 return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey}:${serverKey}`;
}
function connectionForRuntime(source,project,password){
 if(typeof project!=='string'||!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(project)||typeof source!=='string')throw Error('invalid_configuration');
 const url=new URL(source),local=['localhost','127.0.0.1','[::1]'].includes(url.hostname),pooler=url.hostname.endsWith('.pooler.supabase.com');
 if(!['postgres:','postgresql:'].includes(url.protocol)||!url.hostname||url.hash
  ||!local&&url.hostname!==`db.${project}.supabase.co`&&!(pooler&&decodeURIComponent(url.username).endsWith(`.${project}`)))throw Error('invalid_configuration');
 if(url.searchParams.getAll('sslmode').some(value=>value!=='verify-full'))throw Error('invalid_configuration');
 url.username=pooler?`${role}.${project}`:role;url.password=password;
 // Preserve the selected endpoint/database only, never installer session/role
 // options. The public CA pin remains in the separate trusted server settings.
 url.search='';if(!local)url.searchParams.set('sslmode','verify-full');
 return url.href;
}
async function prerequisites(client,manifest){
 const installed=(await client.query("SELECT profile,source_manifest FROM kitsnode_member_private.deployment_profile WHERE singleton FOR SHARE")).rows;
 if(installed.length!==1||installed[0].profile!=='standalone_v1'||!exactManifest(installed[0].source_manifest)
  ||sourceNames.some(name=>installed[0].source_manifest[name]!==manifest[name]))return false;
 const safe=(await client.query(`SELECT
  EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=$1 AND NOT r.rolcanlogin AND r.rolinherit
   AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
   AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid))
  AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=$2)
  AND NOT pg_catalog.has_database_privilege($1,current_database(),'CREATE')
  AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname IN('public','auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution')
   AND pg_catalog.has_schema_privilege($1,n.oid,'CREATE'))
  AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname IN('auth','kitsnode_member_private','kitsnode_autobid_execution') AND c.relkind IN('r','p')
   AND (pg_catalog.pg_has_role($1,c.relowner,'USAGE') OR pg_catalog.has_table_privilege($1,c.oid,'INSERT')
    OR pg_catalog.has_table_privilege($1,c.oid,'UPDATE') OR pg_catalog.has_table_privilege($1,c.oid,'DELETE')
    OR pg_catalog.has_table_privilege($1,c.oid,'TRUNCATE') OR pg_catalog.has_table_privilege($1,c.oid,'REFERENCES')
    OR pg_catalog.has_table_privilege($1,c.oid,'TRIGGER') OR pg_catalog.has_any_column_privilege($1,c.oid,'INSERT')
    OR pg_catalog.has_any_column_privilege($1,c.oid,'UPDATE')
    OR ((n.nspname<>'kitsnode_autobid_execution' OR c.relname<>'gate') AND pg_catalog.has_any_column_privilege($1,c.oid,'SELECT'))))
  AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='kitsnode_autobid_admin' AND c.relkind IN('r','p')
   AND (pg_catalog.pg_has_role($1,c.relowner,'USAGE') OR pg_catalog.has_table_privilege($1,c.oid,'DELETE')
    OR pg_catalog.has_table_privilege($1,c.oid,'TRUNCATE') OR pg_catalog.has_table_privilege($1,c.oid,'REFERENCES')
    OR pg_catalog.has_table_privilege($1,c.oid,'TRIGGER')
    OR(c.relname NOT IN('connections','product_targets','preferences','product_drafts','operations','request_limits')
      AND pg_catalog.has_any_column_privilege($1,c.oid,'SELECT'))
    OR(c.relname NOT IN('product_targets','preferences','product_drafts','operations','request_limits')
      AND pg_catalog.has_any_column_privilege($1,c.oid,'INSERT'))
    OR(c.relname NOT IN('product_targets','preferences','product_drafts','request_limits')
      AND pg_catalog.has_any_column_privilege($1,c.oid,'UPDATE')))) AS ok`,[group,role])).rows[0]?.ok===true;
 if(!safe)return false;
 // Hold the OFF rows through staging and commit so concurrent administrative
 // activation cannot invalidate the reviewed initial issuance conditions.
 const registry=(await client.query('SELECT singleton,ready FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton FOR SHARE')).rows;
 const gate=(await client.query('SELECT singleton,enabled FROM kitsnode_autobid_execution.gate WHERE singleton FOR SHARE')).rows;
 return registry.length===1&&registry[0].singleton===true&&registry[0].ready===false
  &&gate.length===1&&gate[0].singleton===true&&gate[0].enabled===false;
}

/** Initial credential issuance only, called by a trusted server-side parent.
 * The durable vault must stage before DB commit and return commit/rollback
 * callbacks. Unknown commit or rollback outcomes always retain staged secrets.
 * No CLI, live client, password rotation, Auth activation or transport exists. */
export async function createRuntimeCredentials({pool,trustedProjectRef,sourceConnectionUrl,storeSecret,roleName=role,
 loadManifest=async()=>Object.fromEntries((await readStandaloneSourceManifest()).map(item=>[item.source,item.sha256]))}={}){
 const operationId=randomUUID();let client,begun=false,commitAttempted=false,receipt,stageAttempted=false;
 const result=(ok,phase,code)=>({ok,phase,operationId,roleName:role,...(code?{code}:{})});
 if(typeof pool?.connect!=='function'||typeof storeSecret!=='function'||typeof loadManifest!=='function'||roleName!==role)return result(false,'failed','invalid_configuration');
 try{
  // Validate endpoint/ref without generating or disclosing an actual password.
  connectionForRuntime(sourceConnectionUrl,trustedProjectRef,'validation');
  const manifest=await loadManifest();if(!exactManifest(manifest))throw Error('invalid_source');
  client=await pool.connect();await client.query('BEGIN');begun=true;
  await client.query("SET LOCAL lock_timeout='2s'");await client.query("SET LOCAL statement_timeout='15s'");
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-runtime-credentials-v1',0))");
  if(!await prerequisites(client,manifest)){
   await client.query('ROLLBACK');begun=false;return result(false,'blocked','runtime_prerequisites_missing');
  }
  const password=randomBytes(48).toString('base64url');
  // The generated value is restricted to base64url, not a caller SQL fragment.
  // CREATE ROLE receives only a client-side SCRAM verifier, never this password.
  if(!/^[A-Za-z0-9_-]{64}$/.test(password))throw Error('invalid_generated_password');
  await client.query("SET LOCAL password_encryption='scram-sha-256'");
  const verifier=scramVerifier(password);
  await client.query(`CREATE ROLE ${role} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 6 PASSWORD '${verifier}'`);
  await client.query(`GRANT ${group} TO ${role}`);
  const manifestDigest=createHash('sha256').update(JSON.stringify(sourceNames.map(name=>[name,manifest[name]]))).digest('hex');
  // This nonsecret transaction marker permits later independent reconciliation
  // of a COMMIT acknowledgement loss with the exact staged vault operation.
  await client.query(`COMMENT ON ROLE ${role} IS 'kitsnode_runtime_v1:${operationId}:${manifestDigest}'`);
  const issued=(await client.query(`SELECT r.rolcanlogin AND r.rolinherit AND r.rolconnlimit=6
   AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
   AND (SELECT count(*)=1 AND bool_and(parent.rolname=$1 AND NOT m.admin_option) FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles parent ON parent.oid=m.roleid WHERE m.member=r.oid) AS ok
   FROM pg_catalog.pg_roles r WHERE r.rolname=$2`,[group,role])).rows[0]?.ok===true;
  if(!issued)throw Error('invalid_runtime_role');
  stageAttempted=true;
  receipt=await storeSecret({operationId,roleName:role,databaseUrl:connectionForRuntime(sourceConnectionUrl,trustedProjectRef,password)});
  if(typeof receipt?.commit!=='function'||typeof receipt?.rollback!=='function')throw Error('invalid_vault_receipt');
  commitAttempted=true;await client.query('COMMIT');begun=false;
  await receipt.commit();return result(true,'created');
 }catch{
  if(commitAttempted)return result(false,'credential_commit_pending','runtime_commit_unconfirmed');
  let rolledBack=!begun;
  if(begun)try{await client.query('ROLLBACK');begun=false;rolledBack=true;}catch{}
  if(rolledBack&&receipt&&typeof receipt.rollback==='function'){
   try{await receipt.rollback();}catch{return result(false,'credential_cleanup_pending','runtime_vault_cleanup_failed');}
  }
  if(!rolledBack||stageAttempted&&!receipt)return result(false,'credential_commit_pending','runtime_stage_unconfirmed');
  return result(false,'failed','runtime_credential_creation_failed');
 }finally{
  // Never send a cleanup ROLLBACK after COMMIT was attempted: its outcome can
  // be unknown. Release a possibly open client with an error so it is closed.
  try{client?.release(begun?Error('runtime_transaction_unconfirmed'):undefined);}catch{}
 }
}
