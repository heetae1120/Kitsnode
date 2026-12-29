const {createWebExposureMonitor,monitorRun}=require('./web-exposure-monitor.cjs');
const webMonitorHosts=new Set();
const {createWebObservationStore}=require('./rui-web-observations.cjs');
const {installBackgroundLifecycle}=require('./background-lifecycle.cjs');
const {createRuiControlHost,describeControlRequest}=require('./rui-control-host.cjs');
const {createRuiPerformanceHost}=require('./rui-performance-host.cjs');
const {createSupervisionCloud}=require('./supervision-cloud.cjs');
const {createExposureObservationLedger}=require('./exposure-observation-ledger.cjs');
const {installExposureObservationBridge}=require('./exposure-observation-bridge.cjs');
'use strict';
const {installKeywordPerformanceBridge}=require('./keyword-performance-bridge.cjs');
const {installGroupAdvertisingBridge}=require('./group-advertising-bridge.cjs');
const {installCampaignAdvertisingBridge}=require('./campaign-advertising-bridge.cjs');
const {installProfileExecutionBridge}=require('./profile-execution-bridge.cjs');
const {installProfileOperationStopRuntime}=require('./profile-operation-stop-runtime.cjs');
const {portfolioSchedules}=require('./portfolio-schedule.cjs');
const {createForegroundRankCollectionHost}=require('./foreground-rank-collection-host.cjs');
const {createRankObservationClient}=require('./rank-observation-client.cjs');
const {installCrossExclusionBridge}=require('./cross-exclusion-bridge.cjs');
const {createShoppingRankCollector}=require('./shopping-rank-collector.cjs');
const {createChromeRankCollector}=require('./chrome-rank-collector.cjs');
const {installShoppingRankBridge}=require('./shopping-rank-bridge.cjs');
const {createOperationsSupervisor}=require('./operations-supervisor.cjs');
const {installOperationsSupervisorBridge}=require('./operations-supervisor-bridge.cjs');
const {installCampaignBudgetBridge}=require('./campaign-budget-bridge.cjs');
// Desktop review shell only. Main never enables the isolated IPC candidate.
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const {installAdvertiserBridge}=require('./advertiser-bridge.cjs');
const {installAdminDataBridge}=require('./admin-data-bridge.cjs');
const {installProductDataBridge,createExactTargetFreshener}=require('./product-data-bridge.cjs');
const {installAdvertisingProfilesBridge}=require('./advertising-profiles-bridge.cjs');
const {installPortfolioBridge}=require('./portfolio-bridge.cjs');
const {installPerformanceReportBridge}=require('./performance-report-bridge.cjs');
const {installDailyBudgetBridge}=require('./daily-budget-bridge.cjs');
const {installExecutionControlBridge}=require('./execution-control-bridge.cjs');
const {installRulePreparationBridge}=require('./rule-preparation-bridge.cjs');
const {installExecutionHostBridge}=require('./execution-host-bridge.cjs');
const {installManagedConnectionBridge}=require('./managed-connection-bridge.cjs');
const {createNativePerformanceReportExport}=require('./performance-report-export.cjs');
const {createPerformanceCollectionHost}=require('./performance-collection-host.cjs');
const {createSessionLifecycle}=require('./session-lifecycle.cjs');
const {createSessionRenewalHost}=require('./session-renewal-host.cjs');
const {createAdvertisingScheduleRuntime}=require('./advertising-schedule-runtime.cjs');
const {installAdvertisingScheduleStatusBridge}=require('./advertising-schedule-status-bridge.cjs');
const {installSessionIpc}=require('./session-ipc.cjs');
const {createCredentialBroker}=require('./credential-broker.cjs');
const assets = Object.freeze({
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/schedule-wheel.css': ['schedule-wheel.css', 'text/css; charset=utf-8'],
  '/operations-calendar.css': ['operations-calendar.css', 'text/css; charset=utf-8'],
  '/operations-flow.css': ['operations-flow.css', 'text/css; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/autobid-product-settings-panel.css': ['autobid-product-settings-panel.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/request.bundle.js': ['request.bundle.js', 'text/javascript; charset=utf-8'],
});
const indexUrl = 'kitsadmin://ui/index.html';
const csp = "default-src 'none'; script-src kitsadmin:; style-src kitsadmin:; img-src kitsadmin:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'";
function createHandler(read = readFile) {
  return async request => {
    let parsed; try { parsed = new URL(request.url); } catch { return new Response(null, {status: 400}); }
    const item = parsed.protocol === 'kitsadmin:' && parsed.host === 'ui' && !parsed.username && !parsed.password && !parsed.search && !parsed.hash && assets[parsed.pathname];
    if (!item || request.method !== 'GET') return new Response(null, {status: 404});
    try {
      const body = await read(path.join(__dirname, 'ui', item[0]));
      return new Response(body, {headers: {'content-type': item[1], 'content-security-policy': csp, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store'}});
    } catch { return new Response(null, {status: 500}); }
  };
}
function install({app, BrowserWindow, protocol, session, ipcMain, dialog, shell, Tray, Menu, nativeImage}, {isolatedBridge, isolatedSession} = {}) {
  const advertisingScheduleRuntimes=new Set(),ruiReportHosts=new Set(),ruiControlHosts=new Set();let backgroundController;
  const collectionHosts=new Set(),operationsHosts=new Set(),rankCollectors=new Set(),rankPublishers=new Set(),rankCollectionHosts=new Set(),exposureLedgers=new Set(),telemetryWrites=new Set();
  if(isolatedBridge && isolatedSession) throw Error('invalid_configuration');
  // The session preload always sends credential input on login. Never enable
  // it with a provider-only mode that cannot consume that input.
  if(isolatedSession&&typeof isolatedSession.providerFactory!=='function')throw Error('invalid_configuration');
  const broker=isolatedSession?createCredentialBroker({loginIdentity:isolatedSession.loginIdentity}):null;
  const provider=broker?isolatedSession.providerFactory({getCredentials:broker.consume}):null;
  const lifecycle=isolatedSession ? createSessionLifecycle({enabled:true,provider,now:isolatedSession.now,journal:isolatedSession.journal,confirmJournalRevoked:isolatedSession.confirmJournalRevoked}) : null;
  // Keep the verified login only for this process, protected by Windows.
  const {safeStorage: vault, net} = require('electron');
  let sealed = null, retry = false, generation = 0;
  function forgetLogin() {
    generation++;
    sealed?.fill(0);
    sealed = null;
    retry = false;
  }
  async function loginAndRemember(input) {
    const ticket = generation;
    const result = await broker.run(input, lifecycle.login);
    if (ticket === generation && result.status === 'authenticated') {
      forgetLogin();
      try {
        if (vault?.isEncryptionAvailable()) sealed = vault.encryptString(JSON.stringify(input));
      } catch { /* Allow interactive login even when Windows protection is unavailable. */ }
    }
    return result;
  }
  async function renewOrRecover() {
    if (net?.isOnline?.() === false) return {status:'unavailable'};
    const ticket = generation;
    const before = lifecycle.status();
    if (before.status === 'refreshing') return;
    const result = await lifecycle.refresh();
    if (ticket !== generation || !sealed || result.status === 'authenticated') return;
    if (!retry || lifecycle.status().status !== 'signed_out') return;
    await lifecycle.reconcileRecovery();
    if (ticket !== generation || lifecycle.recoveryStatus().status !== 'not_required') return;
    retry = false;
    try {
      const input = JSON.parse(vault.decryptString(sealed));
      const recovered = await loginAndRemember(input);
      if (recovered.status !== "authenticated") forgetLogin();
    } catch { forgetLogin(); }
  }
  lifecycle?.subscribe(event => {
    if (event?.kind === 'refresh_failed' && sealed) retry = true;
    if (event?.kind === 'refresh_succeeded') retry = false;
  });
  const renewalHost=lifecycle?createSessionRenewalHost({getSession:lifecycle.getSession,refreshSession:renewOrRecover,...(isolatedSession.now?{now:isolatedSession.now}:{}),...(isolatedSession.renewalTimers??{})}):null;
  protocol.registerSchemesAsPrivileged([{scheme:'kitsadmin', privileges:{standard:true, secure:true, supportFetchAPI:true}}]);
  app.enableSandbox();
  function makeWindow() {
    const win = new BrowserWindow({width:1180, height:800, minWidth:800, minHeight:600, show:false,
      webPreferences:{nodeIntegration:false, contextIsolation:true, sandbox:true, webSecurity:true, webviewTag:false, ...(isolatedSession?.backgroundControlEnabled===true?{backgroundThrottling:false}:{}), ...(isolatedSession ? {preload:path.join(__dirname,'session-preload.cjs')} : isolatedBridge ? {preload:path.join(__dirname,'advertiser-preload.cjs')} : {})}});
    if (isolatedSession) {
      const disposeSession=installSessionIpc({enabled:true,ipcMain,webContents:win.webContents,lifecycle:{...lifecycle,logout(){forgetLogin();return lifecycle.logout()}},...(broker?{loginWithCredentials:loginAndRemember}:{})});
      const controlHandlers=new Map();
      const controlIpc={handle:(name,fn)=>{ipcMain.handle(name,fn);controlHandlers.set(name,fn);},removeHandler:name=>{controlHandlers.delete(name);ipcMain.removeHandler(name);}};
      const bridgeOptions={enabled:true,ipcMain:controlIpc,webContents:win.webContents,getSession:lifecycle.getSession,subscribeSession:lifecycle.subscribe,transport:isolatedSession.transport,serverOrigin:isolatedSession.serverOrigin,requestOrigin:isolatedSession.requestOrigin};
      const ruiConfig=isolatedSession.trustedAdminActorId&&typeof app.getPath==='function'?path.join(app.getPath('userData'),'rui-report-bridge.json'):null;
      if(ruiConfig&&require('node:fs').existsSync(ruiConfig)){const host=createRuiPerformanceHost({...bridgeOptions,recoveryStatus:lifecycle.recoveryStatus,ownerWindow:win,configPath:ruiConfig});ruiReportHosts.add(host);host.start();win.once('closed',()=>{host.stop();ruiReportHosts.delete(host)});}
      bridgeOptions.ensureTargetFresh=createExactTargetFreshener({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});
      const disposeKeywordPerformance=installKeywordPerformanceBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});

      let advertisingScheduleRuntime,disposeAdvertisingScheduleStatus;
      const exportReport=isolatedSession.exportReport??createNativePerformanceReportExport({enabled:typeof dialog?.showSaveDialog==='function',dialog,ownerWindow:win});
      let supervisionCloud;let disposeBridge,disposeAccounts,disposeProducts,disposeReports,disposeBudgets,disposeControls,disposePreparation,disposeExecutionHost,disposeConnections,disposePortfolio,disposeExportPortfolio,disposeExportProfiles,disposeProfiles,disposePortfolioProfiles,disposeProfileOperationStop,disposeCampaignBudget,disposeProfileExecution,disposeGroupAdvertising,disposeCampaignAdvertising,disposeCrossExclusions,disposeSupervision,operationsSupervisor,disposeSupervisorPortfolio,disposeSupervisorProfiles,rankCollector,rankPublisher,rankCollectionHost,disposeSourceProfiles,disposeRank,collectionHost,exposureLedger,disposeExposure,disposeExposureControls;try{disposeBridge=installAdvertiserBridge(bridgeOptions);disposeAccounts=installAdminDataBridge(bridgeOptions);disposeProducts=installProductDataBridge(bridgeOptions);disposeReports=installPerformanceReportBridge({...bridgeOptions,exportReport,readScheduleRecords:()=>advertisingScheduleRuntime?.host.status().records,readPortfolio:(event,input)=>disposeExportPortfolio?.read(event,input),...(isolatedSession.now?{now:isolatedSession.now}:{})});disposeBudgets=installDailyBudgetBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});disposeControls=installExecutionControlBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{}),onState:value=>{if(value.action==='stop'&&advertisingScheduleRuntime){const job=advertisingScheduleRuntime.disarm({actorId:value.session.actorId,connectionId:value.input.connectionId,campaignId:value.input.campaignId,productId:value.input.productId});telemetryWrites.add(job);void job.then(()=>telemetryWrites.delete(job),()=>telemetryWrites.delete(job));}if(value.state.running||!exposureLedger)return;const records=exposureLedger.snapshotForCompany({actorId:value.session.actorId,connectionId:value.input.connectionId});for(const r of records.filter(r=>r.productId===value.input.productId&&r.ruleId===value.state.ruleId&&r.episodeState==='active')){const scope=Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,r[k]]));const result=exposureLedger.stop({session:value.session,scope,execution:value.state});if(result.ok&&operationsSupervisor?.persistExposure){const job=operationsSupervisor.persistExposure({connectionId:scope.connectionId,episodeId:result.episodeId});telemetryWrites.add(job);void job.then(()=>telemetryWrites.delete(job),()=>telemetryWrites.delete(job));}}}});disposePreparation=installRulePreparationBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});disposeExecutionHost=installExecutionHostBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});
        exposureLedger=createExposureObservationLedger({enabled:true,ownsSnapshot:capture=>rankCollector?.ownsSnapshot(capture)===true,getSession:lifecycle.getSession,subscribeSession:lifecycle.subscribe,...(isolatedSession.now?{now:isolatedSession.now}:{})});exposureLedgers.add(exposureLedger);
        const persistTelemetry=(connectionId,result)=>{if(!result?.ok||!result.episodeId||typeof operationsSupervisor?.persistExposure!=='function')return;const job=operationsSupervisor.persistExposure({connectionId,episodeId:result.episodeId});telemetryWrites.add(job);void job.then(()=>telemetryWrites.delete(job),()=>telemetryWrites.delete(job));};
        disposeExposure=installExposureObservationBridge({...bridgeOptions,ledger:exposureLedger,loadHistory:input=>operationsSupervisor?.readExposureHistory(input)??[],...(isolatedSession.now?{now:isolatedSession.now}:{})});
        disposeCampaignAdvertising=installCampaignAdvertisingBridge({...bridgeOptions,stopCampaign:input=>advertisingScheduleRuntime?.stopCampaign(input)??Promise.resolve({status:'unavailable'}),...(isolatedSession.now?{now:isolatedSession.now}:{})});
        disposeGroupAdvertising=installGroupAdvertisingBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{}),onApplied:value=>{if(advertisingScheduleRuntime){const job=advertisingScheduleRuntime.disarm({actorId:value.session.actorId,connectionId:value.input.connectionId,productId:value.input.productId});telemetryWrites.add(job);void job.then(()=>telemetryWrites.delete(job),()=>telemetryWrites.delete(job));}return exposureLedger.recordAdvertising({session:value.session,scope:Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,value.input[k]])),response:value.response});}});
        disposeProfileExecution=installProfileExecutionBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{}),onStarted:value=>persistTelemetry(value.input.connectionId,exposureLedger.start(value)),prepareAdvertisingForStart:value=>advertisingScheduleRuntime?.prepareStart(value)??Promise.resolve({ok:false,reason:'campaign_unavailable'}),armAdvertisingSchedule:value=>advertisingScheduleRuntime?.arm(value)??Promise.resolve({ok:false,reason:'schedule_not_ready'})});
        const exposureControlHandlers=new Map();disposeExposureControls=installExecutionControlBridge({...bridgeOptions,ipcMain:{handle:(name,fn)=>exposureControlHandlers.set(name,fn),removeHandler:name=>exposureControlHandlers.delete(name)},...(isolatedSession.now?{now:isolatedSession.now}:{})});
        let webMonitor;
        const ruiWebEvidence=createWebObservationStore({ownsSnapshot:snapshot=>rankCollector?.ownsSnapshot(snapshot)===true});
        const onRankObservation=value=>{if(quitting)return;const job=(async()=>{const event={sender:win.webContents,senderFrame:win.webContents.mainFrame},checked=await exposureControlHandlers.get('execution-control:status')(event,{connectionId:value.scope.connectionId,productId:value.scope.productId});if(checked?.status!=='ready'||checked.actorId!==value.session.actorId||checked.sessionId!==value.session.sessionId||checked.connectionId!==value.scope.connectionId||checked.productId!==value.scope.productId)return;const data={...value,execution:checked.state};ruiWebEvidence.record({...value,execution:checked.state,...(monitorRun(value.session,value.scope,value.profile,value.capture.observedAtMs)??{})});webMonitor?.acceptObservation(value);const result=checked.state.running?exposureLedger.observe(data):exposureLedger.stop(data);persistTelemetry(value.scope.connectionId,result);})();telemetryWrites.add(job);void job.then(()=>telemetryWrites.delete(job),()=>telemetryWrites.delete(job));return job;};disposeCrossExclusions=installCrossExclusionBridge(bridgeOptions);disposeCampaignBudget=installCampaignBudgetBridge(bridgeOptions);disposeProfiles=installAdvertisingProfilesBridge({...bridgeOptions,prepareDelete:input=>advertisingScheduleRuntime?.prepareDelete(input)??Promise.resolve({ok:false})});disposePortfolioProfiles=installAdvertisingProfilesBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}}});disposePortfolio=installPortfolioBridge({...bridgeOptions,readOperatingSchedules:async(event,input)=>{const profiles=await disposePortfolioProfiles.request(event,{action:'overview',connectionId:input.connectionId});return portfolioSchedules({profiles,snapshot:advertisingScheduleRuntime?.host.status(),session:input.session,connectionId:input.connectionId,items:input.items,now:isolatedSession.now?.()??Date.now()});}});disposeExportProfiles=installAdvertisingProfilesBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}}});disposeExportPortfolio=installPortfolioBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}},readOperatingSchedules:async(event,input)=>{const profiles=await disposeExportProfiles.request(event,{action:'overview',connectionId:input.connectionId});return portfolioSchedules({profiles,snapshot:advertisingScheduleRuntime?.host.status(),session:input.session,connectionId:input.connectionId,items:input.items,now:isolatedSession.now?.()??Date.now()});}});disposeConnections=installManagedConnectionBridge({...bridgeOptions,onConnected:()=>operationsSupervisor?.runNow(),...(isolatedSession.now?{now:isolatedSession.now}:{})});
        const reportRoot=typeof app.getPath==='function'&&isolatedSession.operationsSupervisionEnabled!==false?(isolatedSession.operationsReportRoot??path.join(app.getPath('documents'),'Kitsnode 광고 운영 자료')):null;
        if(reportRoot){supervisionCloud=createSupervisionCloud({...bridgeOptions,reportRoot,producerFilename:path.join(app.getPath('userData'),'supervision-producer-id'),...(isolatedSession.now?{now:isolatedSession.now}:{})});disposeSupervisorProfiles=installAdvertisingProfilesBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}}});disposeSupervisorPortfolio=installPortfolioBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}}});const mainEvent=()=>({sender:win.webContents,senderFrame:win.webContents.mainFrame});operationsSupervisor=createOperationsSupervisor({enabled:true,getSession:lifecycle.getSession,subscribeSession:lifecycle.subscribe,listAccounts:()=>disposeAccounts.read(mainEvent()),readProfiles:input=>disposeSupervisorProfiles.request(mainEvent(),{action:'overview',...input}),readPortfolio:input=>disposeSupervisorPortfolio.read(mainEvent(),input),readExposureRecords:input=>exposureLedger.snapshotForCompany(input),readWebChecks:input=>ruiWebEvidence.read(input),readWebMonitoring:input=>webMonitor?.status(input)??{enabled:false},restoreExposureRecords:input=>exposureLedger.restoreHistory(input),readRankCollectionStatus:()=>rankCollectionHost?.status(),readAdvertisingSchedules:()=>advertisingScheduleRuntime?.host.status().records??[],reportRoot,cloudStorage:supervisionCloud,...(isolatedSession.now?{now:isolatedSession.now}:{})});if(!operationsSupervisor.start())throw Error('operations_supervisor_unavailable');operationsHosts.add(operationsSupervisor);}
        if(reportRoot){advertisingScheduleRuntime=createAdvertisingScheduleRuntime({campaignOnly:true,bridgeOptions,reportRoot,...(isolatedSession.now?{now:isolatedSession.now}:{}),onStarted:value=>persistTelemetry(value.input.connectionId,exposureLedger.start(value)),onStopped:value=>{const records=exposureLedger.snapshotForCompany({actorId:value.session.actorId,connectionId:value.input.connectionId});for(const r of records.filter(r=>r.productId===value.input.productId&&r.ruleId===value.state.ruleId&&r.episodeState==='active'))persistTelemetry(r.connectionId,exposureLedger.stop({session:value.session,scope:Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,r[k]])),execution:value.state}));},onApplied:value=>exposureLedger.recordAdvertising({session:value.session,scope:Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,value.input[k]])),response:value.response})});}
        disposeProfileOperationStop=installProfileOperationStopRuntime({bridgeOptions,stopCampaign:input=>advertisingScheduleRuntime?.stopCampaign(input)??Promise.resolve({status:'unavailable'}),...(isolatedSession.now?{now:isolatedSession.now}:{}),disarm:input=>advertisingScheduleRuntime?.disarm(input)??Promise.resolve({ok:false}),onStopped:value=>{const records=exposureLedger.snapshotForCompany({actorId:value.session.actorId,connectionId:value.input.connectionId});for(const r of records.filter(r=>r.productId===value.input.productId&&r.ruleId===value.state.ruleId&&r.episodeState==='active'))persistTelemetry(r.connectionId,exposureLedger.stop({session:value.session,scope:Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,r[k]])),execution:value.state}));},onApplied:value=>exposureLedger.recordAdvertising({session:value.session,scope:Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,value.input[k]])),response:value.response})});
        disposeAdvertisingScheduleStatus=installAdvertisingScheduleStatusBridge({...bridgeOptions,cancelWaiting:input=>advertisingScheduleRuntime?.cancelWaiting(input),readStatus:()=>advertisingScheduleRuntime?.host.status()??{records:[]},...(isolatedSession.now?{now:isolatedSession.now}:{})});
        if(advertisingScheduleRuntime)advertisingScheduleRuntimes.add(advertisingScheduleRuntime);
        const ruiControlConfig=isolatedSession.backgroundControlEnabled===true&&typeof app.getPath==='function'?path.join(app.getPath('userData'),'rui-control-bridge.json'):null;
        if(ruiControlConfig&&require('node:fs').existsSync(ruiControlConfig)){
          const call=(channel,input)=>controlHandlers.get(channel)({sender:win.webContents,senderFrame:win.webContents.mainFrame},input);
          const bound=async(result,target)=>{const owner=await lifecycle.getSession();if(result?.status!=='ready'||result.actorId!==owner?.actorId||result.sessionId!==owner?.sessionId||result.connectionId!==target.connectionId)throw Error('control_unavailable');return result;};
          const host=createRuiControlHost({configPath:ruiControlConfig,getSession:lifecycle.getSession,
            readTarget:async target=>{const {expectedProfileRevision,...scope}=target;const result=await bound(await disposeProfiles.request({sender:win.webContents,senderFrame:win.webContents.mainFrame},{action:'read',...scope}),target);const catalog=await bound(await call('admin-catalog:read',{action:'products',connectionId:target.connectionId,campaignId:target.campaignId,groupId:target.groupId}),target);const product=catalog.items?.find(item=>item.id===target.productId);if(!product)throw Error('target_unavailable');return {...result.item,productName:product.name??target.productId,...Object.fromEntries(['campaignId','groupId','productId'].map(k=>{if(result[k]!==target[k])throw Error('target_changed');return [k,result[k]];}))};},
            readState:async target=>{const scope=Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,target[k]]));const control=await bound(await call('execution-control:status',{connectionId:target.connectionId,productId:target.productId}),target);const group=await bound(await call('group-advertising:request',{action:'read',...scope}),target);return {automationRunning:control.state.running,inFlight:control.state.inFlight,groupEnabled:group.groupEnabled,observedAtMs:group.fetchedAtMs};},
            execute:async({action,target,operationId})=>call('profile-execution:'+action,{...target,operationId,...(action==='start'?{manageAdvertising:true}:{})}),
            confirm:async({action,target,profile})=>{if(typeof dialog?.showMessageBox!=='function')return false;backgroundController?.show();win.show();const value=await dialog.showMessageBox(win,{type:'warning',title:'루이 광고 제어 요청',message:(action==='start'?'저장된 일정으로 광고 운영을 시작할까요?':'광고와 후속 예약을 중지할까요?'),detail:describeControlRequest({action,target,profile}),buttons:['취소','확인 후 실행'],defaultId:0,cancelId:0,noLink:true});return value.response===1;}
          });ruiControlHosts.add(host);host.start();win.once('closed',()=>{host.stop();ruiControlHosts.delete(host);});
        }

        const rankCollectorId=isolatedSession.rankCollectorSource??'desktop-isolated-pc-v1';
        if(!['desktop-isolated-pc-v1','chrome-existing-pc-v1'].includes(rankCollectorId))throw Error('invalid_configuration');
        rankCollector=rankCollectorId==='chrome-existing-pc-v1'?createChromeRankCollector({enabled:isolatedSession.shoppingRankCollectorEnabled===true,endpointFile:isolatedSession.chromeRankEndpointFile,...(isolatedSession.now?{now:isolatedSession.now}:{})}):createShoppingRankCollector({enabled:isolatedSession.shoppingRankCollectorEnabled===true,BrowserWindow,session,...(isolatedSession.now?{now:isolatedSession.now}:{})});rankCollectors.add(rankCollector);
        rankPublisher=createRankObservationClient({enabled:isolatedSession.rankObservationPublishingEnabled===true,getSession:lifecycle.getSession,transport:isolatedSession.transport,serverOrigin:isolatedSession.serverOrigin,requestOrigin:isolatedSession.requestOrigin,getSecret:isolatedSession.getRankCollectorSecret,collector:rankCollector,collectorId:rankCollectorId,...(isolatedSession.now?{now:isolatedSession.now}:{})});rankPublishers.add(rankPublisher);
        if(isolatedSession.rankObservationPublishingEnabled===true){disposeSourceProfiles=installAdvertisingProfilesBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}}});const mainEvent=()=>({sender:win.webContents,senderFrame:win.webContents.mainFrame});rankCollectionHost=createForegroundRankCollectionHost({enabled:true,getSession:lifecycle.getSession,subscribeSession:lifecycle.subscribe,listAccounts:()=>disposeAccounts.read(mainEvent()),readProfiles:input=>disposeSourceProfiles.request(mainEvent(),{action:'overview',...input}),publisher:rankPublisher,collector:rankCollector,onObservation:onRankObservation,maxTargets:7,intervalMs:600000,samplesPerTarget:2,beforeBoundaryMs:90000,...(isolatedSession.now?{now:isolatedSession.now}:{})});if(!rankCollectionHost.start())throw Error('rank_collection_unavailable');rankCollectionHosts.add(rankCollectionHost);}
        webMonitor=createWebExposureMonitor({enabled:isolatedSession.shoppingRankCollectorEnabled===true,getSession:lifecycle.getSession,subscribeSession:lifecycle.subscribe,
          listAccounts:()=>disposeAccounts.read({sender:win.webContents,senderFrame:win.webContents.mainFrame}),
          readProfiles:input=>(disposeSourceProfiles??disposeProfiles).request({sender:win.webContents,senderFrame:win.webContents.mainFrame},{action:'overview',...input}),
          readExecution:scope=>exposureControlHandlers.get('execution-control:status')({sender:win.webContents,senderFrame:win.webContents.mainFrame},{connectionId:scope.connectionId,productId:scope.productId}),collector:rankCollector,
          onObservation:async value=>{if(quitting)return;ruiWebEvidence.record(value);const rows=ruiWebEvidence.read({actorId:value.session.actorId,sessionId:value.session.sessionId,connectionId:value.scope.connectionId});const evidence=rows.find(r=>r.runId===value.runId&&r.productId===value.scope.productId);if(evidence?.firstWebObservedAtMs===value.capture.observedAtMs)await operationsSupervisor?.persistWebObservation(evidence);void operationsSupervisor?.runNow();}});
        if(webMonitor.start())webMonitorHosts.add(webMonitor);
        disposeRank=installShoppingRankBridge({...bridgeOptions,publisher:rankPublisher,profiles:(e,input)=>disposeProfiles.request(e,input),collector:rankCollector,collectorId:rankCollectorId,onObservation:onRankObservation,...(isolatedSession.now?{now:isolatedSession.now}:{})});
        disposeSupervision=installOperationsSupervisorBridge({...bridgeOptions,supervisor:operationsSupervisor,cloudStorage:supervisionCloud,listAccounts:()=>disposeAccounts.read({sender:win.webContents,senderFrame:win.webContents.mainFrame}),rankCollectionStatus:()=>rankCollectionHost?.status(),reportRoot,openFolder:async root=>{const {mkdir}=require('node:fs/promises');await mkdir(root,{recursive:true});if(typeof shell?.openPath!=='function'||await shell.openPath(root))throw Error('open_folder_unavailable');}});if(isolatedSession.performanceCollectionEnabled===true){collectionHost=createPerformanceCollectionHost({...bridgeOptions,refreshSession:()=>net?.isOnline?.() === false ? Promise.resolve({status:"unavailable"}) : lifecycle.refresh(),...(isolatedSession.now?{now:isolatedSession.now}:{}),...(isolatedSession.collectionTimers??{})});if(!collectionHost.start())throw Error('collection_host_unavailable');collectionHosts.add(collectionHost);}
      }catch(error){disposeProfileOperationStop?.();disposeExportPortfolio?.();disposeExportProfiles?.();disposePortfolioProfiles?.();disposeAdvertisingScheduleStatus?.();advertisingScheduleRuntime?.dispose();advertisingScheduleRuntimes.delete(advertisingScheduleRuntime);disposeExposureControls?.();disposeExposure?.();exposureLedger?.dispose();exposureLedgers.delete(exposureLedger);rankCollectionHost?.stop();rankCollectionHosts.delete(rankCollectionHost);disposeSourceProfiles?.();disposeProfileExecution?.();disposeGroupAdvertising?.();disposeCampaignAdvertising?.();operationsSupervisor?.stop();operationsHosts.delete(operationsSupervisor);disposeSupervision?.();disposeSupervisorPortfolio?.();disposeSupervisorProfiles?.();disposeRank?.();rankCollector?.dispose();rankCollectors.delete(rankCollector);rankPublisher?.dispose();rankPublishers.delete(rankPublisher);collectionHost?.stop();disposeSession();disposeBridge?.();disposeAccounts?.();disposeProducts?.();disposeReports?.();disposeBudgets?.();disposeControls?.();disposePreparation?.();disposeExecutionHost?.();disposePortfolio?.();disposeProfiles?.();disposeCampaignBudget?.();disposeCrossExclusions?.();disposeConnections?.();throw error}
      win.once('closed',()=>{disposeKeywordPerformance();disposeProfileOperationStop?.();disposeExportPortfolio?.();disposeExportProfiles?.();disposePortfolioProfiles?.();disposeAdvertisingScheduleStatus?.();advertisingScheduleRuntime?.dispose();advertisingScheduleRuntimes.delete(advertisingScheduleRuntime);disposeExposureControls?.();disposeExposure?.();exposureLedger?.dispose();exposureLedgers.delete(exposureLedger);rankCollectionHost?.stop();rankCollectionHosts.delete(rankCollectionHost);disposeSourceProfiles?.();disposeProfileExecution();disposeGroupAdvertising();disposeCampaignAdvertising();operationsSupervisor?.stop();operationsHosts.delete(operationsSupervisor);disposeSupervision();disposeSupervisorPortfolio?.();disposeSupervisorProfiles?.();disposeRank();rankCollector?.dispose();rankCollectors.delete(rankCollector);rankPublisher?.dispose();rankPublishers.delete(rankPublisher);collectionHost?.stop();collectionHosts.delete(collectionHost);disposeSession();disposeBridge();disposeAccounts();disposeProducts();disposeReports();disposeBudgets();disposeControls();disposePreparation();disposeExecutionHost();disposePortfolio();disposeProfiles();disposeCampaignBudget();disposeCrossExclusions();disposeConnections();});
    }
    if (isolatedBridge) {
      const dispose=installAdvertiserBridge({enabled:true,ipcMain,webContents:win.webContents,getSession:isolatedBridge.getSession,subscribeSession:isolatedBridge.subscribeSession,transport:isolatedBridge.transport});
      win.once('closed',dispose);
    }
    if(isolatedSession?.backgroundControlEnabled===true){
      backgroundController=installBackgroundLifecycle({app,win,Tray,Menu,nativeImage,dialog});
      win.once('closed',()=>{backgroundController?.dispose();backgroundController=null;});
    }
    win.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.on('will-attach-webview', event => event.preventDefault());
    win.once('ready-to-show', () => win.show());
    void win.loadURL(indexUrl).catch(() => win.destroy());
    return win;
  }
  app.whenReady().then(() => {
    protocol.handle('kitsadmin', createHandler());
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, done) => done(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    session.defaultSession.webRequest.onBeforeRequest((details, done) => {
      let parsed; try { parsed = new URL(details.url); } catch { return done({cancel:true}); }
      const allowed = parsed.protocol === 'kitsadmin:' && parsed.host === 'ui' && !parsed.username && !parsed.password && !parsed.search && !parsed.hash && Object.hasOwn(assets, parsed.pathname);
      done({cancel: !allowed});
    });
    renewalHost?.start();
    makeWindow();
    app.on('activate', () => { if (backgroundController)backgroundController.show();else if (BrowserWindow.getAllWindows().length === 0) makeWindow(); });
  }).catch(() => app.quit());
  // A normal quit must wait for pending auth/remote revoke. Forced process
  // termination or Windows shutdown may still bypass this handler entirely.
  let quitting=false,quitAllowed=false;
  // Two bounded logout requests (8.25s) can be followed by a 20s absence check.
  const timeoutMs=isolatedSession?.shutdownTimeoutMs??30000;
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<10||timeoutMs>30000)throw Error('invalid_configuration');
  const deadline=async(promise)=>new Promise(resolve=>{const timer=setTimeout(()=>resolve(null),timeoutMs);Promise.resolve(promise).then(value=>{clearTimeout(timer);resolve(value)},()=>{clearTimeout(timer);resolve(null)})});
  app.on('before-quit',event=>{
    if(backgroundController?.interceptQuit(event))return;
    for(const host of ruiControlHosts)host.stop();ruiControlHosts.clear();
    for(const host of ruiReportHosts)host.stop();ruiReportHosts.clear();
    for(const runtime of advertisingScheduleRuntimes)runtime.dispose();advertisingScheduleRuntimes.clear();
    forgetLogin();renewalHost?.stop();
    for(const host of webMonitorHosts)host.stop();webMonitorHosts.clear();
    for(const host of rankCollectionHosts)host.stop();rankCollectionHosts.clear();
    for(const collector of rankCollectors)collector.dispose();rankCollectors.clear();for(const publisher of rankPublishers)publisher.dispose();rankPublishers.clear();
    for(const host of collectionHosts)host.stop();collectionHosts.clear();for(const host of operationsHosts)host.stop();operationsHosts.clear();
    if(!lifecycle||quitAllowed)return;
    event.preventDefault();if(quitting)return;quitting=true;
    void (async()=>{
      if(telemetryWrites.size)await deadline((async()=>{while(telemetryWrites.size)await Promise.allSettled([...telemetryWrites]);})());
      for(const ledger of exposureLedgers)ledger.dispose();exposureLedgers.clear();
      const result=await deadline(lifecycle.shutdown());
      const revocation=result?.status==='signed_out'&&['confirmed','not_requested'].includes(result.revocation)?result.revocation:'unconfirmed';
      const record=typeof isolatedSession.recordShutdown==='function'?await deadline(isolatedSession.recordShutdown({event:'session_shutdown',revocation,...(result===null?{reason:'deadline'}:{})})):null;
      if(revocation==='unconfirmed'||(isolatedSession.recordShutdown&&record!==true))console.warn('관리자 세션 종료 또는 기록을 확인하지 못했습니다.');
    })().catch(()=>console.warn('관리자 세션 종료 또는 기록을 확인하지 못했습니다.')).finally(()=>{try{isolatedSession?.journal?.close?.()}catch{}quitAllowed=true;app.quit()});
  });
  app.on('window-all-closed', () => app.quit());
}
module.exports = {install, createHandler, indexUrl};
