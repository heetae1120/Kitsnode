import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {createHmac} from 'node:crypto';
import {createAccountResolver} from '../keyword-api/src/naver-account-map.mjs';
import {createAutobidDailySpendReader} from '../keyword-api/src/autobid-daily-spend-reader.mjs';
import {readLimitedJson} from '../keyword-api/src/limited-json.mjs';
import {inspectExecutionWorkerReadiness} from '../keyword-api/src/autobid-worker-readiness.mjs';
import {readInstalledWindowsRelease} from './windows-release-install.mjs';
import {createAdminOperationsPlan} from './admin-operations-plan.mjs';
import {regularSource} from './windows-release-manifest.mjs';

const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(x);
const stamp=x=>Number.isSafeInteger(x)&&x>=0;
const sameRule=(a,b)=>['id','connection_id','customer_id','campaign_id','group_id','product_id','rule_version','control_version','connection_generation','delegation_generation','min_bid','max_bid','max_change','confirmed_bid','daily_budget_won','single_writer_agreement','running','stop_reason'].every(k=>a[k]===b[k])&&isDeepStrictEqual(a.windows,b.windows);

async function readArmingEvidence({binding,getOperatorCredentials,fetcher,now}){
 const creds=await getOperatorCredentials(),signal=AbortSignal.timeout(15000),started=now();
 const resolve=createAccountResolver({...creds,fetcher,now,timeoutMs:8000}),account=await resolve(binding.adAccountId,{signal});
 if(account.ok!==true||account.customerId!==binding.customerId||!['OWNER','MASTER'].includes(account.role))return null;
 const read=async endpoint=>{const time=now(),url=new URL(endpoint,'https://api.searchad.naver.com');if(!stamp(time)||time<started||signal.aborted)throw Error();const response=await fetcher(url,{method:'GET',headers:{'X-Timestamp':String(time),'X-API-KEY':creds.apiKey,'X-Customer':binding.customerId,'X-Signature':createHmac('sha256',creds.secretKey).update(`${time}.GET.${endpoint}`).digest('base64')},signal,redirect:'error',credentials:'omit',cache:'no-store'});if(response.status!==200||response.redirected===true||signal.aborted)throw Error();if(response.url){const actual=new URL(response.url);if(actual.origin!==url.origin||actual.pathname!==url.pathname)throw Error();}return readLimitedJson(response,131072);};
 const campaign=await read('/ncc/campaigns/'+binding.campaignId),group=await read('/ncc/adgroups/'+binding.groupId),ad=await read('/ncc/ads/'+binding.productId);
 const exists=x=>x&&typeof x==='object'&&!Array.isArray(x)&&String(x.customerId)===binding.customerId&&x.delFlag!==true&&(x.delFlag===undefined||typeof x.delFlag==='boolean')&&typeof x.userLock==='boolean'&&['ELIGIBLE','PAUSED'].includes(x.status)&&(x.enable===undefined||typeof x.enable==='boolean');
 if(!exists(campaign)||campaign.nccCampaignId!==binding.campaignId||campaign.campaignTp!=='SHOPPING'||!exists(group)||group.nccCampaignId!==binding.campaignId||group.nccAdgroupId!==binding.groupId||group.adgroupType!=='SHOPPING'||group.autobidStrategy?.isAutobidActive!==false||group.autobidStrategy.customerId!==undefined&&String(group.autobidStrategy.customerId)!==binding.customerId||group.autobidStrategy.autobidTargetId!==undefined&&group.autobidStrategy.autobidTargetId!==binding.groupId||group.autobidStrategy.autobidTargetType!==undefined&&group.autobidStrategy.autobidTargetType!=='GRP'||!exists(ad)||ad.nccAdId!==binding.productId||ad.nccAdgroupId!==binding.groupId||ad.type!=='SHOPPING_PRODUCT_AD'||ad.status!=='ELIGIBLE'||ad.userLock!==false||ad.enable===false||ad.adAttr?.useGroupBidAmt!==false||!Number.isSafeInteger(ad.adAttr.bidAmt))return null;
 const observedAtMs=now(),reader=createAutobidDailySpendReader({enabled:true,apiKey:creds.apiKey,secretKey:creds.secretKey,customerId:binding.customerId,fetcher,now,timeoutMs:8000}),spend=await reader.readToday({targetId:binding.productId,signal});
 if(spend.status!=='observed'||signal.aborted)return null;
 const eligible=x=>x.status==='ELIGIBLE'&&x.userLock===false&&x.enable!==false;
 return {binding,observedAtMs,spendWon:spend.spendWon,spendObservedAtMs:spend.observedAtMs,executionEligible:[campaign,group,ad].every(eligible)};
}

/** Trusted owner-maintenance dependency. It issues signed GETs only and makes
 * no proof/consent/rule/advertising writes. The normal worker must refresh its
 * durable target+spend before any claim after resume. Gate OFF permits a full
 * read-only preflight but never returns permission to restore running=true. */
export function createRuleMaintenanceRestoreReadiness({trustedAdminActorId,ruleId,workerPool,workerOperationId,settingsDirectory,installRoot,expectedReleaseSha256,getOperatorCredentials,fetcher=fetch,now=Date.now,inspectWorker=inspectExecutionWorkerReadiness,readInstalledRelease=readInstalledWindowsRelease,readConfiguration}={}){
 if(!uuid(trustedAdminActorId)||!uuid(ruleId)||!uuid(workerOperationId)||typeof workerPool?.connect!=='function'||!path.isAbsolute(settingsDirectory)||!path.isAbsolute(installRoot)||!/^[a-f0-9]{64}$/.test(expectedReleaseSha256)||![getOperatorCredentials,fetcher,now,inspectWorker,readInstalledRelease].every(x=>typeof x==='function'))throw TypeError('invalid_restore_readiness');
 const readSettings=readConfiguration??(async()=>{const values=[];for(const name of ['admin-server.json','admin-client.json']){const filename=path.join(settingsDirectory,name);const info=await regularSource(filename);if(info.size<2||info.size>(name==='admin-server.json'?32768:8192))throw Error();values.push(JSON.parse(await readFile(filename,'utf8')));}return {serverSettings:values[0],clientSettings:values[1]};});
 let lastReport={ok:false,code:'not_checked',requestsAdvertising:false},busy=false;
 const inspect=async({db,rule,gate}={})=>{
  const report={ok:false,readyForRestore:false,code:'restore_readiness_unavailable',requestsAdvertising:false,providerMethods:'GET_ONLY'};
  if(busy)return {...report,code:'restore_readiness_busy'};busy=true;
  try{
   if(typeof db?.query!=='function'||rule?.id!==ruleId||rule.running!==false||rule.stop_reason!=='owner_maintenance_paused'||typeof gate?.enabled!=='boolean')throw Error();
   const installed=await readInstalledRelease({installRoot,settingsDirectory});if(installed.aggregateSha256!==expectedReleaseSha256){report.code='installed_release_changed';return report;}
   const configuration=await readSettings(),plan=createAdminOperationsPlan(configuration),server=configuration.serverSettings,client=configuration.clientSettings;
   if(!plan.ok||server.administratorId!==trustedAdminActorId||plan.worker.enabled!==true||plan.worker.estimatePolicy!=='observed_keyword_rank_pc_v1'||plan.worker.deviceBindingPolicy!=='reviewed_request_contract'||server.advertisingProfilesEnabled!==true||server.rankObservationsEnabled!==true||client.shoppingRankCollectorEnabled!==true||client.rankObservationPublishingEnabled!==true){report.code='dual_worker_configuration_required';return report;}
   if((await inspectWorker({pool:workerPool,operationId:workerOperationId,observedRankEnabled:true})).ready!==true){report.code='worker_readiness_required';return report;}
   const row=(await db.query(`SELECT to_jsonb(r) AS rule,to_jsonb(c) AS connection,to_jsonb(t) AS target,to_jsonb(a) AS approval,
    registry.ready AND registry.version=r.admin_registry_version AND EXISTS(SELECT FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$2::uuid) AND kitsnode_autobid_admin.subject_health($2::uuid) AS administrator_ready,
    kitsnode_autobid_admin.subject_health(c.owner_id) AND NOT kitsnode_autobid_admin.lifecycle_blocked(c.owner_id) AS owner_ready,
    NOT EXISTS(SELECT FROM kitsnode_autobid_admin.advertising_profiles WHERE connection_id=r.connection_id AND group_id=r.group_id) AS never_profiled,
    a.settings_fingerprint=encode(sha256(convert_to(kitsnode_autobid_admin.canonical_control_json(jsonb_build_object('connectionId',r.connection_id,'customerId',r.customer_id,'connectionGeneration',r.connection_generation,'delegationGeneration',r.delegation_generation,'adminRegistryVersion',r.admin_registry_version,'campaignId',r.campaign_id,'groupId',r.group_id,'productId',r.product_id,'minBid',r.min_bid,'maxBid',r.max_bid,'maxChange',r.max_change,'dailyBudgetWon',r.daily_budget_won,'windows',r.windows,'singleWriterAgreement',r.single_writer_agreement)),'UTF8')),'hex') AS approval_matches,
    jsonb_build_object('ruleId',r.id,'connectionId',c.id,'ownerId',c.owner_id,'customerId',c.customer_id,'adAccountId',c.ad_account_id,'connectionRevision',c.revision,'connectionGeneration',c.connection_generation,'delegationGeneration',c.delegation_generation,'adminRegistryVersion',registry.version,'campaignId',r.campaign_id,'groupId',r.group_id,'productId',r.product_id) AS binding,
    floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms,(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date::text AS today
    FROM kitsnode_autobid_execution.rules r JOIN kitsnode_autobid_admin.connections c ON c.id=r.connection_id CROSS JOIN kitsnode_member_private.protected_admin_registry_state registry
    LEFT JOIN kitsnode_autobid_admin.product_targets t ON t.connection_id=c.id AND t.product_id=r.product_id LEFT JOIN kitsnode_autobid_execution.rule_approvals a ON a.rule_id=r.id AND a.active WHERE r.id=$1 AND registry.singleton`,[ruleId,trustedAdminActorId])).rows[0];
   if(!row||!sameRule(row.rule,rule)||row.administrator_ready!==true||row.owner_ready!==true||row.never_profiled!==true||row.approval_matches!==true){report.code='current_authority_or_rule_changed';return report;}
   const r=row.rule,c=row.connection,t=row.target,a=row.approval,time=Number(row.now_ms);
   if(!stamp(time)||Math.abs(now()-time)>30000||!c.active||!c.read_allowed||!c.write_allowed||Date.parse(c.delegation_expires_at)<=time||c.connection_generation!==r.connection_generation||c.delegation_generation!==r.delegation_generation||c.customer_id!==r.customer_id||!t?.active||['connection_generation','delegation_generation','campaign_id','group_id'].some(k=>t[k]!==r[k])||!a?.active||a.approved_by!==trustedAdminActorId||a.rule_version!==r.rule_version||a.connection_generation!==r.connection_generation||a.delegation_generation!==r.delegation_generation||Date.parse(a.expires_at)<=time||r.stop_day===row.today||!r.single_writer_agreement){report.code='consent_or_target_binding_changed';return report;}
   let observedAd=null,methods=[],remote=[];
   const getOnly=async(url,init)=>{const u=new URL(url);if(init?.method!=='GET'||u.origin!=='https://api.searchad.naver.com')throw Error('get_only');methods.push('GET');const response=await fetcher(url,init);const kind=u.pathname==='/ad-accounts'?'account':u.pathname.startsWith('/ncc/campaigns/')?'campaign':u.pathname.startsWith('/ncc/adgroups/')?'group':u.pathname.startsWith('/ncc/ads/')?'ad':u.pathname==='/stats'?'spend':'other';const summary={kind,httpStatus:response.status};if(response.ok&&['campaign','group','ad'].includes(kind)){const body=await response.clone().json();if(kind==='ad')observedAd=body;for(const k of ['status','userLock','enable','delFlag'])if(['string','boolean'].includes(typeof body[k]))summary[k]=body[k];if(kind==='ad'){summary.useGroupBid=body.adAttr?.useGroupBidAmt;summary.bid=body.adAttr?.bidAmt;}}remote.push(summary);return response;};
   const proof=await readArmingEvidence({binding:row.binding,getOperatorCredentials,fetcher:getOnly,now}),finished=now();
   if(!proof||!isDeepStrictEqual(proof.binding,row.binding)||!stamp(proof.observedAtMs)||!stamp(proof.spendObservedAtMs)||!Number.isSafeInteger(proof.spendWon)||proof.spendWon<0||proof.spendWon>=Number(r.daily_budget_won)||finished<proof.observedAtMs||finished-proof.observedAtMs>30000||finished<proof.spendObservedAtMs||finished-proof.spendObservedAtMs>30000||new Date(proof.spendObservedAtMs+32400000).toISOString().slice(0,10)!==row.today||observedAd?.nccAdId!==r.product_id||observedAd?.nccAdgroupId!==r.group_id||observedAd?.adAttr?.useGroupBidAmt!==false||observedAd.adAttr.bidAmt!==r.confirmed_bid){report.code='remote_target_or_budget_unconfirmed';report.providerReadCount=methods.length;report.remote=remote;report.expectedBid=r.confirmed_bid;report.spendWon=proof?.spendWon??null;return report;}
   const current=(await db.query('SELECT to_jsonb(r) AS value FROM kitsnode_autobid_execution.rules r WHERE id=$1',[ruleId])).rows[0]?.value;
   if(!current||!sameRule(current,r)){report.code='rule_changed_during_remote_read';return report;}
   report.ok=true;report.readyForRestore=gate.enabled===true;report.executionEligible=proof.executionEligible;report.code=gate.enabled?(proof.executionEligible?'ready':'ready_armed_advertising_ineligible'):'execution_gate_off';report.currentBid=r.confirmed_bid;report.spendWon=proof.spendWon;report.dailyBudgetWon=Number(r.daily_budget_won);report.observedAtMs=proof.observedAtMs;report.providerReadCount=methods.length;return report;
  }catch{return report;}finally{lastReport={...report};busy=false;}
 };
 return Object.freeze({inspect,verify:async input=>(await inspect(input)).readyForRestore===true,status:()=>Object.freeze({...lastReport})});
}
