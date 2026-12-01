'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {install, createHandler, indexUrl} = require('../runtime.cjs');

test('serves only the explicit local asset allowlist and sets restrictive CSP', async () => {
  const reads = [];
  const handler = createHandler(async path => { reads.push(path); return Buffer.from('ok'); });
  const good = await handler({url:indexUrl, method:'GET'});
  assert.equal(good.status,200);
  assert.match(good.headers.get('content-security-policy'), /connect-src 'none'/);
  for (const url of ['https://ui/index.html','kitsadmin://evil/index.html','kitsadmin://ui/secret','kitsadmin://ui/index.html?x=1','kitsadmin://user@ui/index.html']) {
    assert.equal((await handler({url,method:'GET'})).status,404);
  }
  assert.equal((await handler({url:indexUrl,method:'POST'})).status,404);
  assert.equal(reads.length,1);
});

test('opens one sandboxed local window and denies navigation, webviews and requests', async () => {
  const callbacks = {}, recorded = {appEvents:{}, contentEvents:{}, session:{}};
  let windowInstance;
  class BrowserWindow {
    constructor(options) { recorded.options = options; windowInstance = this; this.webContents = {
      setWindowOpenHandler:fn => recorded.open = fn,
      on:(name,fn) => {recorded.contentEvents[name] = fn;},
    }; }
    once(name,fn) { callbacks[name] = fn; }
    show() { recorded.shown = true; }
    destroy() { recorded.destroyed = true; }
    loadURL(url) { recorded.url = url; return Promise.resolve(); }
    static getAllWindows() { return [windowInstance]; }
  }
  const app = {enableSandbox:() => {recorded.sandbox = true;}, whenReady:() => Promise.resolve(), on:(name,fn) => {recorded.appEvents[name]=fn;}, quit:() => {recorded.quit=true;}};
  const protocol = {registerSchemesAsPrivileged:value => {recorded.scheme=value;},handle:(name,fn)=>{recorded.handler=[name,fn];}};
  const defaultSession = {setPermissionRequestHandler:fn=>{recorded.session.permission=fn;},setPermissionCheckHandler:fn=>{recorded.session.check=fn;},webRequest:{onBeforeRequest:fn=>{recorded.session.request=fn;}}};
  install({app,BrowserWindow,protocol,session:{defaultSession}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(recorded.sandbox,true);
  assert.deepEqual(recorded.options.webPreferences,{nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false});
  assert.equal(recorded.url,indexUrl); assert.deepEqual(recorded.open(),{action:'deny'});
  let prevented=0; recorded.contentEvents['will-navigate']({preventDefault:()=>prevented++}); recorded.contentEvents['will-attach-webview']({preventDefault:()=>prevented++}); assert.equal(prevented,2);
  let allowed; recorded.session.permission(null,'notifications',result=>{allowed=result;}); assert.equal(allowed,false); assert.equal(recorded.session.check(),false);
  for(const [url,cancel] of [[indexUrl,false],['https://example.com',true],['file:///etc/passwd',true],['kitsadmin://ui/secret',true]]){let result;recorded.session.request({url},x=>result=x);assert.equal(result.cancel,cancel)}
  callbacks['ready-to-show'](); assert.equal(recorded.shown,true);
  recorded.appEvents['window-all-closed'](); assert.equal(recorded.quit,true);
});

test('quits when Electron initialization fails and destroys a window whose local page cannot load', async () => {
  let quit = 0;
  const badApp = {enableSandbox(){},whenReady:()=>Promise.reject(Error('initialization failed')),on(){},quit(){quit++}};
  install({app:badApp,protocol:{registerSchemesAsPrivileged(){}},BrowserWindow:class{},session:{}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(quit,1);
  let destroyed=0;
  class Window {
    constructor(){this.webContents={setWindowOpenHandler(){},on(){}}}
    once(){}
    loadURL(){return Promise.reject(Error('local page missing'))}
    destroy(){destroyed++}
    static getAllWindows(){return []}
  }
  const app={enableSandbox(){},whenReady:()=>Promise.resolve(),on(){},quit(){}};
  const protocol={registerSchemesAsPrivileged(){},handle(){}};
  const defaultSession={setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}};
  install({app,protocol,BrowserWindow:Window,session:{defaultSession}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(destroyed,1);
});

test('only explicit isolated injection enables preload and unregisters bridge on close', async () => {
  const handlers=new Map(),events={},recorded={};
  class Window {
    constructor(options){recorded.options=options;this.webContents={mainFrame:{url:'kitsadmin://ui/index.html'},isDestroyed:()=>false,setWindowOpenHandler(){},on(){}}}
    once(name,fn){events[name]=fn}
    loadURL(){return Promise.resolve()}
    show(){}
    destroy(){}
    static getAllWindows(){return []}
  }
  const app={enableSandbox(){},whenReady:()=>Promise.resolve(),on(){},quit(){}};
  const protocol={registerSchemesAsPrivileged(){},handle(){}};
  const defaultSession={setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}};
  const ipcMain={handle:(name,fn)=>handlers.set(name,fn),removeHandler:name=>handlers.delete(name)};
  install({app,protocol,BrowserWindow:Window,session:{defaultSession},ipcMain},{isolatedBridge:{getSession:()=>null,subscribeSession:()=>()=>{},transport:()=>null}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(recorded.options.webPreferences.preload,/advertiser-preload\.cjs$/);
  assert.equal(recorded.options.webPreferences.sandbox,true);assert.equal(recorded.options.webPreferences.contextIsolation,true);
  assert.equal(handlers.size,2);events.closed();assert.equal(handlers.size,0);
});

test('isolated lifecycle opt-in wires session and advertiser IPC and releases both on close', async()=>{
 const handlers=new Map(),events={},recorded={};
 class Window {constructor(options){recorded.options=options;this.webContents={mainFrame:{url:'kitsadmin://ui/index.html'},isDestroyed:()=>false,setWindowOpenHandler(){},on(){}}}once(n,f){events[n]=f}loadURL(){return Promise.resolve()}show(){}destroy(){}static getAllWindows(){return []}}
 const app={enableSandbox(){},whenReady:()=>Promise.resolve(),on(){},quit(){}};const protocol={registerSchemesAsPrivileged(){},handle(){}};const defaultSession={setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}};const ipcMain={handle:(n,f)=>handlers.set(n,f),removeHandler:n=>handlers.delete(n)};
 const provider={signIn:async()=>null,renew:async()=>null,revoke:async()=>true};
 install({app,protocol,BrowserWindow:Window,session:{defaultSession},ipcMain},{isolatedSession:{provider,transport:async()=>null}});await new Promise(resolve=>setImmediate(resolve));
 assert.match(recorded.options.webPreferences.preload,/session-preload\.cjs$/);assert.equal(recorded.options.webPreferences.sandbox,true);assert.equal(handlers.size,6);events.closed();assert.equal(handlers.size,0);
});
