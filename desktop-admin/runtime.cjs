'use strict';
// Desktop review shell only. Main never enables the isolated IPC candidate.
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const {installAdvertiserBridge}=require('./advertiser-bridge.cjs');
const {installAdminDataBridge}=require('./admin-data-bridge.cjs');
const {installProductDataBridge}=require('./product-data-bridge.cjs');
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
const {installSessionIpc}=require('./session-ipc.cjs');
const {createCredentialBroker}=require('./credential-broker.cjs');
const assets = Object.freeze({
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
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
function install({app, BrowserWindow, protocol, session, ipcMain, dialog}, {isolatedBridge, isolatedSession} = {}) {
  const collectionHosts=new Set();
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
      const exportReport=isolatedSession.exportReport??createNativePerformanceReportExport({enabled:typeof dialog?.showSaveDialog==='function',dialog,ownerWindow:win});
      let disposeBridge,disposeAccounts,disposeProducts,disposeReports,disposeBudgets,disposeControls,disposePreparation,disposeExecutionHost,disposeConnections,collectionHost;try{disposeBridge=installAdvertiserBridge(bridgeOptions);disposeAccounts=installAdminDataBridge(bridgeOptions);disposeProducts=installProductDataBridge(bridgeOptions);disposeReports=installPerformanceReportBridge({...bridgeOptions,exportReport,...(isolatedSession.now?{now:isolatedSession.now}:{})});disposeBudgets=installDailyBudgetBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});disposeControls=installExecutionControlBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});disposePreparation=installRulePreparationBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});disposeExecutionHost=installExecutionHostBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});
        disposeConnections=installManagedConnectionBridge({...bridgeOptions,...(isolatedSession.now?{now:isolatedSession.now}:{})});if(isolatedSession.performanceCollectionEnabled===true){collectionHost=createPerformanceCollectionHost({...bridgeOptions,refreshSession:lifecycle.refresh,...(isolatedSession.now?{now:isolatedSession.now}:{}),...(isolatedSession.collectionTimers??{})});if(!collectionHost.start())throw Error('collection_host_unavailable');collectionHosts.add(collectionHost);}
      }catch(error){collectionHost?.stop();disposeSession();disposeBridge?.();disposeAccounts?.();disposeProducts?.();disposeReports?.();disposeBudgets?.();disposeControls?.();disposePreparation?.();disposeExecutionHost?.();disposeConnections?.();throw error}
      win.once('closed',()=>{collectionHost?.stop();collectionHosts.delete(collectionHost);disposeSession();disposeBridge();disposeAccounts();disposeProducts();disposeReports();disposeBudgets();disposeControls();disposePreparation();disposeExecutionHost();disposeConnections();});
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
    renewalHost?.stop();
    for(const host of collectionHosts)host.stop();collectionHosts.clear();
    if(!lifecycle||quitAllowed)return;
    event.preventDefault();if(quitting)return;quitting=true;
    void (async()=>{
      const result=await deadline(lifecycle.shutdown());
      const revocation=result?.status==='signed_out'&&['confirmed','not_requested'].includes(result.revocation)?result.revocation:'unconfirmed';
      const record=typeof isolatedSession.recordShutdown==='function'?await deadline(isolatedSession.recordShutdown({event:'session_shutdown',revocation})):null;
      if(revocation==='unconfirmed'||(isolatedSession.recordShutdown&&record!==true))console.warn('관리자 세션 종료 또는 기록을 확인하지 못했습니다.');
    })().catch(()=>console.warn('관리자 세션 종료 또는 기록을 확인하지 못했습니다.')).finally(()=>{try{isolatedSession?.journal?.close?.()}catch{}quitAllowed=true;app.quit()});
  });
  app.on('window-all-closed', () => app.quit());
}
module.exports = {install, createHandler, indexUrl};
