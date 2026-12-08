'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
// Exercise the real host/window lifecycle with synthetic Electron, but avoid a
// dependency on the build-generated serialization module in a clean checkout.
const rankModule=require('../shopping-rank-collector.cjs'),originalCollector=rankModule.createShoppingRankCollector;
rankModule.createShoppingRankCollector=options=>originalCollector({...options,collectPage:function collectShoppingAdRankDocument(options){return options;}});
const lifecycleModule=require('../session-lifecycle.cjs'),originalLifecycle=lifecycleModule.createSessionLifecycle,lifecycleObservers=[];
lifecycleModule.createSessionLifecycle=options=>{const lifecycle=originalLifecycle(options),listeners=new Set();lifecycleObservers.push(listeners);return {...lifecycle,subscribe(fn){listeners.add(fn);const off=lifecycle.subscribe(fn);return()=>{listeners.delete(fn);off();};}};};
const {install}=require('../runtime.cjs');rankModule.createShoppingRankCollector=originalCollector;lifecycleModule.createSessionLifecycle=originalLifecycle;
const NOW=Date.parse('2026-12-04T01:00:00Z'),actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333',profileId='44444444-4444-4444-8444-444444444444',generation='55555555-5555-4555-8555-555555555555';
const scope={connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'},settings={minBid:50,maxBid:1000,maxChange:50,dailyBudget:5000,windows:[{day:4,startMinute:540,endMinute:1080,pcRank:1,mobileRank:2,maxBid:1000}]};
const item={id:profileId,revision:1,name:'기본',settings,representativeKeyword:'리큐엠',searchSurface:'shopping',device:'pc',schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'bid_only'},selected:true,createdAt:'2026-12-04T01:00:00Z',updatedAt:'2026-12-04T01:00:00Z'};
async function fixture(t,{transport,rank=false,supervision=true,loadRank,chrome=false,exportReport,clock=NOW}={}){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'kits-runtime-ops-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const handlers=new Map(),appEvents={},windows=[],sessions=[],getPaths=[];let quitCount=0,releaseRevoke;const revoke=new Promise(resolve=>releaseRevoke=resolve);
 function makeSession(){const ses=new EventEmitter();ses.webRequest={onBeforeRequest:fn=>ses.beforeRequest=fn};ses.setPermissionRequestHandler=fn=>ses.requestPermission=fn;ses.setPermissionCheckHandler=fn=>ses.checkPermission=fn;ses.setDevicePermissionHandler=()=>{};for(const method of ['closeAllConnections','clearStorageData','clearCache'])ses[method]=async()=>{};return ses;}
 const electronSession={defaultSession:makeSession(),fromPartition:()=>{const ses=makeSession();sessions.push(ses);return ses;}};
 class Window extends EventEmitter{constructor(options){super();this.options=options;this.destroyed=false;this.webContents=new EventEmitter();const c=this.webContents;c.mainFrame={url:'kitsadmin://ui/index.html'};c.session=options.webPreferences.session??electronSession.defaultSession;c.isDestroyed=()=>this.destroyed;c.setWindowOpenHandler=()=>{};c.setUserAgent=()=>{};c.getURL=()=>this.url;c.executeJavaScriptInIsolatedWorld=async()=>{throw Error('must not collect during shutdown test');};windows.push(this);}isDestroyed(){return this.destroyed;}destroy(){if(!this.destroyed){this.destroyed=true;this.emit('closed');}}show(){}async loadURL(url){this.url=url;if(url.startsWith('https:')&&loadRank)return loadRank(this);}static getAllWindows(){return windows.filter(w=>!w.destroyed);}}
 const app={enableSandbox(){},whenReady:()=>Promise.resolve(),getPath:name=>{getPaths.push(name);return directory;},on:(name,fn)=>appEvents[name]=fn,quit(){quitCount++;}},protocol={registerSchemesAsPrivileged(){},handle(){}},ipcMain={handle:(name,fn)=>{assert.equal(handlers.has(name),false,`duplicate handler ${name}`);handlers.set(name,fn);},removeHandler:name=>handlers.delete(name)};
 install({app,BrowserWindow:Window,protocol,session:electronSession,ipcMain},{isolatedSession:{serverOrigin:'https://api.example.invalid',requestOrigin:'https://api.example.invalid',now:()=>clock,...(exportReport?{exportReport}:{}),...(chrome?{rankCollectorSource:'chrome-existing-pc-v1',chromeRankEndpointFile:path.join(directory,'endpoint.json')}:{}),loginIdentity:{id:'fixture',email:'fixture@example.invalid'},operationsSupervisionEnabled:supervision,shoppingRankCollectorEnabled:rank,shutdownTimeoutMs:1000,providerFactory:({getCredentials})=>({signIn:async({signal})=>{await getCredentials({signal});return {actorId,sessionId,token:'SYNTHETIC_ONLY',expiresAtMs:clock+3600000};},renew:async()=>null,revoke:async()=>{await revoke;return true;}}),transport:async(url,init)=>{if(url.endsWith('/api/autobid-target-refresh')){const input=JSON.parse(init.body);assert.deepEqual(input,scope);return Response.json({ok:true,...scope});}return (transport??(async()=>new Response(null,{status:404})))(url,init);}}});
 await new Promise(resolve=>setImmediate(resolve));const main=windows[0],event={sender:main.webContents,senderFrame:main.webContents.mainFrame};t.after(()=>{releaseRevoke();for(const win of windows)win.destroy();});
 return {directory,handlers,appEvents,windows,sessions,getPaths,event,releaseRevoke,subscriptionCount:()=>lifecycleObservers.at(-1).size,quitCount:()=>quitCount,login:()=>handlers.get('session:login')(event,{loginId:'fixture',password:'synthetic'}),call:(name,input)=>handlers.get(name)(event,input)};
}
test('real documents-path supervision branch isolates background profile requests from the foreground calendar',async t=>{
 const requests=[],releases=[];let firstEntered;const first=new Promise(resolve=>firstEntered=resolve);
 const f=await fixture(t,{transport:async(url,init)=>{const input=JSON.parse(init.body);requests.push({url,input});if(url.endsWith('/advertiser-accounts'))return Response.json({ok:true,items:[{connectionId,accountSuffix:'1234'}],nextCursor:null});if(url.endsWith('/autobid-advertising-profiles')&&input.action==='overview'){firstEntered();return new Promise(resolve=>releases.push(()=>resolve(Response.json({ok:true,generation,mode:'saved_profiles',execution:'disabled',items:[{...item,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'}]}))));}return new Response(null,{status:404});}});
 assert.deepEqual(f.getPaths,['documents','userData']);assert.equal((await f.login()).status,'authenticated');const status=await f.call('operations-supervisor:request',{action:'run_now'});assert.equal(status.reportRoot,path.join(f.directory,'Kitsnode 광고 운영 자료'));await first;
 const foreground=f.call('advertising-profiles:request',{action:'overview',connectionId});for(let i=0;i<20&&releases.length<2;i++)await new Promise(resolve=>setImmediate(resolve));assert.equal(releases.length,2,'supervisor and foreground must have independent pending scopes');for(const release of releases)release();assert.equal((await foreground).status,'ready');assert.equal(requests.filter(x=>x.input.action==='overview').length,2);
 f.appEvents['before-quit']({preventDefault(){}});f.releaseRevoke();await new Promise(resolve=>setImmediate(resolve));
});

test('explicit Chrome runtime uses its private source and manual results keep Chrome identity without creating an Electron search window',async t=>{
 const net=require('node:net'),p=require('../chrome-rank-protocol.cjs');
 const f=await fixture(t,{rank:true,chrome:true,supervision:false,transport:async(url,init)=>{
  assert.ok(url.endsWith('/autobid-advertising-profiles'));assert.equal(JSON.parse(init.body).action,'read');
  return Response.json({ok:true,generation,mode:'saved_profiles',execution:'disabled',item,revision:1,draftRevision:null,replayed:false});
 }});
 let endpoint;for(let i=0;i<100;i++){try{endpoint=JSON.parse(await fs.readFile(path.join(f.directory,'endpoint.json'),'utf8'));break;}catch{await new Promise(r=>setTimeout(r,10));}}
 assert.ok(endpoint);let ready;const connected=new Promise(r=>ready=r),socket=net.createConnection(endpoint.pipeName);t.after(()=>socket.destroy());
 const decoder=p.createFrameDecoder({onError:()=>assert.fail('invalid private frame'),onMessage:message=>{
  if(message.type==='ready'){ready();return;}
  assert.equal(message.type,'observe');socket.write(p.encodeFrame({v:1,type:'observation',requestId:message.requestId,requestNonce:message.requestNonce,keyword:message.keyword,device:'PC',surface:'SHOPPING_SEARCH',result:{ok:true,status:'observed',sourceContract:'naver_shopping_dom_shp_v1',keyword:message.keyword,device:'PC',surface:'SHOPPING_SEARCH',page:1,observedAtMs:NOW,coverage:'rendered_dom_only',complete:false,searchedThroughRank:1,ads:[{adId:'nad-one',rank:1,slotRank:1,shoppingProductId:'123'}]}}));
 }});socket.on('data',decoder.push);socket.on('connect',()=>socket.write(p.encodeFrame({v:1,type:'hello',extensionId:p.extensionId,connectionNonce:endpoint.connectionNonce})));await connected;
 await f.login();const observed=await f.call('shopping-rank:observe',{...scope,profileId});
 assert.equal(observed.status,'ready');assert.equal(observed.observation.collectorId,'chrome-existing-pc-v1');assert.equal(observed.observation.rank,1);
 assert.equal(observed.publication.status,'not_published');assert.equal(f.windows.length,1);assert.equal(f.sessions.length,0);
 f.windows[0].destroy();
});
test('before-quit destroys an active isolated rank window before asynchronous credential revocation completes',async t=>{
 let entered;const begun=new Promise(resolve=>entered=resolve);const f=await fixture(t,{rank:true,supervision:false,loadRank:async()=>{entered();return new Promise(()=>{});},transport:async(url,init)=>{assert.ok(url.endsWith('/autobid-advertising-profiles'));const input=JSON.parse(init.body);assert.equal(input.action,'read');return Response.json({ok:true,generation,mode:'saved_profiles',execution:'disabled',item,revision:1,draftRevision:null,replayed:false});}});
 assert.deepEqual(f.getPaths,[]);await f.login();const observation=f.call('shopping-rank:observe',{...scope,profileId});await begun;assert.equal(f.windows.length,2);assert.equal(f.windows[1].destroyed,false);f.appEvents['before-quit']({preventDefault(){}});assert.equal(f.windows[1].destroyed,true,'collector must close before waiting for revoke');assert.equal(f.quitCount(),0);assert.equal((await observation).status,'unavailable');f.releaseRevoke();await new Promise(resolve=>setImmediate(resolve));assert.equal(f.quitCount(),1);
});

test('authenticated runtime wires the separate campaign switch with a private reviewed proof and closes its handler',async t=>{
 const calls=[];const f=await fixture(t,{supervision:false,transport:async(url,init)=>{assert.ok(url.endsWith('/api/autobid-campaign-advertising'));const input=JSON.parse(init.body);calls.push(input);return Response.json({ok:true,status:input.action==='update'?'observed_applied':'observed',connectionId,campaignId:'cmp-one',campaignEnabled:input.action==='update',campaignStatus:input.action==='update'?'ELIGIBLE':'PAUSED',automationRunning:false,inFlight:false,fetchedAtMs:NOW,fingerprint:'a'.repeat(64),writeEnabled:true,groupCount:7,enabledGroupCount:1,enabledGroups:[{groupId:'grp-one',name:'파일럿 그룹'}],groupsFingerprint:'b'.repeat(64),...(input.action==='update'?{operationId:input.operationId,changed:true}:{})});}});
 assert.equal((await f.login()).status,'authenticated');const read=await f.call('campaign-advertising:request',{action:'read',connectionId,campaignId:'cmp-one'});assert.equal(read.campaignEnabled,false);assert.equal(read.enabledGroupCount,1);assert.equal(read.fingerprint,undefined);
 const applied=await f.call('campaign-advertising:request',{action:'update',connectionId,campaignId:'cmp-one',operationId:'66666666-6666-4666-8666-666666666666',enabled:true});assert.equal(applied.status,'ready');assert.equal(applied.campaignEnabled,true);assert.equal(calls[1].expectedEnabled,false);assert.equal(calls[1].expectedFingerprint,'a'.repeat(64));assert.equal(calls.some(x=>Object.hasOwn(x,'groupId')||Object.hasOwn(x,'dailyBudget')),false);f.windows[0].destroy();assert.equal(f.handlers.has('campaign-advertising:request'),false);
});

for(const logout of [false,true])test('export portfolio owns independent runtime lanes during UI refresh'+(logout?' and logout cancels both without writing':''),{timeout:10000},async t=>{
 const reportFixture=require('./performance-report-fixture.cjs'),{createNativePerformanceReportExport}=require('../performance-report-export.cjs'),clock=Date.now();let destination,observations=0,entered,release;
 const firstEntered=new Promise(r=>entered=r),held=new Promise(r=>release=r),signals=[],profileRequests=[],calls=[];
 const value=reportFixture.report({productId:scope.productId});value.generatedAtMs=clock;value.sources[0].observedAtMs=clock;const report=reportFixture.rehash(value);
 const native=createNativePerformanceReportExport({enabled:true,ownerWindow:{},dialog:{showSaveDialog:async()=>({canceled:false,filePath:destination})}});
 const f=await fixture(t,{clock,supervision:false,exportReport:native,transport:async(url,init)=>{
  const b=JSON.parse(init.body);calls.push({url,body:b});
  if(url.endsWith('/performance-report'))return reportFixture.response(report);
  if(url.endsWith('/performance-report-verify'))return Response.json({ok:true,scopeValid:true,bindingFingerprint:'a'.repeat(64)});
  if(url.endsWith('/autobid-product-drafts'))return Response.json({ok:true,items:[{productId:scope.productId,campaignId:scope.campaignId,groupId:scope.groupId,settings}]});
  if(url.endsWith('/autobid-product-observation')){
   observations++;signals.push(init.signal);if(observations===1){entered();await held;}else if(logout)await held;
   return Response.json({ok:true,...scope,observedAtMs:Date.now(),campaignName:'QP campaign',campaignStatus:'ELIGIBLE',campaignStatusReason:null,groupName:'QP group',groupStatus:'PAUSED',groupStatusReason:'PAUSED',productName:'QP1000C',productStatus:'ELIGIBLE',productStatusReason:null,useGroupBid:false,individualBid:600,groupBid:null,effectiveBid:600});
  }
  if(url.endsWith('/execution-control'))return Response.json({ok:true,state:{ruleId:null,ruleVersion:null,controlVersion:null,running:false,stopReason:null,startAllowed:false,blockReason:'not_configured',settingsFingerprint:null,date:new Date(Date.now()+32400000).toISOString().slice(0,10),spendWon:null,observedAtMs:null,dailyBudgetWon:null,inFlight:false,settings:null}});
  if(url.endsWith('/autobid-advertising-profiles')){assert.equal(b.action,'overview');profileRequests.push(b);return Response.json({ok:true,generation,mode:'saved_profiles',execution:'disabled',items:[{...item,...scope}]});}
  throw Error('Unexpected synthetic endpoint');
 }});
 destination=path.join(f.directory,'export-race.html');await f.login();const idleSubscriptions=f.subscriptionCount(),generated=await f.call('performance-report:generate',{connectionId,productId:scope.productId,since:'2026-12-01',until:'2026-12-01'});assert.equal(generated.status,'ready');
 const saving=f.call('performance-report:save',{reportId:generated.reportId});await firstEntered;
 // This is the same public request issued by RegisteredProducts' 60-second timer.
 const foreground=f.call('portfolio:list',{connectionId});for(let n=0;n<100&&observations<2;n++)await new Promise(r=>setImmediate(r));assert.equal(observations,2);
 if(logout){const signingOut=f.handlers.get('session:logout')(f.event);f.releaseRevoke();await signingOut;assert.equal(signals.every(s=>s.aborted),true);release();assert.equal((await foreground).status,'unavailable');assert.equal((await saving).status,'unavailable');await assert.rejects(fs.access(destination));}
 else{const ui=await foreground;assert.equal(ui.status,'ready');assert.equal(ui.items[0].currentBid,600);assert.equal(signals[0].aborted,false,'UI refresh must not cancel the export observation');release();assert.deepEqual(await saving,{status:'saved'});const html=await fs.readFile(destination,'utf8');assert.match(html,/QP1000C/);assert.match(html,/<td>600원<\/td>/);assert.match(html,new RegExp(scope.productId));assert.doesNotMatch(html,/저장 시점의 등록 품목 현황을 확인하지 못했습니다/);assert.equal(profileRequests.length,2,'export and foreground have independent authenticated profile overview readers');assert.equal(calls.filter(c=>c.url.endsWith('/performance-report')).length,1);}
 assert.equal(f.subscriptionCount(),idleSubscriptions,'settled operations release temporary status-lane subscriptions');f.windows[0].destroy();assert.equal(f.subscriptionCount(),0);assert.equal(f.handlers.size,0);
});
