import {readFile} from 'node:fs/promises';
const migration=new URL('../../supabase/migrations/20261201155955_autobid_performance_history.sql',import.meta.url);
// The shipped add-on source is the definition contract, not an arbitrary
// database-provided receipt. Whitespace inside function strings stays intact.
const sourceBody=value=>typeof value==='string'?value.replaceAll('\r\n','\n').trim():null;
const expression=value=>typeof value==='string'?value.toLowerCase().replace(/\s|[()]/g,'').replaceAll('::text',''):null;
const sameList=(actual,expected)=>Array.isArray(actual)&&actual.length===expected.length&&actual.every((value,index)=>value===expected[index]);
async function helperSources(){
 const sql=await readFile(migration,'utf8'),result={};
 for(const name of ['valid_performance_payload','detach_performance_history','purge_performance_history']){
  const matched=new RegExp(`CREATE FUNCTION kitsnode_autobid_admin\\.${name}\\([\\s\\S]*?AS \\$\\$([\\s\\S]*?)\\$\\$;`).exec(sql);
  if(!matched)throw Error('invalid_source');result[name]=sourceBody(matched[1]);
 }
 return result;
}
/** Optional add-on readiness. Metadata only, no Auth or performance rows read.
 * Checks concrete expressions and fixed source bodies as well as role flags.
 * A renamed/widened policy or modified 366-day expiry must never pass. */
export async function inspectPerformanceHistory({pool}={}){
 const checks={read_only:false,restricted_role:false,table_contract:false,policies:false,helpers:false,indexes:false,lifecycle:false};
 const report=()=>({ready:Object.values(checks).every(Boolean),checks});
 if(typeof pool?.connect!=='function')return report();
 let db,begun=false;
 try{
  const expectedHelpers=await helperSources();
  db=await pool.connect();await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
  await db.query("SET LOCAL statement_timeout='5s'");await db.query("SET LOCAL lock_timeout='2s'");
  checks.read_only=(await db.query("SELECT current_setting('transaction_read_only')='on' AS ok")).rows[0]?.ok===true;
  checks.restricted_role=(await db.query(`SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kitsnode_autobid_config_server' AND pg_has_role(current_user,oid,'USAGE'))
   AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication OR rolname IN('anon','authenticated','service_role','pg_read_all_data','pg_write_all_data')) AND pg_has_role(current_user,oid,'MEMBER')) AS ok`)).rows[0]?.ok===true;
  const table=(await db.query(`SELECT c.relrowsecurity AND NOT pg_has_role(current_user,c.relowner,'USAGE')
   AND NOT has_schema_privilege(current_user,n.oid,'CREATE') AND has_schema_privilege(current_user,n.oid,'USAGE')
   AND has_table_privilege(current_user,c.oid,'SELECT') AND has_table_privilege(current_user,c.oid,'INSERT') AND has_table_privilege(current_user,c.oid,'UPDATE') AND NOT has_table_privilege(current_user,c.oid,'DELETE,TRUNCATE,TRIGGER,REFERENCES')
   AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee=0 OR a.grantee IN(SELECT oid FROM pg_roles WHERE rolname IN('anon','authenticated','service_role')))
   AS ok,(SELECT jsonb_object_agg(a.attname,format_type(a.atttypid,NULL)) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS fields,
   (SELECT pg_get_expr(d.adbin,d.adrelid) FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attname='expires_at' AND a.attgenerated='s') AS expiry_expression
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='kitsnode_autobid_admin' AND c.relname='performance_days' AND c.relkind='r'`)).rows[0];
  const fields={id:'uuid',connection_id:'uuid',product_id:'text',binding_fingerprint:'text',metric_date:'date',observed_at_ms:'bigint',payload:'jsonb',expires_at:'timestamp with time zone'};
  checks.table_contract=table?.ok===true&&expression(table.expiry_expression)==="metric_date+365::timestampwithouttimezoneattimezone'asia/seoul'"&&Object.keys(table.fields||{}).length===Object.keys(fields).length&&Object.entries(fields).every(([k,v])=>table.fields[k]===v);
  const policies=(await db.query(`SELECT p.polname,p.polcmd,p.polpermissive,p.polroles=ARRAY[(SELECT oid FROM pg_roles WHERE rolname='kitsnode_autobid_config_server')]::oid[] AS exact_role,pg_get_expr(p.polqual,p.polrelid) AS using_expression,pg_get_expr(p.polwithcheck,p.polrelid) AS check_expression
   FROM pg_policy p WHERE p.polrelid=to_regclass('kitsnode_autobid_admin.performance_days')`)).rows;
  const scopedPolicy='connection_idisnotnullandexpires_at>clock_timestamp';
  checks.policies=policies.length===3&&[['select','r',scopedPolicy,null],['insert','a',null,scopedPolicy],['update','w',scopedPolicy,scopedPolicy]].every(([name,cmd,using,check])=>policies.some(p=>p.polname===`config_server_${name}`&&p.polcmd===cmd&&p.polpermissive&&p.exact_role&&expression(p.using_expression)===using&&expression(p.check_expression)===check));
  const helpers=(await db.query(`SELECT p.proname,oidvectortypes(p.proargtypes) AS args,p.prosecdef,p.proconfig,p.prosrc,l.lanname,p.prorettype::regtype::text AS return_type,p.provolatile,
   p.proowner=(SELECT relowner FROM pg_class WHERE oid=to_regclass('kitsnode_autobid_admin.performance_days')) AND NOT pg_has_role(current_user,p.proowner,'USAGE') AS owner_ok,
   has_function_privilege(current_user,p.oid,'EXECUTE') AS executable,
   NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND NOT(a.grantee=(SELECT oid FROM pg_roles WHERE rolname='kitsnode_autobid_config_server') AND p.proname='valid_performance_payload')) AS private
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname='kitsnode_autobid_admin' AND p.proname IN('valid_performance_payload','detach_performance_history','purge_performance_history')`)).rows;
  checks.helpers=helpers.length===3&&[['valid_performance_payload','jsonb',false,true,'boolean','i'],['detach_performance_history','',true,false,'trigger','v'],['purge_performance_history','integer',false,false,'integer','v']].every(([name,args,definer,exec,returns,volatility])=>helpers.some(h=>h.proname===name&&h.args===args&&h.prosecdef===definer&&h.executable===exec&&h.private&&h.owner_ok&&h.lanname==='plpgsql'&&h.return_type===returns&&h.provolatile===volatility&&sameList(h.proconfig,['search_path=pg_catalog'])&&sourceBody(h.prosrc)===expectedHelpers[name]));
  const indexes=(await db.query(`SELECT c.relname,i.indisvalid,i.indisready,i.indisunique,i.indnkeyatts=i.indnatts AS no_include,am.amname,
   pg_get_expr(i.indpred,i.indrelid) AS predicate,i.indoption::text AS options,
   ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(num,ord) LEFT JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.num ORDER BY k.ord) AS columns
   FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_am am ON am.oid=c.relam WHERE i.indrelid=to_regclass('kitsnode_autobid_admin.performance_days')`)).rows;
  checks.indexes=indexes.some(i=>i.relname==='performance_days_scope_date'&&i.indisvalid&&i.indisready&&i.indisunique&&i.no_include&&i.amname==='btree'&&i.options==='0 0 0 0'&&expression(i.predicate)==='connection_idisnotnull'&&sameList(i.columns,['connection_id','product_id','binding_fingerprint','metric_date']))&&indexes.some(i=>i.relname==='performance_days_expiry'&&i.indisvalid&&i.indisready&&!i.indisunique&&i.no_include&&i.amname==='btree'&&i.options==='0 0'&&i.predicate===null&&sameList(i.columns,['expires_at','id']));
  const triggers=(await db.query(`SELECT t.tgname,t.tgenabled,t.tgtype,t.tgnargs,t.tgqual IS NULL AS unconditional,p.proname,n.nspname,
   ARRAY(SELECT a.attname::text FROM unnest(t.tgattr) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=t.tgrelid AND a.attnum=k.num ORDER BY k.ord) AS columns
   FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace n ON n.oid=p.pronamespace WHERE t.tgrelid='kitsnode_autobid_admin.connections'::regclass AND t.tgname IN('detach_performance_history_on_update','detach_performance_history_on_delete') AND NOT t.tgisinternal`)).rows;
  checks.lifecycle=triggers.length===2&&[['detach_performance_history_on_update',17,['active','read_allowed','owner_id','connection_generation','delegation_generation']],['detach_performance_history_on_delete',11,[]]].every(([name,type,columns])=>triggers.some(t=>t.tgname===name&&t.tgenabled==='O'&&t.tgtype===type&&t.tgnargs===0&&t.unconditional&&t.proname==='detach_performance_history'&&t.nspname==='kitsnode_autobid_admin'&&sameList(t.columns,columns)));
  await db.query('ROLLBACK');begun=false;
 }catch{}finally{if(begun)try{await db.query('ROLLBACK');}catch{}try{db?.release();}catch{checks.read_only=false;}}
 return report();
}
