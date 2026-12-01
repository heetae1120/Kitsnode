'use strict';
// Desktop review shell only. Main never enables the isolated IPC candidate.
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const {installAdvertiserBridge}=require('./advertiser-bridge.cjs');
const {createSessionLifecycle}=require('./session-lifecycle.cjs');
const {installSessionIpc}=require('./session-ipc.cjs');
const assets = Object.freeze({
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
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
function install({app, BrowserWindow, protocol, session, ipcMain}, {isolatedBridge, isolatedSession} = {}) {
  if(isolatedBridge && isolatedSession) throw Error('invalid_configuration');
  const lifecycle=isolatedSession ? createSessionLifecycle({enabled:true,provider:isolatedSession.provider,now:isolatedSession.now}) : null;
  protocol.registerSchemesAsPrivileged([{scheme:'kitsadmin', privileges:{standard:true, secure:true, supportFetchAPI:true}}]);
  app.enableSandbox();
  function makeWindow() {
    const win = new BrowserWindow({width:1180, height:800, minWidth:800, minHeight:600, show:false,
      webPreferences:{nodeIntegration:false, contextIsolation:true, sandbox:true, webSecurity:true, webviewTag:false, ...(isolatedSession ? {preload:path.join(__dirname,'session-preload.cjs')} : isolatedBridge ? {preload:path.join(__dirname,'advertiser-preload.cjs')} : {})}});
    if (isolatedSession) {
      const disposeSession=installSessionIpc({enabled:true,ipcMain,webContents:win.webContents,lifecycle});
      let disposeBridge;try{disposeBridge=installAdvertiserBridge({enabled:true,ipcMain,webContents:win.webContents,getSession:lifecycle.getSession,subscribeSession:lifecycle.subscribe,transport:isolatedSession.transport});}catch(error){disposeSession();throw error}
      win.once('closed',()=>{disposeSession();disposeBridge();void lifecycle.logout();});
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
    makeWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) makeWindow(); });
  }).catch(() => app.quit());
  app.on('window-all-closed', () => app.quit());
}
module.exports = {install, createHandler, indexUrl};
