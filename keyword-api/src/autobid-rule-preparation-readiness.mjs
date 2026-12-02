import {readFile} from 'node:fs/promises';
const file=new URL('../../supabase/migrations/20261202005139_autobid_rule_preparation.sql',import.meta.url);
const names=['rule_preparation','clear_rule_preparations','purge_rule_preparations'];
const normalize=x=>typeof x==='string'?x.replaceAll('\r\n','\n').trim():null;
export async function inspectRulePreparationReadiness({pool}={}){
 const checks={read_only:false,role:false,snapshot_private:false,helpers:false,lifecycle:false,expiry_index:false};let db,begun=false;
 const result=()=>({ready:Object.values(checks).every(Boolean),checks});if(typeof pool?.connect!=='function')return result();
 try{
  const sql=await readFile(file,'utf8'),sources={};for(const m of sql.matchAll(/CREATE FUNCTION kitsnode_autobid_admin\.([a-z_]+)\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/g))sources[m[1]]=normalize(m[2]);if(Object.keys(sources).length!==3||names.some(n=>!sources[n]))throw Error('source_missing');
  db=await pool.connect();await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;await db.query("SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='2s'");
  checks.read_only=(await db.query("SELECT current_setting('transaction_read_only')='on' AS ok")).rows[0]?.ok===true;
  checks.role=(await db.query("SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kitsnode_autobid_config_server' AND pg_has_role(current_user,oid,'USAGE')) AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication) AND pg_has_role(current_user,oid,'MEMBER')) AS ok")).rows[0]?.ok===true;
  const table=(await db.query(`SELECT c.relrowsecurity AND NOT c.relforcerowsecurity AND NOT pg_has_role(current_user,c.relowner,'USAGE')
   AND NOT has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') AND NOT has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE')
   AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner) AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=c.oid) AS ok,
   (SELECT jsonb_object_agg(attname,jsonb_build_object('type',format_type(atttypid,NULL),'required',attnotnull)) FROM pg_attribute WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped) AS fields,
   EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=c.oid AND contype='f' AND confrelid='kitsnode_autobid_admin.connections'::regclass AND confdeltype='c') AS cascade
   FROM pg_class c WHERE c.oid=to_regclass('kitsnode_autobid_execution.rule_preparations')`)).rows[0];
  const fields={id:'uuid',actor_id:'uuid',session_id:'uuid',connection_id:'uuid',product_id:'text',binding:'jsonb',settings:'jsonb',rule_id:'uuid',rule_version:'bigint',control_version:'bigint',current_bid:'integer',observed_at_ms:'bigint',expires_at_ms:'bigint',stage:'text',save_operation:'uuid',approve_operation:'uuid',approval_expires_at_ms:'bigint'};
  checks.snapshot_private=table?.ok===true&&table.cascade===true&&Object.keys(table.fields||{}).length===17&&Object.entries(fields).every(([name,type])=>table.fields[name]?.type===type&&table.fields[name].required===!['save_operation','approve_operation','approval_expires_at_ms'].includes(name));
  const helpers=(await db.query(`SELECT p.proname,p.prosrc,p.prosecdef,p.proconfig,p.pronargdefaults,oidvectortypes(p.proargtypes) AS args,p.prorettype::regtype::text AS returns,l.lanname,
   p.proowner=(SELECT relowner FROM pg_class WHERE oid='kitsnode_autobid_execution.rule_preparations'::regclass) AS owned,
   has_function_privilege(current_user,p.oid,'EXECUTE') AS executable,
   NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND NOT(p.proname='rule_preparation' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='kitsnode_autobid_config_server'))) AS private
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname='kitsnode_autobid_admin' AND p.proname=ANY($1::text[])`,[names])).rows;
  checks.helpers=helpers.length===3&&[
   ['rule_preparation','uuid, uuid, bigint, uuid, text, text, jsonb, jsonb','jsonb',true,true,1,['search_path=pg_catalog','lock_timeout=2s','statement_timeout=10s']],
   ['clear_rule_preparations','','trigger',true,false,0,['search_path=pg_catalog']],
   ['purge_rule_preparations','integer','integer',false,false,1,['search_path=pg_catalog']]
  ].every(([name,args,returns,definer,exec,defaults,config])=>helpers.some(h=>h.proname===name&&h.args===args&&h.returns===returns&&h.prosecdef===definer&&h.executable===exec&&h.pronargdefaults===defaults&&h.owned&&h.private&&h.lanname==='plpgsql'&&JSON.stringify(h.proconfig)===JSON.stringify(config)&&normalize(h.prosrc)===sources[name]));
  checks.lifecycle=(await db.query(`SELECT t.tgenabled='O' AND t.tgtype=17 AND t.tgnargs=0 AND t.tgqual IS NULL AND t.tgfoid='kitsnode_autobid_admin.clear_rule_preparations()'::regprocedure
   AND ARRAY(SELECT a.attname::text FROM unnest(t.tgattr) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=t.tgrelid AND a.attnum=k.num ORDER BY k.ord)=ARRAY['active','read_allowed','configure_allowed','write_allowed','owner_id','revision','connection_generation','delegation_generation','delegation_expires_at']::text[] AS ok
   FROM pg_trigger t WHERE t.tgrelid='kitsnode_autobid_admin.connections'::regclass AND t.tgname='clear_rule_preparations_on_change' AND NOT t.tgisinternal`)).rows[0]?.ok===true;
  checks.expiry_index=(await db.query(`SELECT i.indisvalid AND i.indisready AND i.indpred IS NULL AND i.indexprs IS NULL AND ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.num ORDER BY k.ord)=ARRAY['expires_at_ms','id']::text[] AS ok FROM pg_index i WHERE i.indexrelid=to_regclass('kitsnode_autobid_execution.rule_preparations_expiry')`)).rows[0]?.ok===true;
  await db.query('ROLLBACK');begun=false;
 }catch{}finally{if(begun)try{await db.query('ROLLBACK');}catch{}try{db?.release();}catch{checks.read_only=false;}}
 return result();
}
