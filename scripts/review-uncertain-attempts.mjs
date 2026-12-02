import path from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {readStandaloneSourceManifest} from './provision-admin-standalone.mjs';

export const uncertainAttemptStates=Object.freeze(['claimed','sending','consumed','paused','unconfirmed']);
export const uncertainReviewCheckIds=Object.freeze(['database_read_only','owner_connection','designated_administrator','installed_baseline']);
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
const number=value=>Number.isSafeInteger(value)&&value>=0;
const classifications=Object.freeze({claimed:'unfinished_claim',sending:'unfinished_dispatch_preparation',consumed:'dispatch_may_have_occurred',paused:'external_change_review',unconfirmed:'remote_result_unknown'});
const policy=()=>({automaticRetry:false,changesLedger:false,changesRules:false,changesApprovals:false,requestsNaver:false,originalOutcome:'unknown',settlementProvider:'not_configured',insufficientEvidence:['matching_current_bid','elapsed_time','worker_termination','program_restart','manual_settled_flag'],requires:['independent_remote_request_finality','independent_worker_fencing','authorized_current_observation','review_rule_approval','explicit_rule_start']});
const empty=()=>Object.fromEntries(uncertainReviewCheckIds.map(id=>[id,false]));
const failed=(checks=empty(),phase='failed',code='uncertain_review_failed')=>({ok:false,phase,readOnly:true,retry:'disabled',checks,code});
function caseReport(row){
 if(!uuid(row.id)||!Object.hasOwn(classifications,row.state)||!number(Number(row.attempt_version)))throw Error('invalid_case');
 const flags=['historical_scope_fields_present','current_rule_present','current_connection_present','current_rule_matches_historical_fields','current_connection_matches_historical_fields'];
 if(flags.some(key=>typeof row[key]!=='boolean'))throw Error('invalid_case');
 const evidenceRequiresReview=['independent_remote_request_finality','independent_worker_fencing','authorized_current_observation'];
 if(!row.historical_scope_fields_present)evidenceRequiresReview.unshift('historical_scope_missing');
 if(!row.current_rule_present||!row.current_rule_matches_historical_fields)evidenceRequiresReview.push('current_rule_scope_differs_or_missing');
 if(!row.current_connection_present||!row.current_connection_matches_historical_fields)evidenceRequiresReview.push('current_connection_generation_differs_or_missing');
 return {attemptId:row.id.toLowerCase(),attemptVersion:Number(row.attempt_version),state:row.state,classification:classifications[row.state],action:'keep_quarantined',retry:'disabled',originalOutcome:'unknown',
  scopeFields:{historicalPresent:row.historical_scope_fields_present,currentRulePresent:row.current_rule_present,currentConnectionPresent:row.current_connection_present,currentRuleMatchesHistoricalFields:row.current_rule_matches_historical_fields,currentConnectionMatchesHistoricalFields:row.current_connection_matches_historical_fields},evidenceRequiresReview};
}

/** Owner maintenance inspection only. All SELECTs share one read-only snapshot.
 * This never calls the reconciliation service or any provider/worker action. */
export async function reviewUncertainAttempts({pool,trustedAdminActorId,limit=50,afterAttemptId=null,loadManifest=readStandaloneSourceManifest}={}){
 const checks=empty();let db,begun=false;
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||!Number.isSafeInteger(limit)||limit<1||limit>100||afterAttemptId!==null&&!uuid(afterAttemptId)||typeof loadManifest!=='function')return failed(checks,'blocked','invalid_review_configuration');
 try{
  const manifest=await loadManifest();if(!Array.isArray(manifest)||manifest.length!==6||new Set(manifest.map(item=>item?.source)).size!==6||manifest.some(item=>typeof item.source!=='string'||!/^[a-f0-9]{64}$/.test(item.sha256)))throw Error('invalid_manifest');
  db=await pool.connect();await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
  await db.query("SET LOCAL statement_timeout='10s'");await db.query("SET LOCAL lock_timeout='2s'");
  const control=(await db.query(`SELECT current_setting('transaction_read_only')='on' AND current_setting('transaction_isolation')='repeatable read' AS read_only,
   current_user='postgres' AND session_user='postgres' AND
   (SELECT count(*)=2 AND bool_and(c.relowner=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres')) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='kitsnode_autobid_execution' AND c.relname IN('attempts','rules') AND c.relkind='r') AS owner_connection,
   (SELECT count(*)=1 AND bool_and(subject_id=$1::uuid) FROM kitsnode_member_private.protected_admin_subjects) AND
   EXISTS(SELECT 1 FROM auth.users WHERE id=$1::uuid AND aud='authenticated' AND deleted_at IS NULL AND is_anonymous IS NOT TRUE AND (banned_until IS NULL OR banned_until<=transaction_timestamp())) AS administrator,
   floor(extract(epoch FROM transaction_timestamp())*1000)::text AS snapshot_ms`,[trustedAdminActorId])).rows[0];
  checks.database_read_only=control?.read_only===true;checks.owner_connection=control?.owner_connection===true;checks.designated_administrator=control?.administrator===true;
  const rows=(await db.query("SELECT singleton,profile,source_manifest FROM kitsnode_member_private.deployment_profile")).rows;
  const stored=rows.length===1&&rows[0].singleton===true&&rows[0].profile==='standalone_v1'?rows[0].source_manifest:null;
  checks.installed_baseline=Boolean(stored&&typeof stored==='object'&&!Array.isArray(stored)&&Object.keys(stored).length===6&&manifest.every(item=>stored[item.source]===item.sha256));
  if(!Object.values(checks).every(Boolean)){await db.query('ROLLBACK');begun=false;return failed(checks,'blocked','uncertain_review_prerequisites_missing');}
  const counts=Object.fromEntries(uncertainAttemptStates.map(state=>[state,0]));
  for(const row of (await db.query('SELECT state,count(*)::text AS count FROM kitsnode_autobid_execution.attempts WHERE state=ANY($1::text[]) GROUP BY state',[uncertainAttemptStates])).rows){const count=Number(row.count);if(!Object.hasOwn(counts,row.state)||!number(count))throw Error('invalid_count');counts[row.state]=count;}
  const total=Object.values(counts).reduce((a,b)=>a+b,0);if(!number(total)||!number(Number(control.snapshot_ms)))throw Error('invalid_count');
  const pending=(await db.query(`SELECT a.id::text,a.state,a.attempt_version::text,
   a.connection_id IS NOT NULL AND a.campaign_id IS NOT NULL AND a.group_id IS NOT NULL AS historical_scope_fields_present,
   r.id IS NOT NULL AS current_rule_present,c.id IS NOT NULL AS current_connection_present,
   coalesce(r.connection_id=a.connection_id AND r.customer_id=a.customer_id AND r.product_id=a.product_id AND r.campaign_id=a.campaign_id AND r.group_id=a.group_id AND r.connection_generation=a.connection_generation AND r.delegation_generation=a.delegation_generation,false) AS current_rule_matches_historical_fields,
   coalesce(c.customer_id=a.customer_id AND c.connection_generation=a.connection_generation AND c.delegation_generation=a.delegation_generation,false) AS current_connection_matches_historical_fields
   FROM kitsnode_autobid_execution.attempts a LEFT JOIN kitsnode_autobid_execution.rules r ON r.id=a.rule_id LEFT JOIN kitsnode_autobid_admin.connections c ON c.id=a.connection_id
   WHERE a.state=ANY($1::text[]) AND ($2::uuid IS NULL OR a.id>$2::uuid) ORDER BY a.id LIMIT $3`,[uncertainAttemptStates,afterAttemptId,limit+1])).rows;
  if(pending.length>limit+1)throw Error('invalid_page');const cases=pending.slice(0,limit).map(caseReport),hasMore=pending.length>limit;
  await db.query('ROLLBACK');begun=false;
  return {ok:true,phase:'reviewed',readOnly:true,retry:'disabled',checks,snapshot:{scope:'single_database_snapshot',atMs:Number(control.snapshot_ms),subsequentChanges:'not_observed'},counts:{...counts,total},cases,hasMore,nextCursor:hasMore?cases.at(-1).attemptId:null,policy:policy()};
 }catch{return failed(checks);}
 finally{if(begun)try{await db.query('ROLLBACK');begun=false;}catch{}try{db?.release(begun?Error('review_transaction_unconfirmed'):undefined);}catch{}}
}

export async function runUncertainAttemptReview({env=process.env,createPool=options=>new pg.Pool(options),review=reviewUncertainAttempts}={}){
 if(env.KITS_ADMIN_UNCERTAIN_REVIEW!=='read_only')return failed(empty(),'disabled','uncertain_review_disabled');
 let pool,result;
 try{
  const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),url=new URL(config.databaseUrl),local=['127.0.0.1','localhost','[::1]'].includes(url.hostname);
  const username=decodeURIComponent(url.username),owner=url.hostname===`db.${config.trustedProjectRef}.supabase.co`&&username==='postgres'||url.hostname.endsWith('.pooler.supabase.com')&&username===`postgres.${config.trustedProjectRef}`;
  if(!local&&!owner||local&&username!=='postgres')throw Error('owner_required');
  pool=createPool({...createAdminDatabasePoolConfig(config,{readOnly:true}),max:1,idleTimeoutMillis:1000});
  result=await review({pool,trustedAdminActorId:config.trustedAdminActorId,limit:env.KITS_ADMIN_UNCERTAIN_LIMIT===undefined?50:Number(env.KITS_ADMIN_UNCERTAIN_LIMIT),afterAttemptId:env.KITS_ADMIN_UNCERTAIN_AFTER??null});
 }catch{result=failed();}
 finally{if(pool)try{await pool.end();}catch{result=failed();}}
 return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const report=await runUncertainAttemptReview();console.log(JSON.stringify(report));process.exitCode=report.ok?0:1;
}
