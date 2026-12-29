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
  const css=await handler({url:'kitsadmin://ui/autobid-product-settings-panel.css',method:'GET'});
  assert.equal(css.status,200);assert.match(css.headers.get('content-type'),/^text\/css/);assert.match(css.headers.get('content-security-policy'),/connect-src 'none'/);
  for (const url of ['https://ui/index.html','kitsadmin://evil/index.html','kitsadmin://ui/secret','kitsadmin://ui/index.html?x=1','kitsadmin://user@ui/index.html']) {
    assert.equal((await handler({url,method:'GET'})).status,404);
  }
  assert.equal((await handler({url:indexUrl,method:'POST'})).status,404);
  assert.equal(reads.length,2);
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
  for(const [url,cancel] of [[indexUrl,false],['kitsadmin://ui/autobid-product-settings-panel.css',false],['kitsadmin://ui/autobid-product-settings-panel.css?x=1',true],['https://example.com',true],['file:///etc/passwd',true],['kitsadmin://ui/secret',true]]){let result;recorded.session.request({url},x=>result=x);assert.equal(result.cancel,cancel)}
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
 install({app,protocol,BrowserWindow:Window,session:{defaultSession},ipcMain},{isolatedSession:{providerFactory:()=>provider,transport:async()=>null}});await new Promise(resolve=>setImmediate(resolve));
 assert.match(recorded.options.webPreferences.preload,/session-preload\.cjs$/);assert.equal(recorded.options.webPreferences.sandbox,true);assert.equal(handlers.size,39);assert.equal(handlers.has('advertising-schedule:cancel'),true);assert.equal(handlers.has('session:recovery'),true);assert.equal(handlers.has('advertising-profiles:keywords'),true);assert.equal(handlers.has('advertising-schedule:status'),true);assert.equal(handlers.has('profile-execution:stop'),true);assert.equal(handlers.has('advertising-schedule:write'),false);assert.equal(handlers.has('campaign-advertising:request'),true);assert.equal(handlers.has('managed-connections:request'),true);assert.equal(handlers.has('admin-accounts:list'),true);assert.equal(handlers.has('product-drafts:save'),true);assert.equal(handlers.has('admin-catalog:read'),true);assert.equal(handlers.has('performance-report:generate'),true);assert.equal(handlers.has('performance-report:save'),true);events.closed();assert.equal(handlers.size,0);
});

test('isolated session rejects direct provider injection before creating any window or handler',()=>{let windows=0,handles=0;const provider={signIn(){},renew(){},revoke(){}};class Window{constructor(){windows++}}const ipcMain={handle(){handles++}};assert.throws(()=>install({app:{},BrowserWindow:Window,protocol:{},session:{},ipcMain},{isolatedSession:{provider,transport:()=>null}}),/invalid_configuration/);assert.equal(windows,0);assert.equal(handles,0)});

test('only the explicit foreground collection flag starts a main timer and window close releases it without renderer IPC',async()=>{
 for(const enabled of [false,true]){
  const handlers=new Map(),events={},timers=new Map(),requests=[];let sequence=0;
  class Window {constructor(){this.webContents={mainFrame:{url:'kitsadmin://ui/index.html'},isDestroyed:()=>false,setWindowOpenHandler(){},on(){}};events.window=this;}once(name,fn){events[name]=fn;}loadURL(){return Promise.resolve();}show(){}destroy(){}static getAllWindows(){return [];}}
  const app={enableSandbox(){},whenReady:()=>Promise.resolve(),on(){},quit(){}},protocol={registerSchemesAsPrivileged(){},handle(){}},defaultSession={setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}},ipcMain={handle:(name,fn)=>handlers.set(name,fn),removeHandler:name=>handlers.delete(name)};
  install({app,protocol,BrowserWindow:Window,session:{defaultSession},ipcMain},{isolatedSession:{loginIdentity:{id:'kitsnode',email:'fixture@example.com'},performanceCollectionEnabled:enabled,serverOrigin:'https://api.example.invalid',requestOrigin:'https://desktop.example.invalid',now:()=>100,
   collectionTimers:{setTimer:(callback,delay)=>{const id=++sequence;timers.set(id,{callback,delay});return id;},clearTimer:id=>timers.delete(id)},providerFactory:({getCredentials})=>({signIn:async({signal})=>{const credentials=await getCredentials({signal});assert.equal(credentials.email,'fixture@example.com');return {actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222',token:'MAIN-ONLY',expiresAtMs:3600000};},renew:async()=>null,revoke:async()=>true}),transport:async(url,init)=>{requests.push([url,init]);return Response.json({ok:true,status:'idle',attemptedTargets:0,completedTargets:0,failedTargets:0,storedDays:0});}}});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(timers.size,enabled?1:0);assert.equal(handlers.size,39);assert.equal(handlers.has('advertising-schedule:cancel'),true);assert.equal(handlers.has('session:recovery'),true);assert.equal(handlers.has('advertising-profiles:keywords'),true);assert.equal(handlers.has('advertising-schedule:status'),true);assert.equal(handlers.has('profile-execution:stop'),true);assert.equal(handlers.has('advertising-schedule:write'),false);assert.equal(handlers.has('managed-connections:request'),true);assert.equal(handlers.has('performance-collection:tick'),false);
  const wc=events.window.webContents;assert.equal((await handlers.get('session:login')({sender:wc,senderFrame:wc.mainFrame},{loginId:'kitsnode',password:'fixture'})).status,'authenticated');
  if(enabled){const [id,timer]=[...timers][0];timers.delete(id);timer.callback();await new Promise(resolve=>setImmediate(resolve));assert.equal(requests.length,1);assert.equal(requests[0][0],'https://api.example.invalid/api/admin/performance-collection');assert.equal(requests[0][1].headers.authorization,'Bearer MAIN-ONLY');}
  else assert.equal(requests.length,0);
  events.closed();assert.equal(timers.size,0);assert.equal(handlers.size,0);
 }
});

test('injected durable recovery marker blocks IPC login and journal lease closes on quit',async()=>{
 const handlers=new Map(),appEvents={},events={};let signIns=0,closed=0,quit=0;
 class Window {constructor(){this.webContents={mainFrame:{url:'kitsadmin://ui/index.html'},isDestroyed:()=>false,setWindowOpenHandler(){},on(){}};events.window=this}once(){}loadURL(){return Promise.resolve()}show(){}destroy(){}static getAllWindows(){return []}}
 const app={enableSandbox(){},whenReady:()=>Promise.resolve(),on(n,f){appEvents[n]=f},quit(){quit++;appEvents['before-quit']?.({preventDefault(){}})}};
 const protocol={registerSchemesAsPrivileged(){},handle(){}},defaultSession={setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}};
 const ipcMain={handle:(n,f)=>handlers.set(n,f),removeHandler:n=>handlers.delete(n)};
 const journal={read:()=>({operationId:'33333333-3333-4333-8333-333333333333',kind:'login',actorId:null,sessionId:null}),begin(){throw Error('must not write')},identify(){throw Error('must not write')},clear(){throw Error('must not clear')},close(){closed++}};
 install({app,protocol,BrowserWindow:Window,session:{defaultSession},ipcMain},{isolatedSession:{journal,providerFactory:()=>({signIn:async()=>{signIns++;return null},renew:async()=>null,revoke:async()=>true}),transport:async()=>null,now:()=>100}});
 await new Promise(r=>setImmediate(r));const wc=events.window.webContents;
 assert.deepEqual(await handlers.get('session:login')({sender:wc,senderFrame:wc.mainFrame},{email:'a@example.com',password:'fixture'}),{status:'unavailable'});assert.equal(signIns,0);
 app.quit();await new Promise(r=>setImmediate(r));assert.equal(quit,2);assert.equal(closed,1);
});

test('normal quit gives slow revocation and proof more than the former 10-second deadline',async t=>{
 const handlers=new Map(),events={},appEvents={},recorded=[],creds={email:'a@example.com',password:'test-password'};let release,quit=0,revokes=0,prevented=0;const hold=new Promise(r=>release=r);
 class Window {constructor(){this.webContents={mainFrame:{url:'kitsadmin://ui/index.html'},isDestroyed:()=>false,setWindowOpenHandler(){},on(){}};events.window=this}once(n,f){events[n]=f}loadURL(){return Promise.resolve()}show(){}destroy(){}static getAllWindows(){return []}}
 const app={enableSandbox(){},whenReady:()=>Promise.resolve(),on(n,f){appEvents[n]=f},quit(){quit++;const event={preventDefault(){prevented++}};appEvents['before-quit']?.(event)}};const protocol={registerSchemesAsPrivileged(){},handle(){}};const defaultSession={setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}};const ipcMain={handle:(n,f)=>handlers.set(n,f),removeHandler:n=>handlers.delete(n)};
 const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222';const providerFactory=({getCredentials})=>({async signIn({signal}){await getCredentials({signal});return {actorId,sessionId,token:'secret.fixture',expiresAtMs:5000}},async renew(){return null},async revoke(){revokes++;await hold;return true}});
 install({app,protocol,BrowserWindow:Window,session:{defaultSession},ipcMain},{isolatedSession:{providerFactory,transport:async()=>null,now:()=>100,recordShutdown:async x=>{recorded.push(x);return true}}});await new Promise(r=>setImmediate(r));const wc=events.window.webContents,event={sender:wc,senderFrame:wc.mainFrame};assert.equal((await handlers.get('session:login')(event,creds)).status,'authenticated');t.mock.timers.enable({apis:['setTimeout']});app.quit();await new Promise(r=>setImmediate(r));t.mock.timers.tick(28000);await new Promise(r=>setImmediate(r));assert.equal(quit,1);assert.equal(prevented,1);assert.equal(revokes,1);assert.deepEqual(recorded,[]);assert.deepEqual(await handlers.get('session:login')(event,creds),{status:'unavailable'});release();await new Promise(r=>setImmediate(r));assert.equal(quit,2);assert.deepEqual(recorded,[{event:'session_shutdown',revocation:'confirmed'}]);assert.equal(JSON.stringify(recorded).includes('secret'),false);
});

test('quit timeout records unconfirmed and never waits forever on remote revocation',async()=>{
 const handlers=new Map(),events={},appEvents={},recorded=[],creds={email:'a@example.com',password:'test-password'};let quit=0;class Window {constructor(){this.webContents={mainFrame:{url:'kitsadmin://ui/index.html'},isDestroyed:()=>false,setWindowOpenHandler(){},on(){}};events.window=this}once(n,f){events[n]=f}loadURL(){return Promise.resolve()}show(){}destroy(){}static getAllWindows(){return []}}
 const app={enableSandbox(){},whenReady:()=>Promise.resolve(),on(n,f){appEvents[n]=f},quit(){quit++;appEvents['before-quit']?.({preventDefault(){}})}};const protocol={registerSchemesAsPrivileged(){},handle(){}};const defaultSession={setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}};const ipcMain={handle:(n,f)=>handlers.set(n,f),removeHandler:n=>handlers.delete(n)};
 const providerFactory=({getCredentials})=>({async signIn({signal}){await getCredentials({signal});return {actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222',token:'secret.fixture',expiresAtMs:5000}},async renew(){},async revoke(){return new Promise(()=>{})}});
 install({app,protocol,BrowserWindow:Window,session:{defaultSession},ipcMain},{isolatedSession:{providerFactory,transport:async()=>null,now:()=>100,shutdownTimeoutMs:20,recordShutdown:async x=>{recorded.push(x);return true}}});await new Promise(r=>setImmediate(r));const wc=events.window.webContents;assert.equal((await handlers.get('session:login')({sender:wc,senderFrame:wc.mainFrame},creds)).status,'authenticated');app.quit();await new Promise(r=>setTimeout(r,80));assert.equal(quit,2);assert.deepEqual(recorded,[{event:'session_shutdown',revocation:'unconfirmed',reason:'deadline'}]);
});


test('main renewal timer refreshes the owned login independently of collection and stops before quit',async()=>{
 const handlers=new Map(),events={},appEvents={},timers=new Map(),authHeaders=[];let next=0,time=100000,renewals=0,finishRenew,revokes=0;
 const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222';
 class Window {constructor(){this.webContents={mainFrame:{url:'kitsadmin://ui/index.html'},isDestroyed:()=>false,setWindowOpenHandler(){},on(){}};events.window=this;}once(name,fn){events[name]=fn;}loadURL(){return Promise.resolve();}show(){}destroy(){}static getAllWindows(){return [];}}
 const app={enableSandbox(){},whenReady:()=>Promise.resolve(),on(name,fn){appEvents[name]=fn;},quit(){appEvents['before-quit']?.({preventDefault(){}});}},protocol={registerSchemesAsPrivileged(){},handle(){}},defaultSession={setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}};
 install({app,protocol,BrowserWindow:Window,session:{defaultSession},ipcMain:{handle:(name,fn)=>handlers.set(name,fn),removeHandler:name=>handlers.delete(name)}},{isolatedSession:{now:()=>time,performanceCollectionEnabled:false,renewalTimers:{setTimeoutFn:(fn,delay)=>{const id=++next;timers.set(id,{fn,delay});return id;},clearTimeoutFn:id=>timers.delete(id)},providerFactory:({getCredentials})=>({signIn:async({signal})=>{await getCredentials({signal});return {actorId,sessionId,token:'OLD_TOKEN',expiresAtMs:time+60000};},renew:async before=>{assert.equal(before.token,'OLD_TOKEN');renewals++;return new Promise(resolve=>finishRenew=()=>resolve({actorId,sessionId,token:'NEW_TOKEN',expiresAtMs:time+3600000}));},revoke:async()=>{revokes++;return true;}}),transport:async(_url,init)=>{authHeaders.push(init.headers.authorization);return new Response(null,{status:404});}}});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(timers.size,1);const wc=events.window.webContents,event={sender:wc,senderFrame:wc.mainFrame};
 assert.equal((await handlers.get('session:login')(event,{email:'fixture@example.invalid',password:'fixture'})).status,'authenticated');
 time+=30000;const [timerId,timer]=[...timers][0];timers.delete(timerId);assert.equal(timer.delay,30000);timer.fn();await new Promise(resolve=>setImmediate(resolve));assert.equal(renewals,1);assert.deepEqual(await handlers.get('session:status')(event),{status:'refreshing',actorId,sessionId});
 finishRenew();await new Promise(resolve=>setImmediate(resolve));assert.equal((await handlers.get('session:status')(event)).status,'authenticated');assert.equal(timers.size,1);
 assert.deepEqual(await handlers.get('daily-budget:status')(event,{connectionId:'33333333-3333-4333-8333-333333333333',productId:'nad-fixture'}),{status:'unavailable'});assert.deepEqual(authHeaders,['Bearer NEW_TOKEN']);
 appEvents['before-quit']({preventDefault(){}});assert.equal(timers.size,0);await new Promise(resolve=>setImmediate(resolve));assert.equal(revokes,1);
});

