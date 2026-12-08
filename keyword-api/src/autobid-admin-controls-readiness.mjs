import {readFile} from 'node:fs/promises';
const files=['20261201171741_autobid_execution_control.sql','20261201171840_autobid_exact_session_recovery.sql','20261201172800_autobid_execution_control_budget_latch.sql','20261202012206_autobid_independent_budget_day_latch.sql'];
const normalize=x=>typeof x==='string'?x.replaceAll('\r\n','\n').trim():null;
export async function inspectAdminControlsReadiness({pool}={}){
 const checks={read_only:false,role:false,helpers:false,execution_private:false};let db,begun=false;
 const result=()=>({ready:Object.values(checks).every(Boolean),checks});
 if(typeof pool?.connect!=='function')return result();
 try{
  const sources={};for(const file of files){const sql=await readFile(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');for(const m of sql.matchAll(/CREATE(?: OR REPLACE)? FUNCTION kitsnode_autobid_admin\.([a-z_]+)\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/g))sources[m[1]]=normalize(m[2]);}
  const names=['canonical_control_json','execution_control','recovery_session_absent'];if(Object.keys(sources).length!==3||names.some(n=>!sources[n]))throw Error('source_missing');
  const scheduled=await readFile(new URL('../../supabase/migrations/20261204162847_autobid_scheduled_advertising_control.sql',import.meta.url),'utf8');
  const scheduledBody=[...scheduled.matchAll(/CREATE OR REPLACE FUNCTION kitsnode_autobid_admin\.execution_control\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/g)];
  if(scheduledBody.length!==1)throw Error('source_missing');
  const reviewedExecution=[sources.execution_control,normalize(scheduledBody[0][1])];
  db=await pool.connect();await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;await db.query("SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='2s'");
  checks.read_only=(await db.query("SELECT current_setting('transaction_read_only')='on' AS ok")).rows[0]?.ok===true;
  checks.role=(await db.query("SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kitsnode_autobid_config_server' AND pg_has_role(current_user,oid,'USAGE')) AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication) AND pg_has_role(current_user,oid,'MEMBER')) AS ok")).rows[0]?.ok===true;
  const rows=(await db.query(`SELECT p.proname,p.prosrc,p.prosecdef,p.proconfig,p.provolatile,p.proisstrict,oidvectortypes(p.proargtypes) AS args,p.prorettype::regtype::text AS returns,l.lanname,
   p.proowner=(SELECT relowner FROM pg_class WHERE oid='kitsnode_autobid_execution.rules'::regclass) AS owned,
   has_function_privilege(current_user,p.oid,'EXECUTE') AS executable,
   NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND NOT(p.proname<>'canonical_control_json' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='kitsnode_autobid_config_server'))) AS private
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname='kitsnode_autobid_admin' AND p.proname=ANY($1::text[])`,[names])).rows;
  checks.helpers=rows.length===3&&[
   ['canonical_control_json','jsonb','text','sql',false,false,'i',true,['search_path=pg_catalog']],
   ['execution_control','uuid, uuid, bigint, uuid, text, text, uuid, jsonb','jsonb','plpgsql',true,true,'v',false,['search_path=pg_catalog','lock_timeout=2s','statement_timeout=10s']],
   ['recovery_session_absent','uuid, uuid','boolean','sql',true,true,'v',false,['search_path=pg_catalog']]
  ].every(([name,args,returns,lang,definer,exec,volatility,strict,config])=>rows.some(r=>r.proname===name&&r.args===args&&r.returns===returns&&r.lanname===lang&&r.prosecdef===definer&&r.executable===exec&&r.provolatile===volatility&&r.proisstrict===strict&&r.owned&&r.private&&JSON.stringify(r.proconfig)===JSON.stringify(config)&&(name==='execution_control'?reviewedExecution.includes(normalize(r.prosrc)):normalize(r.prosrc)===sources[name])));
  checks.execution_private=(await db.query(`SELECT NOT EXISTS(SELECT 1 FROM unnest(ARRAY['kitsnode_autobid_execution.rules','kitsnode_autobid_execution.rule_approvals','kitsnode_autobid_execution.attempts','kitsnode_autobid_execution.control_operations','kitsnode_autobid_execution.gate']) rel WHERE has_table_privilege(current_user,rel,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') OR has_any_column_privilege(current_user,rel,'INSERT,UPDATE')) AS ok`)).rows[0]?.ok===true;
  await db.query('ROLLBACK');begun=false;
 }catch{}finally{if(begun)try{await db.query('ROLLBACK');}catch{}try{db?.release();}catch{checks.read_only=false;}}
 return result();
}
