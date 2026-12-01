const admin='kitsnode_autobid_admin',execution='kitsnode_autobid_execution',member='kitsnode_member_private';
const contracts={
 [`${admin}.connections`]:{id:'uuid',owner_id:'uuid',customer_id:'text',ad_account_id:'text',revision:'bigint',retained_archive:'uuid',retain_until:'timestamp with time zone'},
 [`${admin}.product_targets`]:{connection_id:'uuid',product_id:'text',verified_at:'timestamp with time zone',verified_until:'timestamp with time zone'},
 [`${admin}.preferences`]:{connection_id:'uuid',generation:'uuid',revision:'bigint',preferences:'jsonb'},
 [`${admin}.product_drafts`]:{connection_id:'uuid',product_id:'text',generation:'uuid',revision:'bigint',settings:'jsonb'},
 [`${admin}.operations`]:{id:'uuid',actor_id:'uuid',session_id:'uuid',payload:'jsonb',result:'jsonb'},
 [`${admin}.request_limits`]:{actor_id:'uuid',window_start:'bigint',count:'integer'},
 [`${admin}.retained_archives`]:{id:'uuid',reason:'text',retain_until:'timestamp with time zone'},
 [`${admin}.retained_entries`]:{id:'bigint',archive_id:'uuid',kind:'text',payload:'jsonb'},
 [`${admin}.member_lifecycle_blocks`]:{subject_id:'uuid',requested_at:'timestamp with time zone'},
 [`${execution}.gate`]:{singleton:'boolean',enabled:'boolean'},
 [`${execution}.rules`]:{id:'uuid',connection_id:'uuid',rule_version:'bigint',running:'boolean'},
 [`${execution}.spend`]:{rule_id:'uuid',day_kst:'date',spend_won:'bigint'},
 [`${execution}.rule_approvals`]:{id:'bigint',rule_id:'uuid',active:'boolean'},
 [`${execution}.attempts`]:{id:'uuid',rule_id:'uuid',state:'text',connection_id:'uuid',attempt_version:'bigint'},
 [`${execution}.warnings`]:{id:'bigint',rule_id:'uuid'},
 [`${execution}.control_operations`]:{operation_id:'uuid',rule_id:'uuid'},
 [`${execution}.observations`]:{id:'bigint',event:'jsonb'},
 [`${execution}.reconciliations`]:{operation_id:'uuid',attempt_id:'uuid',binding:'jsonb'},
 [`${member}.protected_admin_registry_state`]:{singleton:'boolean',ready:'boolean',version:'bigint'},
 [`${member}.protected_admin_subjects`]:{subject_id:'uuid'},
 [`${member}.deletion_access_blocks`]:{subject_id:'uuid'},
 [`${member}.deployment_profile`]:{singleton:'boolean',profile:'text',source_manifest:'jsonb'},
 'auth.users':{id:'uuid',aud:['text','character varying'],deleted_at:'timestamp with time zone',is_anonymous:'boolean',banned_until:'timestamp with time zone'},
 'auth.sessions':{id:'uuid',user_id:'uuid',not_after:'timestamp with time zone'},
};
const functions=[
 `${admin}.valid_preferences(jsonb)`,`${admin}.valid_settings(jsonb)`,`${admin}.valid_windows(jsonb,integer,integer)`,
 `${admin}.retain_connection(uuid,text)`,`${admin}.prepare_member_retention(uuid)`,`${admin}.purge_expired_retention()`,
 'public.kits_customer_withdraw_direct(uuid,uuid[])','public.kits_customer_withdraw_before_autobid_retention(uuid,uuid[])',
 'public.kits_member_deletion_step(text,uuid,uuid)',`${member}.cleanup_customer_ads_direct(uuid,uuid)`,
 `${admin}.registry_snapshot()`,`${admin}.subject_health(uuid)`,`${admin}.session_active(uuid,uuid,bigint)`,
 `${admin}.lock_registry()`,`${admin}.lock_subject(uuid)`,`${admin}.lock_session(uuid,uuid,bigint)`,
 `${admin}.lock_lifecycle(uuid)`,`${admin}.lifecycle_blocked(uuid)`,`${admin}.lock_connection(uuid)`,`${admin}.disconnect_connection(uuid,bigint)`,
];
const migrations=[
 '20261201124325_autobid_admin_persistent_store.sql','20261201125651_autobid_persistent_execution_ledger.sql',
 '20261201130302_autobid_member_retention_lifecycle.sql','20261201131013_autobid_attempt_reconciliation.sql',
 '20261201144336_autobid_configuration_server_role.sql',
];
export const adminInventoryContract=Object.freeze({
 schemas:Object.freeze(['auth',member,admin,execution]),
 tables:Object.freeze(Object.keys(contracts)),functions:Object.freeze(functions),migrations:Object.freeze(migrations),
 roleChecks:Object.freeze(['configuration_role_exists','configuration_role_restricted','current_role_isolated','current_role_configuration_member']),
});
const fields={schemas:['present','usage'],tables:['present','columns','types','rls','select','update','insert','delete'],functions:['present','securityDefiner','execute'],migrations:['present'],roleChecks:['ok']};
/** Defensive serialization: names are always taken from the fixed contract,
 * never from database rows, injected implementations, or error strings. */
export function sanitizeAdminInventory(value){
 const result={ok:value?.ok===true&&value?.readOnly===true,readOnly:value?.readOnly===true,historyAvailable:value?.historyAvailable===true};
 for(const [section,names]of Object.entries(adminInventoryContract))result[section]=names.map(name=>{
  const source=Array.isArray(value?.[section])?value[section].filter(row=>row?.name===name):[];
  return {name,...Object.fromEntries(fields[section].map(field=>[field,source.length===1&&source[0][field]===true]))};
 });
 if(!result.ok)result.code='inventory_check_failed';
 return result;
}

/** Fixed metadata only. Does not read Auth, advertiser, credential, settings,
 * gate, or administrator rows. Migration history is filtered to known versions.
 * Missing objects remain visible as false without querying nonexistent schemas. */
export async function inspectAdminInventory({pool}={}){
 const output={ok:false,readOnly:false,historyAvailable:false};let client,begun=false;
 try{
  if(typeof pool?.connect!=='function')throw Error();
  client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
  await client.query("SET LOCAL statement_timeout='5s'");await client.query("SET LOCAL lock_timeout='2s'");
  output.readOnly=(await client.query("SELECT current_setting('transaction_read_only')='on' AS ok")).rows[0]?.ok===true;
  const schemaRows=(await client.query(`SELECT nspname AS name,pg_catalog.has_schema_privilege(current_user,oid,'USAGE') AS usage
   FROM pg_catalog.pg_namespace WHERE nspname=ANY($1::text[])`,[adminInventoryContract.schemas])).rows;
  output.schemas=adminInventoryContract.schemas.map(name=>({name,present:schemaRows.some(row=>row.name===name),usage:schemaRows.find(row=>row.name===name)?.usage===true}));
  const tableRows=(await client.query(`SELECT n.nspname||'.'||c.relname AS name,c.relrowsecurity AS rls,
   pg_catalog.has_table_privilege(current_user,c.oid,'SELECT') AS can_select,
   pg_catalog.has_table_privilege(current_user,c.oid,'UPDATE') AS can_update,
   pg_catalog.has_table_privilege(current_user,c.oid,'INSERT') AS can_insert,
   pg_catalog.has_table_privilege(current_user,c.oid,'DELETE') AS can_delete,
   (SELECT jsonb_object_agg(a.attname,pg_catalog.format_type(a.atttypid,NULL)) FROM pg_catalog.pg_attribute a
     WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS column_types
   FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname||'.'||c.relname=ANY($1::text[]) AND c.relkind IN('r','p')`,[adminInventoryContract.tables])).rows;
  output.tables=adminInventoryContract.tables.map(name=>{const row=tableRows.find(item=>item.name===name);return {name,present:Boolean(row),
   columns:Boolean(row)&&Object.keys(contracts[name]).every(column=>Object.hasOwn(row.column_types||{},column)),
   types:Boolean(row)&&Object.entries(contracts[name]).every(([column,type])=>(Array.isArray(type)?type:[type]).includes(row.column_types?.[column])),
   rls:row?.rls===true,select:row?.can_select===true,update:row?.can_update===true,insert:row?.can_insert===true,delete:row?.can_delete===true};});
  const functionRows=(await client.query(`SELECT expected.name,p.oid IS NOT NULL AS present,p.prosecdef AS security_definer,
   CASE WHEN p.oid IS NOT NULL THEN pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE') ELSE false END AS can_execute
   FROM unnest($1::text[]) expected(name) LEFT JOIN pg_catalog.pg_proc p ON p.oid=pg_catalog.to_regprocedure(expected.name)`,[functions])).rows;
  output.functions=functions.map(name=>{const row=functionRows.find(item=>item.name===name);return {name,present:row?.present===true,securityDefiner:row?.security_definer===true,execute:row?.can_execute===true};});
  const role=(await client.query(`SELECT
   EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='kitsnode_autobid_config_server') AS role_exists,
   EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='kitsnode_autobid_config_server' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication) AS role_restricted,
   NOT EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolname IN('postgres','supabase_admin','service_role','anon','authenticated','pg_read_all_data','pg_write_all_data')) AND pg_catalog.pg_has_role(current_user,r.oid,'MEMBER')) AS current_isolated,
   EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname='kitsnode_autobid_config_server' AND pg_catalog.pg_has_role(current_user,r.oid,'MEMBER')) AS current_member`)).rows[0];
  output.roleChecks=[{name:'configuration_role_exists',ok:role?.role_exists===true},{name:'configuration_role_restricted',ok:role?.role_restricted===true},{name:'current_role_isolated',ok:role?.current_isolated===true},{name:'current_role_configuration_member',ok:role?.current_member===true}];
  const history=(await client.query(`SELECT c.oid IS NOT NULL AND pg_catalog.has_table_privilege(current_user,c.oid,'SELECT')
    AND EXISTS(SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attname='version' AND NOT a.attisdropped AND a.atttypid IN('text'::regtype,'varchar'::regtype)) AS available
   FROM (SELECT pg_catalog.to_regclass('supabase_migrations.schema_migrations') AS id) target
   LEFT JOIN pg_catalog.pg_class c ON c.oid=target.id`)).rows[0];
  output.historyAvailable=history?.available===true;
  let versions=[];
  if(output.historyAvailable)versions=(await client.query('SELECT version FROM supabase_migrations.schema_migrations WHERE version=ANY($1::text[])',[migrations.map(name=>name.slice(0,14))])).rows.map(row=>row.version);
  output.migrations=migrations.map(name=>({name,present:versions.includes(name.slice(0,14))}));
  await client.query('ROLLBACK');begun=false;output.ok=output.readOnly;
 }catch{output.ok=false;}
 finally{if(begun)try{await client.query('ROLLBACK');}catch{}try{client?.release();}catch{output.ok=false;}}
 return sanitizeAdminInventory(output);
}
