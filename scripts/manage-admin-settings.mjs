import {readFile,open,rename,unlink} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {regularSource} from './windows-release-manifest.mjs';
import {installedLaunchEnvironment} from './windows-installed-launch.mjs';
import {inspectWindowsReleaseHost} from './windows-release-install.mjs';
import {createAdminOperationsPlan} from './admin-operations-plan.mjs';
const root=path.dirname(fileURLToPath(import.meta.url)),names=['admin-server.json','admin-client.json'];
const limits=[32768,8192];
const fields=['performanceReportsEnabled','performanceHistoryEnabled','performanceCollectionEnabled','dailyBudgetEnabled','executionControlEnabled','rulePreparationEnabled','executionWorkerEnabled'];
const profiles={off:0,reports:2,budget:4,controls:6,operations:6,worker:7,keyword_worker:7};
const workerProfile=profile=>profile==='worker'||profile==='keyword_worker';
function workerOptions(options){
 const keyword=options.profile==='keyword_worker',estimatePolicy=keyword?(options.estimatePolicy??'observed_keyword_rank_pc_v1'):options.estimatePolicy,maxRefreshTargets=options.maxRefreshTargets??(keyword?1:5);
 if(!['naver_average_position_bid_v1','observed_keyword_rank_pc_v1'].includes(estimatePolicy)||keyword&&estimatePolicy!=='observed_keyword_rank_pc_v1'||!['provider_echo','reviewed_request_contract'].includes(options.deviceBindingPolicy)||!Number.isInteger(maxRefreshTargets)||maxRefreshTargets<1||maxRefreshTargets>100)fail('explicit_worker_policy_required');
 return {estimatePolicy,deviceBindingPolicy:options.deviceBindingPolicy,maxRefreshTargets};
}
const hash=x=>createHash('sha256').update(x).digest('hex'),digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const fail=code=>{throw Object.assign(Error(code),{code});};
function administratorLogin(value){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='email,id'||typeof value.id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(value.id)||typeof value.email!=='string'||value.email.length>254||!/^\S+@\S+\.\S+$/.test(value.email))fail('invalid_administrator_login');return {id:value.id,email:value.email};}
function loginSummary(client){if(!Object.hasOwn(client,'administratorLogin'))return null;const value=administratorLogin(client.administratorLogin);return {id:value.id,emailSha256:hash(value.email)};}
function directory(options){const value=options.settingsDirectory??path.join(process.env.LOCALAPPDATA??'','KitsnodeAdmin');if(!path.isAbsolute(value))fail('invalid_settings_directory');return path.resolve(value);}
async function bounded(filename,limit=32768){const info=await regularSource(filename);if(info.size<2||info.size>limit)fail('invalid_settings_file');const bytes=await readFile(filename);if(bytes.length>limit)fail('invalid_settings_file');return bytes;}
async function absent(filename){try{await regularSource(filename);return false;}catch(error){if(error.code==='ENOENT')return true;throw error;}}
function reviewTime(options){const now=(options.now??Date.now)(),time=options.reviewedAtMs??now;if(!Number.isSafeInteger(now)||!Number.isSafeInteger(time)||time<0||time>now||now-time>120000)fail('settings_review_expired');return time;}
function parsePair(bytes){if(!Array.isArray(bytes)||bytes.length!==2||bytes.some((x,index)=>!Buffer.isBuffer(x)||x.length<2||x.length>limits[index]))fail('invalid_settings_file');const [serverSettings,clientSettings]=bytes.map(x=>JSON.parse(x.toString('utf8')));if(createAdminOperationsPlan({serverSettings,clientSettings}).ok!==true)fail('invalid_public_configuration');return {serverSettings,clientSettings};}
function targetSummary(bytes){const settings=parsePair(bytes),report=createAdminOperationsPlan(settings);return {features:report.features,worker:report.worker,...(report.keywordOperations?{keywordOperations:report.keywordOperations}:{}),administratorLoginSummary:loginSummary(settings.clientSettings)};}
async function pair(dir){return Promise.all(names.map((name,index)=>bounded(path.join(dir,name),limits[index])));}
function desired(bytes,options){
 if(!Object.hasOwn(profiles,options.profile))fail('invalid_settings_profile');
 const {serverSettings:server,clientSettings:client}=parsePair(bytes);
 // Source selection is deliberately independent of profile defaults: preserve
 // all budgets, worker limits, write flags and identity fields byte-for-value.
 if(Object.hasOwn(options,'rankCollectorSource')){
  if(options.profile!=='keyword_worker'||!['desktop-isolated-pc-v1','chrome-existing-pc-v1'].includes(options.rankCollectorSource)||['campaignBudgetWrite','administratorLogin','estimatePolicy','deviceBindingPolicy','maxRefreshTargets'].some(k=>Object.hasOwn(options,k)))fail('invalid_rank_source_option');
  const report=createAdminOperationsPlan({serverSettings:server,clientSettings:client});
  if(report.worker.enabled!==true||report.worker.estimatePolicy!=='observed_keyword_rank_pc_v1'||server.rankObservationsEnabled!==true||client.rankObservationPublishingEnabled!==true)fail('existing_operations_profile_required');
  server.rankCollectorSource=options.rankCollectorSource;client.rankCollectorSource=options.rankCollectorSource;
  const next=[server,client].map(x=>Buffer.from(JSON.stringify(x,null,2)+'\n'));parsePair(next);return next;
 }
 // A narrow opt-in for an already reviewed profile. Do not replace its worker
 // model, device binding or capacity with initial-profile defaults.
 if(Object.hasOwn(options,'campaignBudgetWrite')){
  if(!['read_only','reviewed_write'].includes(options.campaignBudgetWrite)||!['operations','keyword_worker'].includes(options.profile))fail('invalid_campaign_budget_write_option');
  if(server.campaignBudgetEnabled!==true||fields.some((field,index)=>(server[field]===true)!==(index<profiles[options.profile])))fail('existing_operations_profile_required');
  if(Object.hasOwn(options,'administratorLogin'))fail('campaign_budget_option_requires_unchanged_settings');
  if(options.profile==='keyword_worker'){
   const report=createAdminOperationsPlan({serverSettings:server,clientSettings:client});
   if(report.worker.enabled!==true||report.worker.estimatePolicy!=='observed_keyword_rank_pc_v1')fail('existing_operations_profile_required');
   for(const [option,field]of [['estimatePolicy','workerEstimatePolicy'],['deviceBindingPolicy','workerDeviceBindingPolicy'],['maxRefreshTargets','workerMaxRefreshTargets']])if(Object.hasOwn(options,option)&&options[option]!==server[field])fail('campaign_budget_option_requires_unchanged_settings');
  }else if(['estimatePolicy','deviceBindingPolicy','maxRefreshTargets'].some(k=>Object.hasOwn(options,k)))fail('campaign_budget_option_requires_unchanged_settings');
  server.campaignBudgetWriteEnabled=options.campaignBudgetWrite==='reviewed_write';
  const next=[Buffer.from(JSON.stringify(server,null,2)+'\n'),bytes[1]];parsePair(next);return next;
 }
 if(Object.hasOwn(options,'administratorLogin'))client.administratorLogin=administratorLogin(options.administratorLogin);
 if(options.profile==='operations'){Object.assign(server,{groupAdvertisingEnabled:true,groupAdvertisingWriteEnabled:false,advertisingProfilesEnabled:true,campaignBudgetEnabled:true,campaignBudgetWriteEnabled:false,crossExclusionsEnabled:true,crossExclusionsWriteEnabled:false,rankObservationsEnabled:false});Object.assign(client,{shoppingRankCollectorEnabled:true,rankObservationPublishingEnabled:false});}
 if(options.profile==='keyword_worker'){Object.assign(server,{groupAdvertisingEnabled:true,groupAdvertisingWriteEnabled:true,advertisingProfilesEnabled:true,campaignBudgetEnabled:true,campaignBudgetWriteEnabled:false,crossExclusionsEnabled:true,crossExclusionsWriteEnabled:true,rankObservationsEnabled:true});Object.assign(client,{shoppingRankCollectorEnabled:true,rankObservationPublishingEnabled:true});}
 if(options.profile==='off'){for(const k of ['groupAdvertisingEnabled','groupAdvertisingWriteEnabled','advertisingProfilesEnabled','campaignBudgetEnabled','campaignBudgetWriteEnabled','crossExclusionsEnabled','crossExclusionsWriteEnabled','rankObservationsEnabled'])if(Object.hasOwn(server,k))server[k]=false;for(const k of ['shoppingRankCollectorEnabled','rankObservationPublishingEnabled'])if(Object.hasOwn(client,k))client[k]=false;}
 fields.forEach((field,index)=>{server[field]=index<profiles[options.profile];});client.performanceCollectionEnabled=server.performanceCollectionEnabled;
 for(const field of ['workerEstimatePolicy','workerDeviceBindingPolicy','workerMaxRefreshTargets'])delete server[field];
 if(workerProfile(options.profile)){
  const policy=workerOptions(options);
  if(policy.estimatePolicy==='observed_keyword_rank_pc_v1'&&!(server.advertisingProfilesEnabled===true&&server.rankObservationsEnabled===true&&client.shoppingRankCollectorEnabled===true&&client.rankObservationPublishingEnabled===true))fail('observed_rank_source_required');
  Object.assign(server,{workerEstimatePolicy:policy.estimatePolicy,workerDeviceBindingPolicy:policy.deviceBindingPolicy,workerMaxRefreshTargets:policy.maxRefreshTargets});
 }
 const next=[server,client].map(x=>Buffer.from(JSON.stringify(x,null,2)+'\n'));parsePair(next);return next;
}
async function idle(options,dir){const state=await(options.inspectHost??inspectWindowsReleaseHost)({settingsRoot:dir,repositoryRoot:path.dirname(root),installRoot:options.installRoot??path.join(process.env.LOCALAPPDATA??path.dirname(dir),'KitsnodeAdminProgram')});if(state?.idle!==true||!Array.isArray(state.reasons)||state.reasons.length)fail('program_or_autostart_not_idle');}
function plan(dir,before,next,options){const reviewedAtMs=reviewTime(options),report=createAdminOperationsPlan(parsePair(next));return {ok:true,phase:'preview',profile:options.profile,reviewedAtMs,reviewDigest:hash(JSON.stringify({directory:dir,reviewedAtMs,profile:options.profile,before:before.map(hash),next:next.map(hash)})),features:report.features,worker:report.worker.enabled===true?report.worker:{enabled:false},...(options.profile==='keyword_worker'?{ruleDispatch:{selection:'private_worker_profile_history',observedPolicy:'observed_keyword_rank_pc_v1',legacyPolicy:'naver_average_position_bid_v1',legacyEligibility:'never_profiled_only',missingObservedEvidence:'hold',classificationFailure:'hold'}}:{}),...(report.keywordOperations?{keywordOperations:report.keywordOperations}:{}),administratorLoginSummary:loginSummary(parsePair(next).clientSettings),...(Object.hasOwn(options,'campaignBudgetWrite')?{campaignBudgetWrite:options.campaignBudgetWrite,settingsScope:'campaign_budget_write_flag_only'}:{}),...(Object.hasOwn(options,'rankCollectorSource')?{rankCollectorSource:options.rankCollectorSource,settingsScope:'rank_collector_source_only'}:{}),changesSettings:false,startsProgram:false,changesDatabase:false};}
export async function previewAdminSettings(options={}){const dir=directory(options);if(!await absent(path.join(dir,'.operations-change.json')))fail('settings_change_unconfirmed');const before=await pair(dir),next=desired(before,options);return plan(dir,before,next,options);}

/** A native write handle excludes startup readers and other writers. Its child
 * watches stdin EOF, so a killed parent cannot leave a stale ownership marker. */
export async function acquireSettingsWriteLease(dir,{powershellExecutable}={}){
 if(process.platform!=='win32')fail('windows_required');
 const bundled=path.resolve(root,'../../runtime/powershell/pwsh.exe');
 const executable=powershellExecutable??(!await absent(bundled)?bundled:path.join(process.env.USERPROFILE,'.cache','codex-runtimes','codex-primary-runtime','dependencies','native','powershell','pwsh.exe'));await regularSource(executable);
 const child=spawn(executable,['-NoProfile','-NonInteractive','-File',path.join(root,'admin-settings-write-lease.ps1'),'-SettingsDirectory',dir],{windowsHide:true,env:installedLaunchEnvironment(),stdio:['pipe','pipe','pipe']});
 child.stdin.on('error',()=>{});child.stderr.resume();
 try{await new Promise((resolve,reject)=>{let text='';const timer=setTimeout(()=>reject(Error('settings_lease_unavailable')),10000);const done=fn=>{clearTimeout(timer);fn();};child.once('error',()=>done(()=>reject(Error('settings_lease_unavailable'))));child.once('exit',()=>done(()=>reject(Error('settings_lease_unavailable'))));child.stdout.on('data',data=>{text+=data;if(text.length>1024)done(()=>reject(Error('settings_lease_unavailable')));else if(text.includes('\n')){try{if(JSON.parse(text.trim()).phase!=='leased')throw Error();done(resolve);}catch{done(()=>reject(Error('settings_lease_unavailable')));}}});});}
 catch{child.stdin.end();child.kill();fail('settings_busy');}
 return {assertHeld(){if(child.exitCode!==null||child.signalCode!==null)fail('settings_lease_lost');},async close(){child.stdin.end();if(child.exitCode===null)await new Promise(resolve=>{const timer=setTimeout(()=>{child.kill();resolve();},5000);child.once('exit',()=>{clearTimeout(timer);resolve();});});}};
}
async function atomic(filename,bytes,beforeRename=()=>{}){const temporary=path.join(path.dirname(filename),`.operations-${randomUUID()}.tmp`);let handle;try{handle=await open(temporary,'wx',0o600);await handle.writeFile(bytes);await handle.sync();await handle.close();handle=null;await beforeRename();await rename(temporary,filename);}finally{await handle?.close();await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}}
function record(bytes){return names.map((name,index)=>({name,sha256:hash(bytes[index]),base64:bytes[index].toString('base64')}));}
async function writePair(dir,bytes,lease,options,expected){for(let index=0;index<names.length;index++){lease.assertHeld();reviewTime(options);await atomic(path.join(dir,names[index]),bytes[index],async()=>{lease.assertHeld();reviewTime(options);if(hash(await bounded(path.join(dir,names[index]),limits[index]))!==hash(expected[index]))fail('settings_external_change');reviewTime(options);});}if(JSON.stringify((await pair(dir)).map(hash))!==JSON.stringify(bytes.map(hash)))fail('settings_write_unconfirmed');}
async function locked(options,action){const dir=directory(options),lease=await(options.acquireLease??acquireSettingsWriteLease)(dir,options);try{lease.assertHeld();return await action(dir,lease);}finally{await lease.close();}}
export async function applyAdminSettings(options={}){
 if(!digest(options.reviewDigest)||!Number.isSafeInteger(options.reviewedAtMs))fail('settings_review_required');
 return locked(options,async(dir,lease)=>{
  if(!await absent(path.join(dir,'.operations-change.json')))fail('settings_change_unconfirmed');
  const before=await pair(dir),next=desired(before,options),review=plan(dir,before,next,options);if(review.reviewDigest!==options.reviewDigest)fail('settings_review_changed');
  await idle(options,dir);lease.assertHeld();reviewTime(options);if(JSON.stringify((await pair(dir)).map(hash))!==JSON.stringify(before.map(hash)))fail('settings_review_changed');const operationId=randomUUID(),journal={schemaVersion:1,operationId,before:record(before),next:record(next)};
  const marker=path.join(dir,'.operations-change.json'),handle=await open(marker,'wx',0o600);try{await handle.writeFile(JSON.stringify(journal));await handle.sync();}finally{await handle.close();}
  // Keep the durable journal after any interrupted pair change. Launchers refuse it.
  await writePair(dir,next,lease,options,before);lease.assertHeld();reviewTime(options);await unlink(marker);
  return {ok:true,phase:'applied',operationId,profile:options.profile,changesSettings:true,startsProgram:false,changesDatabase:false,requires:['review_autostart_manifest','review_database_gate','explicit_program_start']};
 });
}
async function recovery(dir,options){
 const raw=await bounded(path.join(dir,'.operations-change.json'),180000),journal=JSON.parse(raw),old=[],next=[];
 if(journal?.schemaVersion!==1||typeof journal.operationId!=='string'||!/^[a-f0-9-]{36}$/.test(journal.operationId)||Object.keys(journal).sort().join(',')!=='before,next,operationId,schemaVersion')fail('invalid_settings_journal');
 for(const [key,list]of [['before',old],['next',next]]){if(!Array.isArray(journal[key])||journal[key].length!==2)fail('invalid_settings_journal');journal[key].forEach((item,index)=>{if(item?.name!==names[index]||!digest(item.sha256)||typeof item.base64!=='string'||item.base64.length>45000||Object.keys(item).sort().join(',')!=='base64,name,sha256')fail('invalid_settings_journal');const bytes=Buffer.from(item.base64,'base64');if(hash(bytes)!==item.sha256||bytes.length>32768)fail('invalid_settings_journal');list.push(bytes);});}
 parsePair(old);parsePair(next);const current=await pair(dir);for(let i=0;i<2;i++)if(![hash(old[i]),hash(next[i])].includes(hash(current[i])))fail('settings_recovery_external_change');
 if(!['finish','rollback'].includes(options.recoveryAction))fail('invalid_settings_recovery_action');const reviewedAtMs=reviewTime(options);
 const target=options.recoveryAction==='finish'?next:old;
 return {review:{ok:true,phase:'recovery_preview',operationId:journal.operationId,recoveryAction:options.recoveryAction,reviewedAtMs,reviewDigest:hash(JSON.stringify({dir,journal:hash(raw),current:current.map(hash),action:options.recoveryAction,reviewedAtMs})),target:targetSummary(target),changesSettings:false,startsProgram:false},target,current};
}
export async function previewAdminSettingsRecovery(options={}){return(await recovery(directory(options),options)).review;}
export async function recoverAdminSettings(options={}){if(!digest(options.reviewDigest)||!Number.isSafeInteger(options.reviewedAtMs))fail('settings_review_required');return locked(options,async(dir,lease)=>{const value=await recovery(dir,options);if(value.review.reviewDigest!==options.reviewDigest)fail('settings_review_changed');await idle(options,dir);reviewTime(options);if((await recovery(dir,options)).review.reviewDigest!==options.reviewDigest)fail('settings_review_changed');await writePair(dir,value.target,lease,options,value.current);lease.assertHeld();reviewTime(options);await unlink(path.join(dir,'.operations-change.json'));return {ok:true,phase:'recovered',operationId:value.review.operationId,recoveryAction:options.recoveryAction,changesSettings:true,startsProgram:false,changesDatabase:false};});}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const args=process.argv.slice(2),action=args.shift()??'preview',options={},keys={'--settings-directory':'settingsDirectory','--profile':'profile','--review-digest':'reviewDigest','--reviewed-at-ms':'reviewedAtMs','--estimate-policy':'estimatePolicy','--device-binding':'deviceBindingPolicy','--max-targets':'maxRefreshTargets','--recovery-action':'recoveryAction','--login-id':'administratorLoginId','--login-email':'administratorAuthEmail','--campaign-budget-write':'campaignBudgetWrite','--rank-collector-source':'rankCollectorSource'};for(let i=0;i<args.length;i+=2){const key=keys[args[i]];if(!key||Object.hasOwn(options,key)||!args[i+1]||args[i+1].startsWith('--'))fail('invalid_arguments');options[key]=['reviewedAtMs','maxRefreshTargets'].includes(key)?Number(args[i+1]):args[i+1];}if(Object.hasOwn(options,'administratorLoginId')!==Object.hasOwn(options,'administratorAuthEmail'))fail('invalid_arguments');if(Object.hasOwn(options,'administratorLoginId')){options.administratorLogin=administratorLogin({id:options.administratorLoginId,email:options.administratorAuthEmail});delete options.administratorLoginId;delete options.administratorAuthEmail;}if(!['preview','apply','recovery-preview','recover'].includes(action))fail('invalid_arguments');console.log(JSON.stringify(await ({preview:previewAdminSettings,apply:applyAdminSettings,'recovery-preview':previewAdminSettingsRecovery,recover:recoverAdminSettings})[action](options)));}
 catch(error){console.log(JSON.stringify({ok:false,code:/^[a-z][a-z0-9_]+$/.test(error.code??'')?error.code:'settings_management_failed'}));process.exitCode=1;}
}
