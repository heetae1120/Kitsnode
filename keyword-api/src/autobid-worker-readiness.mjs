import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {inspectReviewedRankSource} from './autobid-observed-source-readiness.mjs';
const sourceUrl=new URL('../../supabase/migrations/20261202012142_autobid_execution_worker.sql',import.meta.url);
const receiptUrl=new URL('../../supabase/migrations/20261218090600_autobid_no_dispatch_receipt.sql',import.meta.url);
const normalize=x=>typeof x==='string'?x.replaceAll('\r\n','\n').trim():null;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(x);
export function applyReviewedNoDispatchWorkerPatch(body,migration){
 if(typeof body!=='string'||typeof migration!=='string')throw Error('source_missing');
 const branch=/replacement:=\$branch\$([\s\S]*?)\$branch\$;/.exec(migration)?.[1];
 if(!branch?.includes('no_dispatch_receipt_v1'))throw Error('source_missing');
 for(const [before,after] of [["'verify','finish','observe'","'verify','finish','attest_no_dispatch','observe'"],["p_action NOT IN('context','record_target','finish')","p_action NOT IN('context','record_target','finish','attest_no_dispatch')"],["p_action<>'finish'","p_action NOT IN('finish','attest_no_dispatch')"],["CASE WHEN p_action='finish' THEN","CASE WHEN p_action IN('finish','attest_no_dispatch') THEN"],[" IF p_action='finish' THEN",branch]]){
  if(!body.includes(before))throw Error('source_baseline_mismatch');body=body.replaceAll(before,after);
 }
 return normalize(body);
}
const workspaceCheck='kitsnode_autobid_admin.workspace_enabled(r.connection_id,r.connection_generation,r.delegation_generation) AND ';
const workspaceBody=`select exists(select 1 from kitsnode_autobid_admin.workspace_links l
 where l.connection_id=cid and l.connection_generation=cg and l.delegation_generation=dg
 and l.applicant is not null and l.activated_by is not null and l.applicant<>l.activated_by)`;
const activationBody=`begin
 if new.running and not kitsnode_autobid_admin.workspace_enabled(new.connection_id,new.connection_generation,new.delegation_generation)
 then raise exception 'advertiser request and operator activation required' using errcode='42501'; end if;
 return new;
end`;

// Only the reviewed activation trigger can coexist with this rule variant.
// Its trigger return type prevents direct invocation as a worker RPC.
async function inspectWorkspaceGate(db){
 const rows=(await db.query(`SELECT p.proname,p.prosrc,p.oid,oidvectortypes(p.proargtypes) AS args,
 p.prorettype::regtype::text AS result,l.lanname,p.proconfig,p.prosecdef,
 p.proowner=(SELECT c.relowner FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace WHERE ns.nspname='kitsnode_autobid_execution' AND c.relname='rules') AS owned,
 NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 WHERE a.grantee<>p.proowner AND (p.proname<>'require_workspace_activation' OR a.grantee<>0 OR a.is_grantable)) AS restricted
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
 WHERE n.nspname='kitsnode_autobid_admin' AND p.proname IN ('workspace_enabled','require_workspace_activation')`)).rows;
 const gate=rows.find(row=>row.proname==='workspace_enabled');
 const trigger=rows.find(row=>row.proname==='require_workspace_activation');
 if(rows.length!==2||!gate||!trigger||!rows.every(row=>row.owned&&row.restricted&&row.prosecdef&&JSON.stringify(row.proconfig)==='["search_path=pg_catalog"]'))return null;
 if(gate.args!=='uuid, uuid, uuid'||gate.result!=='boolean'||gate.lanname!=='sql'||normalize(gate.prosrc)!==workspaceBody)return null;
 if(trigger.args!==''||trigger.result!=='trigger'||trigger.lanname!=='plpgsql'||normalize(trigger.prosrc)!==activationBody)return null;
 return trigger.oid;
}
export async function inspectExecutionWorkerReadiness({pool,operationId,observedRankEnabled=false,noDispatchReceiptRequired=false}={}){
 const checks={read_only:false,worker_role:false,helpers:false,no_direct_access:false,credential_binding:operationId===undefined};let db,begun=false;const result=()=>({ready:Object.values(checks).every(Boolean),checks});
 if(typeof observedRankEnabled!=='boolean'||typeof noDispatchReceiptRequired!=='boolean'||typeof pool?.connect!=='function'||operationId!==undefined&&!uuid(operationId))return result();
 try{
  const sql=await readFile(sourceUrl,'utf8'),sources={};for(const m of sql.matchAll(/CREATE FUNCTION kitsnode_autobid_admin\.([a-z_]+)\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/g))sources[m[1]]=normalize(m[2]);if(Object.keys(sources).length!==2||!sources.worker_rule||!sources.worker_action)throw Error('source_missing');
  const patchedAction=applyReviewedNoDispatchWorkerPatch(sources.worker_action,await readFile(receiptUrl,'utf8'));
  db=await pool.connect();await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;await db.query("SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='2s'");checks.read_only=(await db.query("SELECT current_setting('transaction_read_only')='on' AS ok")).rows[0]?.ok===true;
  checks.worker_role=(await db.query(`SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kitsnode_autobid_execution_worker' AND NOT rolcanlogin AND NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication) AND rolconfig IS NULL AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid) AND pg_has_role(current_user,oid,'USAGE'))
   AND NOT pg_has_role(current_user,'kitsnode_autobid_config_server','MEMBER') AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication) AND pg_has_role(current_user,oid,'MEMBER')) AND NOT has_database_privilege(current_user,current_database(),'CREATE')
   AND NOT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname IN('public','auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') AND has_schema_privilege(current_user,oid,'CREATE')) AS ok`)).rows[0]?.ok===true;
  const helpers=(await db.query(`SELECT p.proname,p.prosrc,p.prosecdef,p.proconfig,oidvectortypes(p.proargtypes) AS args,p.prorettype::regtype::text AS returns,l.lanname,
   p.proowner=(SELECT c.relowner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='kitsnode_autobid_execution' AND c.relname='rules') AS owned,has_function_privilege(current_user,p.oid,'EXECUTE') AS executable,
   NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND NOT(p.proname='worker_action' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='kitsnode_autobid_execution_worker'))) AS private
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname='kitsnode_autobid_admin' AND p.proname IN('worker_rule','worker_action')`)).rows;
  const reviewedRule=sources.worker_rule.replace('r.running AND r.single_writer_agreement','r.running AND '+workspaceCheck+'r.single_writer_agreement');
  const workspace=helpers.some(h=>h.proname==='worker_rule'&&normalize(h.prosrc)===reviewedRule);
  const triggerOid=workspace?await inspectWorkspaceGate(db):null;
  if(workspace&&!triggerOid)return result();
  checks.helpers=helpers.length===2&&[['worker_rule','uuid, uuid, boolean, bigint',false,false,['search_path=pg_catalog']],['worker_action','uuid, text, jsonb',true,true,['search_path=pg_catalog','lock_timeout=2s','statement_timeout=10s']]].every(([name,args,definer,exec,config])=>helpers.some(h=>h.proname===name&&h.args===args&&h.returns==='jsonb'&&h.prosecdef===definer&&h.executable===exec&&h.owned&&h.private&&h.lanname==='plpgsql'&&JSON.stringify(h.proconfig)===JSON.stringify(config)&&(name==='worker_action'?(normalize(h.prosrc)===patchedAction||!noDispatchReceiptRequired&&normalize(h.prosrc)===sources[name]):normalize(h.prosrc)===(workspace?reviewedRule:sources[name]))));
  const rankSource=await inspectReviewedRankSource(db,{required:observedRankEnabled});
  checks.no_direct_access=rankSource.valid&&(await db.query(`SELECT NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') AND c.relkind IN('r','p') AND (pg_has_role(current_user,c.relowner,'USAGE') OR has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE')))
   AND NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') AND has_schema_privilege(current_user,n.oid,'USAGE') AND has_function_privilege(current_user,p.oid,'EXECUTE') AND NOT(n.nspname='kitsnode_autobid_admin' AND (p.oid=coalesce($2::oid,0::oid) OR p.proname='worker_action' OR $1::boolean AND p.proname='rank_observation_worker'))) AS ok`,[rankSource.available,triggerOid])).rows[0]?.ok===true;
  if(operationId!==undefined)checks.credential_binding=(await db.query("SELECT current_user='kitsnode_autobid_worker' AND EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname=current_user AND r.rolcanlogin AND r.rolconnlimit=6 AND shobj_description(r.oid,'pg_authid')=$1 AND (SELECT count(*)=1 AND bool_and(p.rolname='kitsnode_autobid_execution_worker' AND NOT m.admin_option) FROM pg_auth_members m JOIN pg_roles p ON p.oid=m.roleid WHERE m.member=r.oid)) AS ok",[`kitsnode_worker_v1:${operationId}:${createHash('sha256').update(sql).digest('hex')}`])).rows[0]?.ok===true;
  await db.query('ROLLBACK');begun=false;
 }catch{}finally{if(begun)try{await db.query('ROLLBACK');}catch{}try{db?.release();}catch{checks.read_only=false;}}
 return result();
}
