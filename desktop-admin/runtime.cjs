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
function install({app, BrowserWindow, protocol, session, ipcMain, dialog, shell}, {isolatedBridge, isolatedSession} = {}) {
  const advertisingScheduleRuntimes=new Set();
  const collectionHosts=new Set(),operationsHosts=new Set(),rankCollectors=new Set(),rankPublishers=new Set(),rankCollectionHosts=new Set(),exposureLedgers=new Set(),telemetryWrites=new Set();
  if(isolatedBridge && isolatedSession) throw Error('invalid_configuration');
  // The session preload always sends credential input on login. Never enable
  // it with a provider-only mode that cannot consume that input.
  if(isolatedSession&&typeof isolatedSession.providerFactory!=='function')throw Error('invalid_configuration');
  const broker=isolatedSession?createCredentialBroker({loginIdentity:isolatedSession.loginIdentity}):null;
  const provider=broker?isolatedSession.providerFactory({getCredentials:broker.consume}):null;
  const lifecycle=isolatedSession ? createSessionLifecycle({enabled:true,provider,now:isolatedSession.now,journal:isolatedSession.journal,confirmJournalRevoked:isolatedSession.confirmJournalRevoked}) : null;
  const renewalHost=lifecycle?createSessionRenewalHost({getSession:lifecycle.getSession,refreshSession:lifecycle.refresh,...(isolatedSession.now?{now:isolatedSession.now}:{}),...(isolatedSession.renewalTimers??{})}):null;
  protocol.registerSchemesAsPrivileged([{scheme:'kitsadmin', privileges:{standard:true, secure:true, supportFetchAPI:true}}]);
  app.enableSandbox();
  function makeWindow() {
    const win = new BrowserWindow({width:1180, height:800, minWidth:800, minHeight:600, show:false,
      webPreferences:{nodeIntegration:false, contextIsolation:true, sandbox:true, webSecurity:true, webviewTag:false, ...(isolatedSession ? {preload:path.join(__dirname,'session-preload.cjs')} : isolatedBridge ? {preload:path.join(__dirname,'advertiser-preload.cjs')} : {})}});
    if (isolatedSession) {
      const disposeSession=installSessionIpc({enabled:true,ipcMain,webContents:win.webContents,lifecycle,...(broker?{loginWithCredentials:input=>broker.run(input,lifecycle.login)}:{})});
      const bridgeOptions={enabled:true,ipcMain,webContents:win.webContents,getSession:lifecycle.getSession,subscribeSession:lifecycle.subscribe,transport:isolatedSession.transport,serverOrigin:isolatedSession.serverOrigin,requestOrigin:isolatedSession.requestOrigin};
      bridgeOptions.ensureTargetFresh=createExactTargetFreshener({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});
      const disposeKeywordPerformance=installKeywordPerformanceBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});

      let advertisingScheduleRuntime,disposeAdvertisingScheduleStatus;
      const exportReport=isolatedSession.exportReport??createNativePerformanceReportExport({enabled:typeof dialog?.showSaveDialog==='function',dialog,ownerWindow:win});
      let supervisionCloud;let disposeBridge,disposeAccounts,disposeProducts,disposeReports,disposeBudgets,disposeControls,disposePreparation,disposeExecutionHost,disposeConnections,disposePortfolio,disposeExportPortfolio,disposeExportProfiles,disposeProfiles,disposePortfolioProfiles,disposeProfileOperationStop,disposeCampaignBudget,disposeProfileExecution,disposeGroupAdvertising,disposeCampaignAdvertising,disposeCrossExclusions,disposeSupervision,operationsSupervisor,disposeSupervisorPortfolio,disposeSupervisorProfiles,rankCollector,rankPublisher,rankCollectionHost,disposeSourceProfiles,disposeRank,collectionHost,exposureLedger,disposeExposure,disposeExposureControls;try{disposeBridge=installAdvertiserBridge(bridgeOptions);disposeAccounts=installAdminDataBridge(bridgeOptions);disposeProducts=installProductDataBridge(bridgeOptions);disposeReports=installPerformanceReportBridge({...bridgeOptions,exportReport,readPortfolio:(event,input)=>disposeExportPortfolio?.read(event,input),...(isolatedSession.now?{now:isolatedSession.now}:{})});disposeBudgets=installDailyBudgetBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});disposeControls=installExecutionControlBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{}),onState:value=>{if(value.action==='stop'&&advertisingScheduleRuntime){const job=advertisingScheduleRuntime.disarm({actorId:value.session.actorId,connectionId:value.input.connectionId,productId:value.input.productId});telemetryWrites.add(job);void job.then(()=>telemetryWrites.delete(job),()=>telemetryWrites.delete(job));}if(value.state.running||!exposureLedger)return;const records=exposureLedger.snapshotForCompany({actorId:value.session.actorId,connectionId:value.input.connectionId});for(const r of records.filter(r=>r.productId===value.input.productId&&r.ruleId===value.state.ruleId&&r.episodeState==='active')){const scope=Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,r[k]]));const result=exposureLedger.stop({session:value.session,scope,execution:value.state});if(result.ok&&operationsSupervisor?.persistExposure){const job=operationsSupervisor.persistExposure({connectionId:scope.connectionId,episodeId:result.episodeId});telemetryWrites.add(job);void job.then(()=>telemetryWrites.delete(job),()=>telemetryWrites.delete(job));}}}});disposePreparation=installRulePreparationBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});disposeExecutionHost=installExecutionHostBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});
        exposureLedger=createExposureObservationLedger({enabled:true,ownsSnapshot:capture=>rankCollector?.ownsSnapshot(capture)===true,getSession:lifecycle.getSession,subscribeSession:lifecycle.subscribe,...(isolatedSession.now?{now:isolatedSession.now}:{})});exposureLedgers.add(exposureLedger);
        const persistTelemetry=(connectionId,result)=>{if(!result?.ok||!result.episodeId||typeof operationsSupervisor?.persistExposure!=='function')return;const job=operationsSupervisor.persistExposure({connectionId,episodeId:result.episodeId});telemetryWrites.add(job);void job.then(()=>telemetryWrites.delete(job),()=>telemetryWrites.delete(job));};
        disposeExposure=installExposureObservationBridge({...bridgeOptions,ledger:exposureLedger,loadHistory:input=>operationsSupervisor?.readExposureHistory(input)??[],...(isolatedSession.now?{now:isolatedSession.now}:{})});
        disposeCampaignAdvertising=installCampaignAdvertisingBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});
        disposeGroupAdvertising=installGroupAdvertisingBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{}),onApplied:value=>{if(advertisingScheduleRuntime){const job=advertisingScheduleRuntime.disarm({actorId:value.session.actorId,connectionId:value.input.connectionId,productId:value.input.productId});telemetryWrites.add(job);void job.then(()=>telemetryWrites.delete(job),()=>telemetryWrites.delete(job));}return exposureLedger.recordAdvertising({session:value.session,scope:Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,value.input[k]])),response:value.response});}});
        disposeProfileExecution=installProfileExecutionBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{}),onStarted:value=>persistTelemetry(value.input.connectionId,exposureLedger.start(value)),prepareAdvertisingForStart:value=>advertisingScheduleRuntime?.prepareStart(value)??Promise.resolve({ok:false,reason:'campaign_unavailable'}),armAdvertisingSchedule:value=>advertisingScheduleRuntime?.arm(value)??Promise.resolve({ok:false,reason:'schedule_not_ready'})});
        const exposureControlHandlers=new Map();disposeExposureControls=installExecutionControlBridge({...bridgeOptions,ipcMain:{handle:(name,fn)=>exposureControlHandlers.set(name,fn),removeHandler:name=>exposureControlHandlers.delete(name)},...(isolatedSession.now?{now:isolatedSession.now}:{})});
        const onRankObservation=value=>{if(quitting)return;const job=(async()=>{const event={sender:win.webContents,senderFrame:win.webContents.mainFrame},checked=await exposureControlHandlers.get('execution-control:status')(event,{connectionId:value.scope.connectionId,productId:value.scope.productId});if(checked?.status!=='ready'||checked.actorId!==value.session.actorId||checked.sessionId!==value.session.sessionId||checked.connectionId!==value.scope.connectionId||checked.productId!==value.scope.productId)return;const data={...value,execution:checked.state};const result=checked.state.running?exposureLedger.observe(data):exposureLedger.stop(data);persistTelemetry(value.scope.connectionId,result);})();telemetryWrites.add(job);void job.then(()=>telemetryWrites.delete(job),()=>telemetryWrites.delete(job));return job;};disposeCrossExclusions=installCrossExclusionBridge(bridgeOptions);disposeCampaignBudget=installCampaignBudgetBridge(bridgeOptions);disposeProfiles=installAdvertisingProfilesBridge(bridgeOptions);disposePortfolioProfiles=installAdvertisingProfilesBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}}});disposePortfolio=installPortfolioBridge({...bridgeOptions,readOperatingSchedules:async(event,input)=>{const profiles=await disposePortfolioProfiles.request(event,{action:'overview',connectionId:input.connectionId});return portfolioSchedules({profiles,snapshot:advertisingScheduleRuntime?.host.status(),session:input.session,connectionId:input.connectionId,items:input.items,now:isolatedSession.now?.()??Date.now()});}});disposeExportProfiles=installAdvertisingProfilesBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}}});disposeExportPortfolio=installPortfolioBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}},readOperatingSchedules:async(event,input)=>{const profiles=await disposeExportProfiles.request(event,{action:'overview',connectionId:input.connectionId});return portfolioSchedules({profiles,snapshot:advertisingScheduleRuntime?.host.status(),session:input.session,connectionId:input.connectionId,items:input.items,now:isolatedSession.now?.()??Date.now()});}});disposeConnections=installManagedConnectionBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});
        const reportRoot=typeof app.getPath==='function'&&isolatedSession.operationsSupervisionEnabled!==false?(isolatedSession.operationsReportRoot??path.join(app.getPath('documents'),'Kitsnode 광고 운영 자료')):null;
        if(reportRoot){supervisionCloud=createSupervisionCloud({...bridgeOptions,reportRoot,producerFilename:path.join(app.getPath('userData'),'supervision-producer-id'),...(isolatedSession.now?{now:isolatedSession.now}:{})});disposeSupervisorProfiles=installAdvertisingProfilesBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}}});disposeSupervisorPortfolio=installPortfolioBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}}});const mainEvent=()=>({sender:win.webContents,senderFrame:win.webContents.mainFrame});operationsSupervisor=createOperationsSupervisor({enabled:true,getSession:lifecycle.getSession,subscribeSession:lifecycle.subscribe,listAccounts:()=>disposeAccounts.read(mainEvent()),readProfiles:input=>disposeSupervisorProfiles.request(mainEvent(),{action:'overview',...input}),readPortfolio:input=>disposeSupervisorPortfolio.read(mainEvent(),input),readExposureRecords:input=>exposureLedger.snapshotForCompany(input),restoreExposureRecords:input=>exposureLedger.restoreHistory(input),readRankCollectionStatus:()=>rankCollectionHost?.status(),readAdvertisingSchedules:()=>advertisingScheduleRuntime?.host.status().records??[],reportRoot,cloudStorage:supervisionCloud,...(isolatedSession.now?{now:isolatedSession.now}:{})});if(!operationsSupervisor.start())throw Error('operations_supervisor_unavailable');operationsHosts.add(operationsSupervisor);}
        if(reportRoot){advertisingScheduleRuntime=createAdvertisingScheduleRuntime({bridgeOptions,reportRoot,...(isolatedSession.now?{now:isolatedSession.now}:{}),onStarted:value=>persistTelemetry(value.input.connectionId,exposureLedger.start(value)),onStopped:value=>{const records=exposureLedger.snapshotForCompany({actorId:value.session.actorId,connectionId:value.input.connectionId});for(const r of records.filter(r=>r.productId===value.input.productId&&r.ruleId===value.state.ruleId&&r.episodeState==='active'))persistTelemetry(r.connectionId,exposureLedger.stop({session:value.session,scope:Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,r[k]])),execution:value.state}));},onApplied:value=>exposureLedger.recordAdvertising({session:value.session,scope:Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,value.input[k]])),response:value.response})});}
        disposeProfileOperationStop=installProfileOperationStopRuntime({bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{}),disarm:input=>advertisingScheduleRuntime?.disarm(input)??Promise.resolve({ok:false}),onStopped:value=>{const records=exposureLedger.snapshotForCompany({actorId:value.session.actorId,connectionId:value.input.connectionId});for(const r of records.filter(r=>r.productId===value.input.productId&&r.ruleId===value.state.ruleId&&r.episodeState==='active'))persistTelemetry(r.connectionId,exposureLedger.stop({session:value.session,scope:Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,r[k]])),execution:value.state}));},onApplied:value=>exposureLedger.recordAdvertising({session:value.session,scope:Object.fromEntries(['connectionId','campaignId','groupId','productId'].map(k=>[k,value.input[k]])),response:value.response})});
        disposeAdvertisingScheduleStatus=installAdvertisingScheduleStatusBridge({...bridgeOptions,readStatus:()=>advertisingScheduleRuntime?.host.status()??{records:[]},...(isolatedSession.now?{now:isolatedSession.now}:{})});
        if(advertisingScheduleRuntime)advertisingScheduleRuntimes.add(advertisingScheduleRuntime);
        const rankCollectorId=isolatedSession.rankCollectorSource??'desktop-isolated-pc-v1';
        if(!['desktop-isolated-pc-v1','chrome-existing-pc-v1'].includes(rankCollectorId))throw Error('invalid_configuration');
        rankCollector=rankCollectorId==='chrome-existing-pc-v1'?createChromeRankCollector({enabled:isolatedSession.shoppingRankCollectorEnabled===true,endpointFile:isolatedSession.chromeRankEndpointFile,...(isolatedSession.now?{now:isolatedSession.now}:{})}):createShoppingRankCollector({enabled:isolatedSession.shoppingRankCollectorEnabled===true,BrowserWindow,session,...(isolatedSession.now?{now:isolatedSession.now}:{})});rankCollectors.add(rankCollector);
        rankPublisher=createRankObservationClient({enabled:isolatedSession.rankObservationPublishingEnabled===true,getSession:lifecycle.getSession,transport:isolatedSession.transport,serverOrigin:isolatedSession.serverOrigin,requestOrigin:isolatedSession.requestOrigin,getSecret:isolatedSession.getRankCollectorSecret,collector:rankCollector,collectorId:rankCollectorId,...(isolatedSession.now?{now:isolatedSession.now}:{})});rankPublishers.add(rankPublisher);
        if(isolatedSession.rankObservationPublishingEnabled===true){disposeSourceProfiles=installAdvertisingProfilesBridge({...bridgeOptions,ipcMain:{handle(){},removeHandler(){}}});const mainEvent=()=>({sender:win.webContents,senderFrame:win.webContents.mainFrame});rankCollectionHost=createForegroundRankCollectionHost({enabled:true,getSession:lifecycle.getSession,subscribeSession:lifecycle.subscribe,listAccounts:()=>disposeAccounts.read(mainEvent()),readProfiles:input=>disposeSourceProfiles.request(mainEvent(),{action:'overview',...input}),publisher:rankPublisher,collector:rankCollector,onObservation:onRankObservation,maxTargets:7,intervalMs:30000,...(isolatedSession.now?{now:isolatedSession.now}:{})});if(!rankCollectionHost.start())throw Error('rank_collection_unavailable');rankCollectionHosts.add(rankCollectionHost);}
        disposeRank=installShoppingRankBridge({...bridgeOptions,publisher:rankPublisher,profiles:(e,input)=>disposeProfiles.request(e,input),collector:rankCollector,collectorId:rankCollectorId,onObservation:onRankObservation,...(isolatedSession.now?{now:isolatedSession.now}:{})});
        disposeSupervision=installOperationsSupervisorBridge({...bridgeOptions,supervisor:operationsSupervisor,cloudStorage:supervisionCloud,listAccounts:()=>disposeAccounts.read({sender:win.webContents,senderFrame:win.webContents.mainFrame}),rankCollectionStatus:()=>rankCollectionHost?.status(),reportRoot,openFolder:async root=>{const {mkdir}=require('node:fs/promises');await mkdir(root,{recursive:true});if(typeof shell?.openPath!=='function'||await shell.openPath(root))throw Error('open_folder_unavailable');}});if(isolatedSession.performanceCollectionEnabled===true){collectionHost=createPerformanceCollectionHost({...bridgeOptions,refreshSession:lifecycle.refresh,...(isolatedSession.now?{now:isolatedSession.now}:{}),...(isolatedSession.collectionTimers??{})});if(!collectionHost.start())throw Error('collection_host_unavailable');collectionHosts.add(collectionHost);}
      }catch(error){disposeProfileOperationStop?.();disposeExportPortfolio?.();disposeExportProfiles?.();disposePortfolioProfiles?.();disposeAdvertisingScheduleStatus?.();advertisingScheduleRuntime?.dispose();advertisingScheduleRuntimes.delete(advertisingScheduleRuntime);disposeExposureControls?.();disposeExposure?.();exposureLedger?.dispose();exposureLedgers.delete(exposureLedger);rankCollectionHost?.stop();rankCollectionHosts.delete(rankCollectionHost);disposeSourceProfiles?.();disposeProfileExecution?.();disposeGroupAdvertising?.();disposeCampaignAdvertising?.();operationsSupervisor?.stop();operationsHosts.delete(operationsSupervisor);disposeSupervision?.();disposeSupervisorPortfolio?.();disposeSupervisorProfiles?.();disposeRank?.();rankCollector?.dispose();rankCollectors.delete(rankCollector);rankPublisher?.dispose();rankPublishers.delete(rankPublisher);collectionHost?.stop();disposeSession();disposeBridge?.();disposeAccounts?.();disposeProducts?.();disposeReports?.();disposeBudgets?.();disposeControls?.();disposePreparation?.();disposeExecutionHost?.();disposePortfolio?.();disposeProfiles?.();disposeCampaignBudget?.();disposeCrossExclusions?.();disposeConnections?.();throw error}
      win.once('closed',()=>{disposeKeywordPerformance();disposeProfileOperationStop?.();disposeExportPortfolio?.();disposeExportProfiles?.();disposePortfolioProfiles?.();disposeAdvertisingScheduleStatus?.();advertisingScheduleRuntime?.dispose();advertisingScheduleRuntimes.delete(advertisingScheduleRuntime);disposeExposureControls?.();disposeExposure?.();exposureLedger?.dispose();exposureLedgers.delete(exposureLedger);rankCollectionHost?.stop();rankCollectionHosts.delete(rankCollectionHost);disposeSourceProfiles?.();disposeProfileExecution();disposeGroupAdvertising();disposeCampaignAdvertising();operationsSupervisor?.stop();operationsHosts.delete(operationsSupervisor);disposeSupervision();disposeSupervisorPortfolio?.();disposeSupervisorProfiles?.();disposeRank();rankCollector?.dispose();rankCollectors.delete(rankCollector);rankPublisher?.dispose();rankPublishers.delete(rankPublisher);collectionHost?.stop();collectionHosts.delete(collectionHost);disposeSession();disposeBridge();disposeAccounts();disposeProducts();disposeReports();disposeBudgets();disposeControls();disposePreparation();disposeExecutionHost();disposePortfolio();disposeProfiles();disposeCampaignBudget();disposeCrossExclusions();disposeConnections();});
    }
    if (isolatedBridge) {
      const dispose=installAdvertiserBridge({enabled:true,ipcMain,webContents:win.webContents,getSession:isolatedBridge.getSession,subscribeSession:isolatedBridge.subscribeSession,transport:isolatedBridge.transport});
      win.once('closed',dispose);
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
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) makeWindow(); });
  }).catch(() => app.quit());
  // A normal quit must wait for pending auth/remote revoke. Forced process
  // termination or Windows shutdown may still bypass this handler entirely.
  let quitting=false,quitAllowed=false;
  const timeoutMs=isolatedSession?.shutdownTimeoutMs??10000;
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<10||timeoutMs>30000)throw Error('invalid_configuration');
  const deadline=async(promise)=>new Promise(resolve=>{const timer=setTimeout(()=>resolve(null),timeoutMs);Promise.resolve(promise).then(value=>{clearTimeout(timer);resolve(value)},()=>{clearTimeout(timer);resolve(null)})});
  app.on('before-quit',event=>{
    for(const runtime of advertisingScheduleRuntimes)runtime.dispose();advertisingScheduleRuntimes.clear();
    renewalHost?.stop();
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
      const record=typeof isolatedSession.recordShutdown==='function'?await deadline(isolatedSession.recordShutdown({event:'session_shutdown',revocation})):null;
      if(revocation==='unconfirmed'||(isolatedSession.recordShutdown&&record!==true))console.warn('관리자 세션 종료 또는 기록을 확인하지 못했습니다.');
    })().catch(()=>console.warn('관리자 세션 종료 또는 기록을 확인하지 못했습니다.')).finally(()=>{try{isolatedSession?.journal?.close?.()}catch{}quitAllowed=true;app.quit()});
  });
  app.on('window-all-closed', () => app.quit());
}
module.exports = {install, createHandler, indexUrl};
