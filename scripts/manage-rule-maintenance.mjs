import {createHash} from 'node:crypto';
import {readStandaloneSourceManifest} from './provision-admin-standalone.mjs';

const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(x);
const stamp=x=>Number.isSafeInteger(x)&&x>=0;
const canonical=x=>x instanceof Date?x.toISOString():Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const stableRule=r=>Object.fromEntries(Object.entries(r).filter(([k])=>!['running','control_version','stop_reason','updated_at'].includes(k)));

/** Explicit owner maintenance, never a fabricated desktop Auth operation.
 * Pause preserves settings/consent and records an atomic durable observation.
 * Restore additionally requires an independently verified live worker/authority
 * readiness callback; absent that proof it remains blocked. No advertising API. */
export async function manageRuleMaintenance({pool,trustedAdminActorId,ruleId,operationId,action='pause',apply=false,reviewDigest,reviewedAtMs,now=Date.now,loadManifest=readStandaloneSourceManifest,verifyRestoreReadiness}={}){
 let db,begun=false,committing=false;const fail=code=>({ok:false,phase:committing?'maintenance_commit_unconfirmed':'blocked',code});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||!uuid(ruleId)||!uuid(operationId)||!['pause','restore'].includes(action)||typeof apply!=='boolean'||typeof now!=='function'||apply&&(!/^[a-f0-9]{64}$/.test(reviewDigest)||!stamp(reviewedAtMs)))return fail('invalid_configuration');
 try{
  const time=now(),reviewTime=apply?reviewedAtMs:time;if(!stamp(time)||!stamp(reviewTime)||time<reviewTime||time-reviewTime>120000)return fail('maintenance_review_expired');
  const manifest=await loadManifest();if(!Array.isArray(manifest)||manifest.length!==6)return fail('baseline_unavailable');
  db=await pool.connect();await db.query(apply?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;await db.query("SET LOCAL lock_timeout='2s';SET LOCAL statement_timeout='15s'");
  const owner=(await db.query("SELECT pg_has_role(current_user,c.relowner,'USAGE') AND pg_has_role(current_user,c.relowner,'MEMBER') AND current_user NOT IN('kitsnode_autobid_config_server','kitsnode_autobid_runtime','kitsnode_autobid_execution_worker','kitsnode_autobid_worker','anon','authenticated','service_role') AS ok FROM pg_class c WHERE c.oid='kitsnode_autobid_execution.rules'::regclass")).rows[0]?.ok===true;if(!owner)return fail('owner_connection_required');
  if(apply){await db.query("SELECT pg_advisory_xact_lock(hashtextextended('kitsnode-runtime-credentials-v1',0))");await db.query('SELECT singleton FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton FOR SHARE');await db.query('LOCK TABLE kitsnode_member_private.protected_admin_subjects IN SHARE MODE');}
  const identity=(await db.query("SELECT (SELECT count(*)=1 AND bool_and(subject_id=$1::uuid) FROM kitsnode_member_private.protected_admin_subjects) AND EXISTS(SELECT FROM auth.users WHERE id=$1 AND aud='authenticated' AND deleted_at IS NULL AND is_anonymous IS NOT TRUE AND (banned_until IS NULL OR banned_until<=clock_timestamp())) AS ok",[trustedAdminActorId])).rows[0]?.ok===true;if(!identity)return fail('administrator_required');
  const deployed=(await db.query('SELECT profile,source_manifest FROM kitsnode_member_private.deployment_profile WHERE singleton')).rows[0];if(deployed?.profile!=='standalone_v1'||manifest.some(s=>deployed.source_manifest?.[s.source]!==s.sha256))return fail('baseline_changed');
  const gate=(await db.query('SELECT enabled,xmin::text AS version FROM kitsnode_autobid_execution.gate WHERE singleton'+(apply?' FOR SHARE':''))).rows[0];if(typeof gate?.enabled!=='boolean')return fail('gate_unavailable');
  if(action==='pause'&&gate.enabled)return fail('gate_must_be_off');
  if(apply){await db.query('LOCK TABLE kitsnode_autobid_execution.attempts IN SHARE MODE');await db.query('SELECT id FROM kitsnode_autobid_execution.rules WHERE id=$1 FOR UPDATE',[ruleId]);await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,7))',[operationId]);}
  const previous=(await db.query("SELECT event FROM kitsnode_autobid_execution.observations WHERE event->>'event'='owner_rule_maintenance' AND event->>'operationId'=$1 ORDER BY id LIMIT 1",[operationId])).rows[0]?.event;
  const rule=(await db.query('SELECT to_jsonb(r) AS value FROM kitsnode_autobid_execution.rules r WHERE id=$1',[ruleId])).rows[0]?.value;if(!rule)return fail('rule_missing');
  if(previous){if(previous.ruleId!==ruleId||previous.action!==action||previous.actorId!==trustedAdminActorId||previous.after.control_version!==rule.control_version||previous.after.running!==rule.running)return fail('maintenance_operation_conflict');return {ok:true,phase:'applied',replayed:true,operationId,ruleId,controlVersion:rule.control_version,running:rule.running};}
  const approvals=(await db.query('SELECT to_jsonb(a) AS value FROM kitsnode_autobid_execution.rule_approvals a WHERE rule_id=$1 ORDER BY id',[ruleId])).rows.map(x=>x.value);
  const permission=(await db.query('SELECT id,revision,active,read_allowed,configure_allowed,write_allowed,delegation_expires_at,connection_generation,delegation_generation FROM kitsnode_autobid_admin.connections WHERE id=$1'+(apply?' FOR SHARE':''),[rule.connection_id])).rows[0];
  const unresolved=(await db.query("SELECT EXISTS(SELECT FROM kitsnode_autobid_execution.attempts WHERE state IN('claimed','sending','consumed','paused','unconfirmed')) AS busy")).rows[0]?.busy;if(unresolved!==false)return fail('unresolved_attempts');
  const snapshot={rule,approvals,permission,gate};let pause;
  if(action==='pause'&&rule.running!==true)return fail('rule_not_running');
  if(action==='restore'){
   pause=(await db.query("SELECT event FROM kitsnode_autobid_execution.observations WHERE event->>'event'='owner_rule_maintenance' AND event->>'action'='pause' AND event->>'ruleId'=$1 ORDER BY id DESC LIMIT 1",[ruleId])).rows[0]?.event;
   if(!pause||rule.running!==false||rule.control_version!==pause.after.control_version||rule.stop_reason!=='owner_maintenance_paused'||hash(stableRule(rule))!==hash(stableRule(pause.before.rule))||hash(approvals)!==hash(pause.before.approvals)||hash(permission)!==hash(pause.before.permission))return fail('maintenance_restore_changed');
   if(typeof verifyRestoreReadiness!=='function'||await verifyRestoreReadiness({db,rule,approvals,permission,gate,pause})!==true)return fail('restore_readiness_required');
  }
  const digest=hash({version:1,action,ruleId,operationId,actorId:trustedAdminActorId,reviewedAtMs:reviewTime,snapshot});
  if(!apply){await db.query('ROLLBACK');begun=false;return {ok:true,phase:'preview',action,operationId,ruleId,reviewedAtMs:reviewTime,reviewDigest:digest,snapshot,requestsAdvertising:false};}
  if(digest!==reviewDigest)return fail('maintenance_review_changed');if(now()-reviewTime>120000)return fail('maintenance_review_expired');
  const running=action==='restore',stopReason=running?pause.before.rule.stop_reason:'owner_maintenance_paused';
  const after=(await db.query('UPDATE kitsnode_autobid_execution.rules SET running=$1,stop_reason=$2,control_version=control_version+1,updated_at=clock_timestamp() WHERE id=$3 AND control_version=$4 AND rule_version=$5 AND control_version<9007199254740990 RETURNING to_jsonb(rules) AS value',[running,stopReason,ruleId,rule.control_version,rule.rule_version])).rows[0]?.value;if(!after||after.control_version!==Number(rule.control_version)+1)throw Error('maintenance_changed');
  await db.query('INSERT INTO kitsnode_autobid_execution.observations(event) VALUES($1::jsonb)',[JSON.stringify({event:'owner_rule_maintenance',version:1,operationId,action,actorId:trustedAdminActorId,ruleId,reviewDigest:digest,reviewedAtMs:reviewTime,before:snapshot,after,authentication:'explicit_owner_maintenance_no_auth_session',requestsAdvertising:false})]);
  committing=true;await db.query('COMMIT');begun=false;return {ok:true,phase:'applied',replayed:false,operationId,ruleId,controlVersion:after.control_version,running:after.running,requestsAdvertising:false};
 }catch{return fail('maintenance_failed');}finally{if(begun&&!committing)try{await db.query('ROLLBACK');}catch{}db?.release(committing&&begun?Error('maintenance_commit_unconfirmed'):undefined);}
}
