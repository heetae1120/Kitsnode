import {readFile} from 'node:fs/promises';
const sourceUrl=new URL('../../supabase/migrations/20261201164202_autobid_daily_reported_budget.sql',import.meta.url);
const names=['reported_daily_budget','clear_reported_daily_spend','purge_reported_daily_spend','run_reported_budget_cleanup'];
const body=x=>typeof x==='string'?x.replaceAll('\r\n','\n').trim():null;
export async function inspectDailyBudgetReadiness({pool}={}){
 const checks={read_only:false,role:false,cache:false,helpers:false,indexes:false,lifecycle:false},result=()=>({ready:Object.values(checks).every(Boolean),checks});
 if(typeof pool?.connect!=='function')return result();let db,begun=false;
 try{
  const sql=await readFile(sourceUrl,'utf8'),sources={};
  for(const name of names){const match=new RegExp(`CREATE FUNCTION kitsnode_autobid_admin\\.${name}\\([\\s\\S]*?AS \\$\\$([\\s\\S]*?)\\$\\$;`).exec(sql);if(!match)throw Error('source_missing');sources[name]=body(match[1]);}
  db=await pool.connect();await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;await db.query("SET LOCAL statement_timeout='5s'");await db.query("SET LOCAL lock_timeout='2s'");
  checks.read_only=(await db.query("SELECT current_setting('transaction_read_only')='on' AS ok")).rows[0]?.ok===true;
  checks.role=(await db.query("SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kitsnode_autobid_config_server' AND pg_has_role(current_user,oid,'USAGE')) AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication) AND pg_has_role(current_user,oid,'MEMBER')) AS ok")).rows[0]?.ok===true;
  const table=(await db.query(`SELECT c.relrowsecurity AND NOT pg_has_role(current_user,c.relowner,'USAGE')
   AND NOT has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
   AND NOT has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE')
   AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=c.oid)
   AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner) AS ok,
   (SELECT jsonb_object_agg(attname,format_type(atttypid,NULL)) FROM pg_attribute WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped AND attnotnull) AS fields
   FROM pg_class c WHERE c.oid=to_regclass('kitsnode_autobid_execution.reported_daily_spend')`)).rows[0];
  const fields={connection_id:'uuid',product_id:'text',owner_id:'uuid',customer_id:'text',ad_account_id:'text',connection_revision:'bigint',connection_generation:'uuid',delegation_generation:'uuid',registry_version:'bigint',campaign_id:'text',group_id:'text',day_kst:'date',spend_won:'bigint',observed_at_ms:'bigint'};
  checks.cache=table?.ok===true&&Object.keys(table.fields||{}).length===Object.keys(fields).length&&Object.entries(fields).every(([k,v])=>table.fields[k]===v);
  const helpers=(await db.query(`SELECT p.proname,p.prosrc,p.prosecdef,p.proconfig,oidvectortypes(p.proargtypes) AS args,p.prorettype::regtype::text AS returns,l.lanname,
   p.proowner=(SELECT relowner FROM pg_class WHERE oid=to_regclass('kitsnode_autobid_execution.reported_daily_spend')) AS same_owner,
   has_function_privilege(current_user,p.oid,'EXECUTE') AS executable,
   NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND NOT(p.proname='reported_daily_budget' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='kitsnode_autobid_config_server'))) AS private
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname='kitsnode_autobid_admin' AND p.proname=ANY($1::text[])`,[names])).rows;
  checks.helpers=helpers.length===4&&[
   ['reported_daily_budget','uuid, uuid, bigint, jsonb, text, date, bigint, bigint','jsonb',true,true,['search_path=pg_catalog','lock_timeout=2s','statement_timeout=10s']],
   ['clear_reported_daily_spend','','trigger',true,false,['search_path=pg_catalog']],['purge_reported_daily_spend','integer','integer',false,false,['search_path=pg_catalog']],['run_reported_budget_cleanup','','integer',false,false,['search_path=pg_catalog','lock_timeout=2s']]
  ].every(([name,args,returns,definer,exec,config])=>helpers.some(h=>h.proname===name&&h.args===args&&h.returns===returns&&h.prosecdef===definer&&h.executable===exec&&h.private&&h.same_owner&&h.lanname==='plpgsql'&&JSON.stringify(h.proconfig)===JSON.stringify(config)&&body(h.prosrc)===sources[name]));
  const indexes=(await db.query(`SELECT ci.relname,i.indisvalid,i.indisready,ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.num ORDER BY k.ord) AS columns FROM pg_index i JOIN pg_class ci ON ci.oid=i.indexrelid WHERE i.indexrelid IN(to_regclass('kitsnode_autobid_execution.reported_daily_spend_day'),to_regclass('kitsnode_autobid_execution.reported_budget_rules_target'))`)).rows;
  checks.indexes=indexes.length===2&&[['reported_daily_spend_day',['day_kst','connection_id','product_id']],['reported_budget_rules_target',['connection_id','product_id']]].every(([name,columns])=>indexes.some(i=>i.relname===name&&i.indisvalid&&i.indisready&&JSON.stringify(i.columns)===JSON.stringify(columns)));
  checks.lifecycle=(await db.query(`SELECT t.tgenabled='O' AND t.tgtype=17 AND t.tgnargs=0 AND t.tgqual IS NULL AND t.tgfoid='kitsnode_autobid_admin.clear_reported_daily_spend()'::regprocedure
   AND ARRAY(SELECT a.attname::text FROM unnest(t.tgattr) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=t.tgrelid AND a.attnum=k.num ORDER BY k.ord)=ARRAY['active','read_allowed','owner_id','revision','connection_generation','delegation_generation']::text[] AS ok
   FROM pg_trigger t WHERE t.tgrelid='kitsnode_autobid_admin.connections'::regclass AND t.tgname='clear_reported_daily_spend_on_change' AND NOT t.tgisinternal`)).rows[0]?.ok===true;
  await db.query('ROLLBACK');begun=false;
 }catch{}finally{if(begun)try{await db.query('ROLLBACK');}catch{}try{db?.release();}catch{checks.read_only=false;}}
 return result();
}
