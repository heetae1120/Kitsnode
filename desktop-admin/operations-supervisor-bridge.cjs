'use strict';
const {supervisorDiagnosticStages,supervisorDiagnosticReasons}=require('./operations-supervisor.cjs');
const {sanitizeRankCollectionReason}=require('./foreground-rank-collection-host.cjs');
function installOperationsSupervisorBridge({enabled=false,ipcMain,webContents,getSession,supervisor,cloudStorage,listAccounts,rankCollectionStatus,reportRoot=null,openFolder}={}){
 if(!enabled)return()=>{};
 if(typeof ipcMain?.handle!=='function'||typeof getSession!=='function'||!webContents)throw Error('invalid_configuration');let active=true;
 const sender=e=>active&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
 ipcMain.handle('operations-supervisor:request',async(e,input,...extra)=>{
  if(extra.length||!sender(e)||!input||!['status','run_now','open_folder','shared_accounts','shared_list','shared_read','shared_start'].includes(input.action))return {status:'unavailable'};
  const keys=input.action==='shared_list'?['action','connectionId']:input.action==='shared_read'?['action','connectionId','producerId','key']:['action'];
  const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(x);
  if(Object.keys(input).length!==keys.length||keys.some(k=>!Object.hasOwn(input,k))||keys.includes('connectionId')&&!uuid(input.connectionId)||input.action==='shared_read'&&(!uuid(input.producerId)||typeof input.key!=='string'||!/^보고서\/\d{4}-\d{2}-\d{2}\.json$/.test(input.key)))return {status:'unavailable'};
  const initial=await getSession();if(!initial?.actorId||!initial.sessionId)return {status:'unavailable'};
  let shared;
  try{
   if(input.action==='shared_start'){if(!cloudStorage)return {status:'unavailable'};await cloudStorage.enable();shared={started:true};}
   else if(input.action==='shared_accounts'){
    const accounts=await listAccounts?.();if(accounts?.status!=='ready'||accounts.actorId!==initial.actorId||accounts.sessionId!==initial.sessionId||!Array.isArray(accounts.items)||accounts.items.length>100)return {status:'unavailable'};
    shared={items:accounts.items.filter(x=>uuid(x.scopeId)).map(x=>({connectionId:x.scopeId,name:typeof x.name==='string'?x.name.slice(0,120):'광고주'}))};
   }else if(input.action==='shared_list'||input.action==='shared_read'){
    if(!cloudStorage)return {status:'unavailable'};
    shared=await cloudStorage.request({...input,action:input.action==='shared_list'?'list':'read'},initial);
   }
  }catch{return {status:'unavailable'};}
  if(input.action==='run_now'&&supervisor)void supervisor.runNow().catch(()=>{});
  if(input.action==='open_folder'){if(typeof openFolder!=='function'||!reportRoot)return {status:'unavailable'};await openFolder(reportRoot);}
  const after=await getSession();if(!sender(e)||after?.actorId!==initial.actorId||after?.sessionId!==initial.sessionId||after?.token!==initial.token)return {status:'unavailable'};
  if(shared)return {status:'ready',actorId:initial.actorId,sessionId:initial.sessionId,shared};
  const state=supervisor?.status()??{state:'disabled',mode:'rule_based_supervision',busy:false,lastRunAtMs:null,accountCount:0};
  const diagnostics=(Array.isArray(state.diagnostics)?state.diagnostics:[]).slice(-6).filter(x=>x&&supervisorDiagnosticStages.includes(x.stage)&&supervisorDiagnosticReasons.includes(x.reason)&&(x.connectionId===null||typeof x.connectionId==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x.connectionId))&&Number.isSafeInteger(x.observedAtMs)&&x.observedAtMs>=0).map(x=>({stage:x.stage,reason:x.reason,connectionId:x.connectionId,observedAtMs:x.observedAtMs}));
  const raw=typeof rankCollectionStatus==='function'?rankCollectionStatus():null;
  const count=x=>Number.isSafeInteger(x)&&x>=0&&x<=100000?x:0;
  const issues=new Map();for(const item of Array.isArray(raw?.gaps)?raw.gaps.slice(0,2000):[]){const code=sanitizeRankCollectionReason(item?.reason);issues.set(code,(issues.get(code)??0)+1);}
  const rankCollection=raw?{state:['disabled','stopped','waiting','waiting_auth','collecting','ready','attention'].includes(raw.state)?raw.state:'attention',busy:raw.busy===true,coverage:['unknown','none','partial','current_batch'].includes(raw.coverage)?raw.coverage:'unknown',lastRunAtMs:Number.isSafeInteger(raw.lastRunAtMs)&&raw.lastRunAtMs>=0?raw.lastRunAtMs:null,eligibleCount:count(raw.eligibleCount),publishedCount:count(raw.publishedCount),observedCount:count(raw.observedCount),deferredCount:count(raw.deferredCount),gapCount:Array.isArray(raw.gaps)?raw.gaps.length:0,issues:[...issues].slice(0,12).map(([code,count])=>({code,count}))}:null;
  return {status:'ready',actorId:initial.actorId,sessionId:initial.sessionId,state:{state:state.state,mode:'rule_based_supervision',busy:state.busy,lastRunAtMs:state.lastRunAtMs??null,accountCount:state.accountCount??0,persistenceState:['idle','saved','failed'].includes(state.persistenceState)?state.persistenceState:'idle',diagnostics},cloud:cloudStorage?.status()??null,rankCollection,reportRoot};
 });
 return()=>{active=false;ipcMain.removeHandler('operations-supervisor:request');};
}
module.exports={installOperationsSupervisorBridge};
