import {readFile} from 'node:fs/promises';
const source=new URL('../../supabase/migrations/20261204023703_autobid_rank_observation_source.sql',import.meta.url);
const normalize=x=>typeof x==='string'?x.replaceAll('\r\n','\n').trim():null;
/** Recognizes only this reviewed optional worker RPC, including body and ACL.
 * No arbitrary additional worker function becomes an allowed capability. */
export async function inspectReviewedRankSource(db,{required=false}={}){
 const failed={valid:false,available:false};if(typeof db?.query!=='function'||typeof required!=='boolean')return failed;
 try{
  const sql=await readFile(source,'utf8'),match=/CREATE FUNCTION kitsnode_autobid_admin\.rank_observation_worker\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/.exec(sql);if(!match)return failed;
  const rows=(await db.query("SELECT p.prosrc,p.prosecdef,p.proconfig,oidvectortypes(p.proargtypes) AS args,p.prorettype::regtype::text AS returns,l.lanname,p.proowner=(SELECT c.relowner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='kitsnode_autobid_execution' AND c.relname='rules') AS owned,has_function_privilege('kitsnode_autobid_execution_worker',p.oid,'EXECUTE') AS executable,NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND a.grantee<>(SELECT oid FROM pg_roles WHERE rolname='kitsnode_autobid_execution_worker')) AS private FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname='kitsnode_autobid_admin' AND p.proname='rank_observation_worker'")).rows;
  if(!rows.length)return {valid:!required,available:false};
  const h=rows[0],valid=rows.length===1&&h.args==='uuid, jsonb, integer'&&h.returns==='jsonb'&&h.lanname==='plpgsql'&&h.prosecdef===true&&h.owned===true&&h.executable===true&&h.private===true&&JSON.stringify(h.proconfig)===JSON.stringify(['search_path=pg_catalog','lock_timeout=2s','statement_timeout=10s'])&&normalize(h.prosrc)===normalize(match[1]);
  return {valid,available:valid};
 }catch{return failed;}
}
