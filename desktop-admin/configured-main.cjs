'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createStartTimingTransport,createStartTimingRecorder}=require('./start-timing.cjs');
const {createFileSessionJournal}=require('./session-journal.cjs');
const {createAdminSessionClient}=require('./admin-session-client.cjs');
const {createSupabaseAuthProvider}=require('./supabase-auth-provider.cjs');
const {createConfiguredTransport}=require('./configured-transport.cjs');
const fields=['serverOrigin','requestOrigin','supabaseOrigin','trustedProjectRef','publishableKey','trustedAdminActorId'];
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
// Independent read-only proof. Credentials are loaded only in a short-lived
// PowerShell/Node child, never in the renderer or the Electron Auth provider.
function createSessionAbsenceProof({configPath,trustedAdminActorId,executable=process.execPath,spawnChild=require('node:child_process').spawn}={}){
 const release=path.resolve(path.dirname(executable),'..');
 const installed=path.basename(executable).toLowerCase()==='kitsnodeadmin.exe';
 const script=installed?path.join(release,'app/scripts/confirm-journal-session-windows.ps1'):path.join(__dirname,'../scripts/confirm-journal-session-windows.ps1');
 const node=installed?path.join(release,'runtime/node/node.exe'):process.env.KITS_ADMIN_RECOVERY_NODE??path.join(process.env.USERPROFILE??'','node24-kits/node-v24.14.1-win-x64/node.exe');
 const powershell=installed?path.join(release,'runtime/powershell/pwsh.exe'):'pwsh.exe';
 let running=null,last=null,lastAt=0;
 return input=>{
  if(!uuid(input?.actorId)||input.actorId!==trustedAdminActorId||!uuid(input.sessionId))return Promise.resolve(false);
  const expected={actorId:input.actorId,sessionId:input.sessionId},key=expected.actorId+':'+expected.sessionId;
  if(running)return running.key===key?running.promise:Promise.resolve(false);
  if(last===key&&Date.now()-lastAt<30000)return Promise.resolve(false);
  const promise=new Promise(resolve=>{
   let child,timer,output='',settled=false;
   const done=ok=>{if(settled)return;settled=true;clearTimeout(timer);resolve(ok===true)};
   try{
    const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!name.startsWith('KITS_')&&!['NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','DATABASE_URL','PGPASSWORD','PGOPTIONS','ELECTRON_RUN_AS_NODE'].includes(name)));
    child=spawnChild(powershell,['-NoProfile','-NonInteractive','-File',script,'-ConfigPath',configPath,'-ActorId',expected.actorId,'-SessionId',expected.sessionId,'-NodeExecutable',node],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});
    timer=setTimeout(()=>{child.kill();done(false)},20000);
    child.stdout.on('data',chunk=>{if(Buffer.byteLength(output)+chunk.length>1024){child.kill();done(false)}else output+=chunk.toString('utf8')});
    child.stderr.on('data',()=>{});child.on('error',()=>done(false));child.on('close',code=>{try{const result=JSON.parse(output);done(code===0&&Object.keys(result).length===3&&result.absent===true&&result.actorId===expected.actorId&&result.sessionId===expected.sessionId)}catch{done(false)}});
   }catch{done(false)}
  });
  running={key,promise};void promise.then(()=>{running=null;last=key;lastAt=Date.now()});return promise;
 };
}
// Bounded local evidence contains no identities, credentials or server details.
function recordSessionDiagnostic(directory,event){
 try{
  const filename=path.join(directory,'session-diagnostics.json');let events=[];
  try{const info=fs.lstatSync(filename);if(!info.isFile()||info.isSymbolicLink()||info.size>65536)return false;const prior=JSON.parse(fs.readFileSync(filename,'utf8'));if(!Array.isArray(prior))return false;events=prior.slice(-63)}catch(error){if(error.code!=='ENOENT')return false}
  const record={at:new Date().toISOString()};
  if(event.event==='startup'){record.event='startup';record.recovery=event.recovery?'required':'not_required'}
  else if(event.event==='session_shutdown'&&['confirmed','not_requested','unconfirmed'].includes(event.revocation)){
   record.event='shutdown';record.revocation=event.revocation;
   if(event.revocation==='unconfirmed'&&event.reason==='deadline')record.reason='deadline';
  }else if(event.event==='logout_attempt'&&[1,2].includes(event.attempt)&&['http','timeout','transport_error','invalid_response'].includes(event.outcome)){
   record.event='logout_attempt';record.attempt=event.attempt;record.outcome=event.outcome;
   if(event.outcome==='http'&&Number.isInteger(event.status)&&event.status>=100&&event.status<=599)record.status=event.status;
  }else if(event.event==='absence_check'&&typeof event.absent==='boolean'){
   record.event='absence_check';record.result=event.absent?'confirmed_absent':'not_confirmed';
  }else return false;
  fs.writeFileSync(filename,JSON.stringify([...events,record])+'\n',{mode:0o600});return true;
 }catch{return false}
}
function validateConfig(value){
 const pinFields=['serverCertificatePath','serverCertificateSha256'],optional=[...pinFields,'performanceCollectionEnabled','administratorLogin','shoppingRankCollectorEnabled','rankObservationPublishingEnabled','rankCollectorSource'];
 if(!value||typeof value!=='object'||Array.isArray(value)||!fields.every(k=>Object.hasOwn(value,k))||Object.keys(value).some(k=>!fields.includes(k)&&!optional.includes(k))||pinFields.some(k=>Object.hasOwn(value,k))&&!pinFields.every(k=>Object.hasOwn(value,k))||Object.hasOwn(value,'performanceCollectionEnabled')&&typeof value.performanceCollectionEnabled!=='boolean')throw Error('invalid_administrator_configuration');
 if(Object.hasOwn(value,'rankObservationPublishingEnabled')&&(typeof value.rankObservationPublishingEnabled!=='boolean'||value.rankObservationPublishingEnabled===true&&value.shoppingRankCollectorEnabled!==true))throw Error('invalid_administrator_configuration');
 if(Object.hasOwn(value,'shoppingRankCollectorEnabled')&&typeof value.shoppingRankCollectorEnabled!=='boolean')throw Error('invalid_administrator_configuration');
 if(Object.hasOwn(value,'rankCollectorSource')&&!['desktop-isolated-pc-v1','chrome-existing-pc-v1'].includes(value.rankCollectorSource))throw Error('invalid_administrator_configuration');
 for(const key of ['serverOrigin','requestOrigin','supabaseOrigin']){
  let url;try{url=new URL(value[key])}catch{throw Error('invalid_administrator_configuration')}
  if(url.protocol!=='https:'||url.origin!==value[key]||url.username||url.password)throw Error('invalid_administrator_configuration');
 }
 if(typeof value.trustedProjectRef!=='string'||!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value.trustedProjectRef)||value.supabaseOrigin!==`https://${value.trustedProjectRef}.supabase.co`||typeof value.publishableKey!=='string'||!/^sb_publishable_[A-Za-z0-9_-]{10,200}$/.test(value.publishableKey)||!uuid(value.trustedAdminActorId))throw Error('invalid_administrator_configuration');
 if(pinFields.every(k=>Object.hasOwn(value,k))&&(!['localhost','127.0.0.1'].includes(new URL(value.serverOrigin).hostname)||typeof value.serverCertificatePath!=='string'||!path.isAbsolute(value.serverCertificatePath)||typeof value.serverCertificateSha256!=='string'||!/^[a-f0-9]{64}$/i.test(value.serverCertificateSha256)))throw Error('invalid_administrator_configuration');
 if(Object.hasOwn(value,'administratorLogin')){
  const login=value.administratorLogin;
  if(!login||typeof login!=='object'||Array.isArray(login)||Object.keys(login).sort().join(',')!=='email,id'||typeof login.id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(login.id)||typeof login.email!=='string'||login.email.length>254||!/^\S+@\S+\.\S+$/.test(login.email))throw Error('invalid_administrator_configuration');
 }
 return Object.freeze(Object.fromEntries([...fields,...optional.filter(k=>Object.hasOwn(value,k))].map(key=>[key,key==='administratorLogin'?Object.freeze({...value[key]}):value[key]])));
}
/** Recovery owns only the ordinary userData lease and identifier journal.
 * It cannot construct Auth, advertising or rank publishing clients. */
function createConfiguredRecoverySession({app,configPath}={}){
 if(typeof configPath!=='string'||!path.isAbsolute(configPath)||!['requestSingleInstanceLock','releaseSingleInstanceLock','getPath'].every(key=>typeof app?.[key]==='function'))throw Error('invalid_administrator_configuration');
 let config;try{const info=fs.lstatSync(configPath);if(!info.isFile()||info.isSymbolicLink()||info.size>8192)throw Error('invalid_file');config=validateConfig(JSON.parse(fs.readFileSync(configPath,'utf8')))}catch{throw Error('invalid_administrator_configuration')}
 let held=false,journal;
 try{
  if(app.requestSingleInstanceLock()!==true)throw Error('administrator_instance_locked');held=true;
  const userData=app.getPath('userData');if(typeof userData!=='string'||!path.isAbsolute(userData))throw Error('invalid_administrator_configuration');
  journal=createFileSessionJournal({directory:path.join(userData,'auth-state'),acquireLease:()=>()=>{if(held){held=false;app.releaseSingleInstanceLock()}}});
  return Object.freeze({trustedAdminActorId:config.trustedAdminActorId,journal});
 }catch(error){try{journal?.close()}catch{}if(held){held=false;try{app.releaseSingleInstanceLock()}catch{}}throw Error(error?.message==='administrator_instance_locked'?'administrator_instance_locked':'invalid_administrator_configuration')}
}
/** Main-only explicit bootstrap. No configuration means the disabled shell.
 * Configuration must be distributed from a trusted administrator-controlled
 * file; it contains public configuration only, never API keys or passwords.
 * Construction makes no network calls. Unresolved recovery records stay blocked.
 */
function createConfiguredDesktopSession({app,configPath,transport}={}){
 if(configPath===undefined)return null;
 if(typeof configPath!=='string'||!path.isAbsolute(configPath)||typeof transport!=='function'||!['requestSingleInstanceLock','releaseSingleInstanceLock','getPath'].every(key=>typeof app?.[key]==='function'))throw Error('invalid_administrator_configuration');
 let config;try{const info=fs.lstatSync(configPath);if(!info.isFile()||info.isSymbolicLink()||info.size>8192)throw Error('invalid_file');config=validateConfig(JSON.parse(fs.readFileSync(configPath,'utf8')))}catch{throw Error('invalid_administrator_configuration')}
 let held=false,journal;
 try{
  const collectorId=config.rankCollectorSource??'desktop-isolated-pc-v1';
  let rankCollectorSecret=collectorId==='chrome-existing-pc-v1'?process.env.KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET:process.env.KITS_ADMIN_RANK_COLLECTOR_SECRET;delete process.env.KITS_ADMIN_RANK_COLLECTOR_SECRET;delete process.env.KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET;
  if(config.rankObservationPublishingEnabled===true&&(typeof rankCollectorSecret!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(rankCollectorSecret)))throw Error('invalid_administrator_configuration');
  if(config.rankObservationPublishingEnabled!==true)rankCollectorSecret=undefined;
  const baseTransport=createConfiguredTransport({...config,publicTransport:transport});
  if(app.requestSingleInstanceLock()!==true)throw Error('administrator_instance_locked');held=true;
  const userData=app.getPath('userData');if(typeof userData!=='string'||!path.isAbsolute(userData))throw Error('invalid_administrator_configuration');
  journal=createFileSessionJournal({directory:path.join(userData,'auth-state'),acquireLease:()=>()=>{if(held){held=false;app.releaseSingleInstanceLock()}}});
  const routedTransport=createStartTimingTransport({transport:baseTransport,record:createStartTimingRecorder(path.join(userData,'auth-state'))});
  const verifyAdminSession=createAdminSessionClient({enabled:true,serverOrigin:config.serverOrigin,requestOrigin:config.requestOrigin,transport:routedTransport});
  recordSessionDiagnostic(path.join(userData,'auth-state'),{event:'startup',recovery:journal.read()!==null});
  const recordAuthEvent=event=>recordSessionDiagnostic(path.join(userData,'auth-state'),event);
  const proveAbsent=createSessionAbsenceProof({configPath,trustedAdminActorId:config.trustedAdminActorId});
  const confirmKnownSessionRevoked=async input=>{
   const absent=await proveAbsent(input);
   recordAuthEvent({event:'absence_check',absent});
   return absent;
  };
  return Object.freeze({recordShutdown:recordAuthEvent,backgroundControlEnabled:true,serverOrigin:config.serverOrigin,requestOrigin:config.requestOrigin,trustedAdminActorId:config.trustedAdminActorId,transport:routedTransport,journal,performanceCollectionEnabled:config.performanceCollectionEnabled===true,loginIdentity:config.administratorLogin,shoppingRankCollectorEnabled:config.shoppingRankCollectorEnabled===true,rankCollectorSource:collectorId,...(collectorId==='chrome-existing-pc-v1'?{chromeRankEndpointFile:path.join(path.dirname(configPath),'chrome-rank','endpoint.json')}:{}),rankObservationPublishingEnabled:config.rankObservationPublishingEnabled===true,getRankCollectorSecret:async id=>id===collectorId?rankCollectorSecret:null,
   confirmJournalRevoked:confirmKnownSessionRevoked,
   providerFactory:({getCredentials})=>createSupabaseAuthProvider({enabled:true,origin:config.supabaseOrigin,trustedProjectRef:config.trustedProjectRef,trustedAdminActorId:config.trustedAdminActorId,publishableKey:config.publishableKey,getCredentials,transport:routedTransport,verifyAdminSession,confirmKnownSessionRevoked,recordLogoutAttempt:recordAuthEvent}),
  });
 }catch(error){try{journal?.close()}catch{}if(held){held=false;try{app.releaseSingleInstanceLock()}catch{}}throw Error(error?.message==='administrator_instance_locked'?'administrator_instance_locked':'invalid_administrator_configuration')}
}
module.exports={createConfiguredDesktopSession,createConfiguredRecoverySession,validateConfig,createSessionAbsenceProof};
