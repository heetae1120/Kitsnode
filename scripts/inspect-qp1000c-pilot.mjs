import {lstat,realpath,mkdir,open,unlink} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';

export const qpPilotScope=Object.freeze({ruleId:'0724a94e-7c9c-4ad2-8f3e-71072604ac30',connectionId:'b0be2ae0-1f3c-4276-872f-8fe2243c7bda',campaignId:'cmp-a001-02-000000011327143',groupId:'grp-a001-02-000000076231013',productId:'nad-a001-02-000000616801563'});
const stamp=x=>{const n=typeof x==='string'&&/^\d+$/.test(x)?Number(x):x;return Number.isSafeInteger(n)&&n>=0?n:null;};
const token=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,100}$/.test(x)?x:null;
const amount=x=>{const n=stamp(x);return n!==null&&n<=1000000000?n:null;};
const bid=x=>Number.isSafeInteger(x)&&x>=50&&x<=100000&&x%10===0?x:null;
const iso=x=>{try{const d=x instanceof Date?x:new Date(x);return Number.isFinite(d.getTime())?d.toISOString():null;}catch{return null;}};
const safeWindows=x=>Array.isArray(x)&&x.length<=7?x.map(w=>({day:stamp(w?.day),startMinute:stamp(w?.startMinute),endMinute:stamp(w?.endMinute),pcRank:stamp(w?.pcRank),mobileRank:stamp(w?.mobileRank),maxBid:bid(w?.maxBid)})):null;
const failure=()=>({ok:false,code:'qp_readonly_diagnostics_unavailable',readOnly:true,requestsAdvertising:false});
const reportReceipts=new WeakMap();

/** Fixed pilot scope only. No arbitrary SQL, rule IDs, raw events, collector
 * challenge/nonce/signature, credentials or Auth sessions enter the report. */
export async function inspectQpPilot({pool,now=Date.now}={}){
 let db,begun=false;
 try{
  if(typeof pool?.connect!=='function'||typeof now!=='function'||stamp(now())===null)return failure();
  db=await pool.connect();await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
  await db.query("SET LOCAL statement_timeout='15s';SET LOCAL lock_timeout='2s'");
  const owner=(await db.query("SELECT pg_has_role(current_user,c.relowner,'USAGE') AND current_user NOT IN('anon','authenticated','service_role','kitsnode_autobid_config_server','kitsnode_autobid_runtime','kitsnode_autobid_execution_worker','kitsnode_autobid_worker') AS ok FROM pg_class c WHERE c.oid='kitsnode_autobid_execution.rules'::regclass")).rows[0]?.ok;
  if(owner!==true)throw Error();
  const r=(await db.query('SELECT id,connection_id,campaign_id,group_id,product_id,rule_version,control_version,running,confirmed_bid,min_bid,max_bid,max_change,daily_budget_won,windows,stop_reason,stop_day FROM kitsnode_autobid_execution.rules WHERE id=$1',[qpPilotScope.ruleId])).rows[0];
  if(!r||r.connection_id!==qpPilotScope.connectionId||r.campaign_id!==qpPilotScope.campaignId||r.group_id!==qpPilotScope.groupId||r.product_id!==qpPilotScope.productId||typeof r.running!=='boolean')throw Error();
  const gate=(await db.query('SELECT enabled,xmin::text AS version FROM kitsnode_autobid_execution.gate WHERE singleton')).rows[0];if(typeof gate?.enabled!=='boolean'||stamp(gate.version)===null)throw Error();
  const observations=(await db.query("SELECT profile_revision,rule_version,bid,observed_at_ms,received_at_ms,observation->>'status' AS status,observation->>'rank' AS rank,observation->>'searchedThroughRank' AS searched_through_rank,observation->>'device' AS device,observation->>'surface' AS surface,observation->>'collectorId' AS collector_id FROM kitsnode_autobid_admin.rank_collector_observations WHERE rule_id=$1 AND connection_id=$2 ORDER BY observed_at_ms DESC,id DESC LIMIT 6",[qpPilotScope.ruleId,qpPilotScope.connectionId])).rows;
  const attempts=(await db.query('SELECT id,state,reason,rule_version,control_version,slot_ms,before_bid,proposed_bid,created_at,finished_at FROM kitsnode_autobid_execution.attempts WHERE rule_id=$1 ORDER BY created_at DESC,id DESC LIMIT 10',[qpPilotScope.ruleId])).rows;
  const events=(await db.query("SELECT id,created_at,event->>'event' AS kind,event->>'reason' AS reason,event->>'state' AS state,event->>'status' AS status,event->>'scheduledAtMs' AS scheduled_at_ms FROM kitsnode_autobid_execution.observations WHERE event->>'ruleId'=$1 ORDER BY id DESC LIMIT 10",[qpPilotScope.ruleId])).rows;
  const unresolved=(await db.query("SELECT count(*)::int AS count FROM kitsnode_autobid_execution.attempts WHERE rule_id=$1 AND state IN('claimed','sending','consumed','paused','unconfirmed')",[qpPilotScope.ruleId])).rows[0]?.count;
  if(!Number.isSafeInteger(unresolved)||unresolved<0)throw Error();
  const observedAtMs=stamp(now());if(observedAtMs===null)throw Error();
  const report={schemaVersion:1,ok:true,readOnly:true,requestsAdvertising:false,observedAt:new Date(observedAtMs).toISOString(),scope:{...qpPilotScope},gate:{enabled:gate.enabled,version:String(gate.version)},rule:{ruleVersion:stamp(r.rule_version),controlVersion:stamp(r.control_version),running:r.running,confirmedBid:bid(r.confirmed_bid),minBid:bid(r.min_bid),maxBid:bid(r.max_bid),maxChange:amount(r.max_change),dailyBudgetWon:amount(r.daily_budget_won),windows:safeWindows(r.windows),stopReason:token(r.stop_reason),stopDay:r.stop_day?String(r.stop_day).slice(0,10):null},unresolvedAttempts:unresolved,rankObservations:observations.slice(0,6).map(o=>({profileRevision:stamp(o.profile_revision),ruleVersion:stamp(o.rule_version),bid:bid(o.bid),observedAtMs:stamp(o.observed_at_ms),receivedAtMs:stamp(o.received_at_ms),ageMs:stamp(o.observed_at_ms)!==null&&observedAtMs>=Number(o.observed_at_ms)?observedAtMs-Number(o.observed_at_ms):null,status:['observed','not_found'].includes(o.status)?o.status:null,rank:o.status==='observed'&&stamp(o.rank)>=1&&stamp(o.rank)<=100?stamp(o.rank):null,searchedThroughRank:stamp(o.searched_through_rank),device:o.device==='PC'?'PC':null,surface:o.surface==='SHOPPING_SEARCH'?'SHOPPING_SEARCH':null,collectorId:token(o.collector_id)})),attempts:attempts.slice(0,10).map(a=>({id:token(a.id),state:token(a.state),reason:token(a.reason),ruleVersion:stamp(a.rule_version),controlVersion:stamp(a.control_version),slotMs:stamp(a.slot_ms),beforeBid:bid(a.before_bid),proposedBid:bid(a.proposed_bid),createdAt:iso(a.created_at),finishedAt:a.finished_at?iso(a.finished_at):null})),events:events.slice(0,10).map(e=>({id:stamp(e.id),createdAt:iso(e.created_at),kind:token(e.kind),reason:token(e.reason),state:token(e.state),status:token(e.status),scheduledAtMs:stamp(e.scheduled_at_ms)}))};
  await db.query('COMMIT');begun=false;reportReceipts.set(report,JSON.stringify(report,null,2)+'\n');return report;
 }catch{if(begun)try{await db?.query('ROLLBACK');begun=false;}catch{}return failure();}
 finally{db?.release(begun?Error('readonly_transaction_unconfirmed'):undefined);}
}

async function safeDirectory(directory){
 if(!path.isAbsolute(directory))throw Error();
 for(let cursor=path.resolve(directory);;cursor=path.dirname(cursor)){
  let info;try{info=await lstat(cursor);}catch(e){if(e.code!=='ENOENT')throw e;}
  if(info&&(info.isSymbolicLink()||!info.isDirectory()||path.resolve(await realpath(cursor)).toLowerCase()!==cursor.toLowerCase()))throw Error();
  if(path.dirname(cursor)===cursor)break;
 }
 await mkdir(directory,{recursive:true,mode:0o700});const info=await lstat(directory);if(!info.isDirectory()||info.isSymbolicLink()||path.resolve(await realpath(directory)).toLowerCase()!==path.resolve(directory).toLowerCase())throw Error();
}
export async function recordQpPilotReport(report,{outputDirectory}={}){
 const bytes=reportReceipts.get(report);if(typeof bytes!=='string')throw Error('invalid_diagnostics_report');
 await safeDirectory(outputDirectory);const filename=path.join(outputDirectory,`qp1000c-${Date.parse(report.observedAt)}-${randomUUID()}.json`);let handle;
 try{handle=await open(filename,'wx',0o600);await handle.writeFile(bytes);await handle.sync();await handle.close();handle=null;return filename;}catch{await handle?.close();await unlink(filename).catch(()=>{});throw Error('diagnostics_record_unavailable');}
}
export async function inspectQpPilotEnvironment(env=process.env){
 let pool;try{
  if(env.KITS_QP_PILOT_DIAGNOSTICS!=='readonly_v1')return failure();
  const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'});pool=new pg.Pool(createAdminDatabasePoolConfig(config,{readOnly:true}));const report=await inspectQpPilot({pool});if(!report.ok)return report;
  const reportPath=await recordQpPilotReport(report,{outputDirectory:env.KITS_QP_PILOT_OUTPUT});return {...report,reportPath};
 }catch{return failure();}finally{await pool?.end();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const result=await inspectQpPilotEnvironment();console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;}
