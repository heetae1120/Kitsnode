const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const admin='kitsnode_autobid_admin',execution='kitsnode_autobid_execution',member='kitsnode_member_private';
// Minimum operational contracts, not a substitute for reviewing migration diffs.
const tables={
 [`${admin}.connections`]:['id','owner_id','customer_id','ad_account_id','revision','connection_generation','delegation_generation','active','read_allowed','configure_allowed','write_allowed','delegation_expires_at','retained_archive','retain_until'],
 [`${admin}.product_targets`]:['connection_id','product_id','campaign_id','group_id','connection_generation','delegation_generation','verified_at','verified_until','active'],
 [`${admin}.preferences`]:['connection_id','generation','revision','preferences'],
 [`${admin}.product_drafts`]:['connection_id','product_id','generation','revision','settings'],
 [`${admin}.operations`]:['id','actor_id','session_id','connection_id','kind','payload','result'],
 [`${admin}.request_limits`]:['actor_id','window_start','count'],
 [`${admin}.retained_archives`]:['id','reason','archived_at','retain_until'],
 [`${admin}.retained_entries`]:['id','archive_id','kind','payload'],
 [`${admin}.member_lifecycle_blocks`]:['subject_id','requested_at'],
 [`${execution}.gate`]:['singleton','enabled'],
 [`${execution}.rules`]:['id','connection_id','rule_version','control_version','running','confirmed_bid'],
 [`${execution}.spend`]:['rule_id','day_kst','spend_won','observed_at_ms','data_through_ms'],
 [`${execution}.rule_approvals`]:['id','rule_id','rule_version','settings_fingerprint','active','expires_at'],
 [`${execution}.attempts`]:['id','rule_id','slot_id','slot_ms','state','connection_id','campaign_id','group_id','attempt_version'],
 [`${execution}.warnings`]:['id','rule_id'],
 [`${execution}.control_operations`]:['operation_id','rule_id'],
 [`${execution}.observations`]:['id','event'],
 [`${execution}.reconciliations`]:['operation_id','attempt_id','binding','settlement_evidence_ref','original_outcome','baseline_updated'],
 [`${member}.protected_admin_registry_state`]:['singleton','ready','version'],
 [`${member}.protected_admin_subjects`]:['subject_id'],
 [`${member}.deletion_access_blocks`]:['subject_id'],
 'auth.users':['id','aud','deleted_at','is_anonymous','banned_until'],
 'auth.sessions':['id','user_id','not_after'],
};
const functions=[
 ['valid_preferences','jsonb'],['valid_settings','jsonb'],['valid_windows','jsonb, integer, integer'],
 ['retain_connection','uuid, text'],['prepare_member_retention','uuid'],['purge_expired_retention',''],
 ['registry_snapshot',''],['subject_health','uuid'],['session_active','uuid, uuid, bigint'],
 ['lock_registry',''],['lock_subject','uuid'],['lock_session','uuid, uuid, bigint'],
 ['lock_lifecycle','uuid'],['lifecycle_blocked','uuid'],['lock_connection','uuid'],['disconnect_connection','uuid, bigint'],
];
const runtimeFunctions=new Set(['valid_preferences','valid_settings','valid_windows','registry_snapshot','subject_health','session_active','lock_registry','lock_subject','lock_session','lock_lifecycle','lifecycle_blocked','lock_connection','disconnect_connection']);
const runtimeTables={
 [`${admin}.connections`]:['select'],[`${admin}.product_targets`]:['select','insert','update'],
 [`${admin}.preferences`]:['select','insert','update'],[`${admin}.product_drafts`]:['select','insert','update'],
 [`${admin}.operations`]:['select','insert'],[`${admin}.request_limits`]:['select','insert','update'],
 [`${execution}.gate`]:['select'],
};
const types={
 [`${admin}.connections`]:{id:'uuid',owner_id:'uuid',customer_id:'text',ad_account_id:'text',revision:'bigint',connection_generation:'uuid',delegation_generation:'uuid',active:'boolean',read_allowed:'boolean',configure_allowed:'boolean',write_allowed:'boolean',delegation_expires_at:'timestamp with time zone'},
 [`${execution}.gate`]:{singleton:'boolean',enabled:'boolean'},
 [`${execution}.attempts`]:{id:'uuid',rule_id:'uuid',state:'text',connection_id:'uuid',attempt_version:'bigint'},
 [`${execution}.reconciliations`]:{operation_id:'uuid',attempt_id:'uuid',binding:'jsonb',original_outcome:'text'},
 [`${member}.protected_admin_registry_state`]:{singleton:'boolean',ready:'boolean',version:'bigint'},
 [`${member}.protected_admin_subjects`]:{subject_id:'uuid'},
 'auth.users':{id:'uuid',aud:'character varying',deleted_at:'timestamp with time zone',is_anonymous:'boolean',banned_until:'timestamp with time zone'},
 'auth.sessions':{id:'uuid',user_id:'uuid',not_after:'timestamp with time zone'},
};
const ids=['database_read_only','schema_contract','server_role_isolated','server_privileges','administrator_active','execution_disabled'];
function connectionFailure(error){
 const code=error?.code;
 if(['28P01','28000'].includes(code))return 'database_authentication_failed';
 if(['ENOTFOUND','EAI_AGAIN'].includes(code))return 'database_dns_failed';
 if(['CERT_HAS_EXPIRED','CERT_NOT_YET_VALID','DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','ERR_TLS_CERT_ALTNAME_INVALID'].includes(code))return 'database_tls_failed';
 return 'database_connection_failed';
}

/** Explicit server-side diagnostic only. No login, advertiser reads, migrations,
 * grants, scheduler, or retention work. Success is a point-in-time minimum
 * prerequisite check, never authority to start real-account tests. */
export async function inspectAdminReadiness({pool,trustedAdminActorId,runtimeOperationId,allowExecution=false}={}){
 const status=Object.fromEntries(ids.map(id=>[id,false]));
 const report=code=>({ready:!code&&Object.values(status).every(Boolean),checks:ids.map(id=>({id:id==='execution_disabled'&&allowExecution===true?'execution_gate_valid':id,ok:status[id]})),...(code?{code}:{})});
 if(typeof allowExecution!=='boolean'||typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||runtimeOperationId!==undefined&&(!uuid(runtimeOperationId)||runtimeOperationId!==runtimeOperationId.toLowerCase()))return report('invalid_configuration');
 let client,begun=false;
 try{
  client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
  await client.query("SET LOCAL statement_timeout='5s'");await client.query("SET LOCAL lock_timeout='2s'");
  status.database_read_only=(await client.query("SELECT current_setting('transaction_read_only')='on' AS ok")).rows[0]?.ok===true;
  const role=(await client.query(`SELECT NOT EXISTS(SELECT 1 FROM pg_catalog.pg_roles r
   WHERE (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
    OR r.rolname IN('postgres','supabase_admin','service_role','anon','authenticated','pg_read_all_data','pg_write_all_data'))
    AND pg_catalog.pg_has_role(current_user,r.oid,'MEMBER')) AS ok`)).rows[0];
  status.server_role_isolated=role?.ok===true;
  if(runtimeOperationId){
   const binding=(await client.query("SELECT current_user='kitsnode_autobid_runtime' AND EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=current_user AND pg_catalog.shobj_description(r.oid,'pg_authid') ~ $1) AS ok",[`^kitsnode_runtime_v1:${runtimeOperationId}:[a-f0-9]{64}$`])).rows[0]?.ok===true;
   status.server_role_isolated=status.server_role_isolated&&binding;
  }
  const names=Object.keys(tables);
  const rows=(await client.query(`SELECT n.nspname||'.'||c.relname AS name,c.relrowsecurity AS rls,c.relforcerowsecurity AS forced_rls,
    pg_catalog.pg_has_role(current_user,c.relowner,'USAGE') AS owner,
    pg_catalog.has_schema_privilege(current_user,n.oid,'USAGE') AS schema_usage,
    pg_catalog.has_table_privilege(current_user,c.oid,'SELECT') AS can_select,
    pg_catalog.has_table_privilege(current_user,c.oid,'UPDATE') AS can_update,
    pg_catalog.has_table_privilege(current_user,c.oid,'INSERT') AS can_insert,
    pg_catalog.has_table_privilege(current_user,c.oid,'DELETE') AS can_delete,
    pg_catalog.has_schema_privilege(current_user,n.oid,'CREATE') AS schema_create,
    pg_catalog.has_any_column_privilege(current_user,c.oid,'SELECT') AS column_select,
    pg_catalog.has_any_column_privilege(current_user,c.oid,'INSERT') AS column_insert,
    pg_catalog.has_any_column_privilege(current_user,c.oid,'UPDATE') AS column_update,
    ARRAY(SELECT a.attname::text FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns,
    (SELECT jsonb_object_agg(a.attname,pg_catalog.format_type(a.atttypid,NULL)) FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS column_types
   FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname||'.'||c.relname=ANY($1::text[]) AND c.relkind IN('r','p')`,[names])).rows;
  const byName=new Map(rows.map(row=>[row.name,row]));
  const procedures=(await client.query(`SELECT p.proname AS name,pg_catalog.oidvectortypes(p.proargtypes) AS args,
   pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE') AS can_execute,
   p.prosecdef AS definer,p.proconfig AS settings,pg_catalog.pg_has_role(current_user,p.proowner,'USAGE') AS owner
   FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname=$1 AND p.proname=ANY($2::text[])`,[admin,functions.map(([name])=>name)])).rows;
  const withdrawal=(await client.query(`SELECT count(*)=2 AND bool_and(p.prosecdef) AS ok
   FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname IN('kits_customer_withdraw_direct','kits_customer_withdraw_before_autobid_retention')
    AND pg_catalog.oidvectortypes(p.proargtypes)='uuid, uuid[]'`)).rows[0]?.ok===true;
  const requiredFunctions=functions.map(([name,args])=>procedures.find(row=>row.name===name&&row.args===args));
  status.schema_contract=withdrawal&&names.every(name=>{const row=byName.get(name);return row&&Array.isArray(row.columns)&&tables[name].every(column=>row.columns.includes(column))&&Object.entries(types[name]||{}).every(([column,type])=>row.column_types?.[column]===type||name==='auth.users'&&column==='aud'&&row.column_types?.[column]==='text')&&(!name.startsWith('auth.')?row.rls===true:true);})&&requiredFunctions.every(Boolean)
   &&functions.every(([name],index)=>!runtimeFunctions.has(name)||name.startsWith('valid_')||requiredFunctions[index]?.definer===true&&requiredFunctions[index]?.settings?.includes('search_path=pg_catalog'));
  const policies=(await client.query(`SELECT n.nspname||'.'||c.relname AS relation,p.polname AS name,p.polcmd AS command,p.polpermissive AS permissive,
   p.polroles=ARRAY[(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='kitsnode_autobid_config_server')]::oid[] AS exact_role,
   coalesce(pg_catalog.pg_get_expr(p.polqual,p.polrelid)='true',false) AS using_true,
   coalesce(pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid)='true',false) AS check_true
   FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid=p.polrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname||'.'||c.relname=ANY($1::text[])`,[Object.keys(runtimeTables)])).rows;
  const policiesReady=Object.entries(runtimeTables).every(([name,allowed])=>{
   const actual=policies.filter(row=>row.relation===name);
   return actual.length===allowed.length&&allowed.every(cap=>actual.some(row=>row.name===`config_server_${cap}`&&row.command===({select:'r',insert:'a',update:'w'})[cap]&&row.permissive===true&&row.exact_role===true&&(cap==='insert'||row.using_true===true)&&(cap==='select'||row.check_true===true)));
  });
  const membership=(await client.query("SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname='kitsnode_autobid_config_server' AND pg_catalog.pg_has_role(current_user,r.oid,'USAGE')) AS ok")).rows[0]?.ok===true;
  status.server_privileges=status.schema_contract&&membership&&policiesReady&&names.every(name=>{
   const row=byName.get(name),allowed=runtimeTables[name]||[];
   return row.owner===false&&row.schema_create===false
    &&(!allowed.length||row.schema_usage===true)
    &&['select','insert','update','delete'].every(cap=>row[`can_${cap}`]===allowed.includes(cap))
    &&(allowed.includes('select')||row.column_select===false)
    &&(allowed.includes('insert')||row.column_insert===false)
    &&(allowed.includes('update')||row.column_update===false);
  })&&functions.every(([name],index)=>requiredFunctions[index]?.can_execute===runtimeFunctions.has(name)&&requiredFunctions[index]?.owner===false);
  if(status.schema_contract&&procedures.some(row=>row.name==='registry_snapshot'&&row.can_execute===true)&&procedures.some(row=>row.name==='subject_health'&&row.can_execute===true)){
   status.administrator_active=(await client.query(`SELECT r.ready AND r.version>=0 AND $1::uuid=ANY(r.ids)
    AND kitsnode_autobid_admin.subject_health($1) AS ok FROM kitsnode_autobid_admin.registry_snapshot() r`,[trustedAdminActorId])).rows[0]?.ok===true;
  }
  if(status.schema_contract&&byName.get(`${execution}.gate`)?.can_select===true){
   status.execution_disabled=(await client.query('SELECT count(*)=1 AND bool_and(singleton AND (NOT enabled OR $1::boolean)) AS ok FROM kitsnode_autobid_execution.gate',[allowExecution])).rows[0]?.ok===true;
  }
  await client.query('ROLLBACK');begun=false;
  return report();
 }catch(error){
  // Never return provider messages, connection strings, subject data or SQL.
  return report(client?'readiness_check_failed':connectionFailure(error));
 }finally{
  if(begun)try{await client.query('ROLLBACK');}catch{}
  try{client?.release();}catch{}
 }
}
