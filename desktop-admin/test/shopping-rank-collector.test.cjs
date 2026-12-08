'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {createShoppingRankCollector,sanitizeShoppingRankSnapshot}=require('../shopping-rank-collector.cjs');
const NOW=Date.parse('2026-12-04T01:00:00Z'),input={keyword:'리큐엠 보조배터리',device:'PC',surface:'SHOPPING_SEARCH'};
const pageSnapshot=(patch={})=>({ok:true,status:'observed',sourceContract:'naver_shopping_dom_shp_v1',keyword:input.keyword,device:'PC',surface:'SHOPPING_SEARCH',page:1,observedAtMs:1,coverage:'rendered_dom_only',complete:false,searchedThroughRank:2,ads:[{adId:'nad-a',rank:1,slotRank:1,shoppingProductId:'123456789'},{adId:'nad-b',rank:2,slotRank:3,shoppingProductId:'223456789'}],...patch});
function fixture(extra={}){
 const recorded={windows:[],sessions:[],navigations:[],executions:[],resources:[],partitions:[]};
 const session={defaultSession:{},fromPartition(name,options){recorded.partitions.push({name,options});const ses=new EventEmitter();ses.webRequest={onBeforeRequest:handler=>{ses.requestHandler=handler;}};ses.setPermissionRequestHandler=fn=>ses.requestPermission=fn;ses.setPermissionCheckHandler=fn=>ses.checkPermission=fn;ses.setDevicePermissionHandler=fn=>ses.devicePermission=fn;for(const method of ['closeAllConnections','clearStorageData','clearCache'])ses[method]=async()=>{ses[method+'Called']=true;};recorded.sessions.push(ses);return ses;}};
 class Window extends EventEmitter{
  constructor(options){super();this.options=options;this.destroyed=false;this.webContents=new EventEmitter();const contents=this.webContents;contents.session=options.webPreferences.session;contents.setWindowOpenHandler=fn=>contents.open=fn;contents.setUserAgent=ua=>contents.userAgent=ua;contents.isDestroyed=()=>this.destroyed;contents.getURL=()=>this.url;
   contents.executeJavaScriptInIsolatedWorld=async(world,scripts,gesture)=>{recorded.executions.push({world,scripts,gesture});if(extra.execute)return extra.execute(this,recorded);return pageSnapshot();};recorded.windows.push(this);
  }
  isDestroyed(){return this.destroyed;}
  destroy(){if(this.destroyed)return;this.destroyed=true;this.emit('closed');}
  async loadURL(url){recorded.navigations.push(url);this.url=url;if(extra.load)return extra.load(this,recorded);}
 }
 const host=createShoppingRankCollector({enabled:true,BrowserWindow:Window,session,collectPage:function collectShoppingAdRankDocument(options){return options;},now:()=>NOW,timeoutMs:1000,...extra.options});
 return {host,recorded,Window,session};
}
test('rank collection is off by default and unsupported/mobile/integrated/renderer-supplied inputs never create a browser',async()=>{
 const disabled=createShoppingRankCollector();assert.deepEqual(await disabled.observe(input),{ok:false,status:'unavailable',reason:'disabled'});assert.equal(disabled.ownsSnapshot(pageSnapshot()),false);disabled.dispose();
 const f=fixture();for(const bad of [{...input,device:'MOBILE'},{...input,surface:'INTEGRATED_SEARCH'},{...input,url:'https://evil.invalid'},{...input,receipt:'renderer'},{...input,keyword:' x'},{...input,keyword:'x\n'},{...input,keyword:'x'.repeat(101)}])assert.deepEqual(await f.host.observe(bad),{ok:false,status:'unavailable',reason:'unsupported_context'});assert.equal(f.recorded.windows.length,0);f.host.dispose();
});
test('one PC first-page snapshot comes from an isolated nonpersistent sandbox and host clock, never a default session',async()=>{
 const f=fixture();const snapshot=await f.host.observe(input);assert.equal(snapshot.ok,true);assert.equal(snapshot.observedAtMs,NOW);assert.equal(snapshot.complete,false);assert.equal(f.host.ownsSnapshot(snapshot),true);assert.equal(f.host.ownsSnapshot(structuredClone(snapshot)),false);assert.equal(Object.isFrozen(snapshot),true);assert.equal(Object.isFrozen(snapshot.ads[0]),true);
 assert.equal(f.recorded.windows.length,1);const win=f.recorded.windows[0],options=win.options,prefs=options.webPreferences;assert.equal(options.show,false);assert.equal(options.width,1365);assert.equal(options.height,1000);assert.equal(prefs.session,f.recorded.sessions[0]);for(const [name,value] of Object.entries({nodeIntegration:false,nodeIntegrationInWorker:false,nodeIntegrationInSubFrames:false,contextIsolation:true,sandbox:true,webSecurity:true,allowRunningInsecureContent:false,webviewTag:false,plugins:false,devTools:false,disableDialogs:true,navigateOnDragDrop:false}))assert.equal(prefs[name],value,name);assert.equal(Object.hasOwn(prefs,'preload'),false);assert.equal(Object.hasOwn(prefs,'partition'),false);assert.match(f.recorded.partitions[0].name,/^kitsnode-shopping-rank-[0-9a-f-]+$/);assert.ok(!f.recorded.partitions[0].name.startsWith('persist:'));assert.deepEqual(f.recorded.partitions[0].options,{cache:false});assert.match(win.webContents.userAgent,/Windows NT 10\.0; Win64; x64/);assert.doesNotMatch(win.webContents.userAgent,/Mobile|Android|Electron/);
 assert.equal(f.recorded.navigations.length,1);const url=new URL(f.recorded.navigations[0]);assert.equal(url.origin,'https://search.shopping.naver.com');assert.equal(url.pathname,'/search/all');assert.deepEqual([...url.searchParams],[['query',input.keyword]]);assert.equal(f.recorded.executions[0].world,1001);assert.equal(f.recorded.executions[0].gesture,false);assert.match(f.recorded.executions[0].scripts[0].code,/expectedDevice.*PC/);assert.equal(win.destroyed,true);assert.equal(f.recorded.sessions[0].clearStorageDataCalled,true);assert.equal(f.recorded.sessions[0].closeAllConnectionsCalled,true);assert.equal(f.recorded.sessions[0].requestHandler,null);
 await f.host.observe(input);assert.notEqual(f.recorded.partitions[0].name,f.recorded.partitions[1].name);f.host.dispose();
});
test('all permissions, popups, downloads and renderer navigations are denied without ad clicks or credential prompts',async()=>{
 let examined=false;const f=fixture({load:async win=>{
  const ses=win.webContents.session;assert.equal(ses.checkPermission(null,'geolocation','https://naver.com'),false);assert.equal(ses.devicePermission({}),false);let permission;ses.requestPermission(null,'notifications',x=>permission=x);assert.equal(permission,false);assert.deepEqual(win.webContents.open({url:'https://evil.invalid'}),{action:'deny'});
  const check=(url,resourceType,method='GET')=>{let answer;ses.requestHandler({url,resourceType,method},value=>answer=value);return answer.cancel;};
  assert.equal(check(win.url,'mainFrame'),false);assert.equal(check('https://ssl.pstatic.net/shopping/script.js','script'),false);assert.equal(check('https://search.shopping.naver.com/api/search/all?query=x','xhr'),false);for(const [url,type,method] of [['https://evil.invalid/script.js','script','GET'],['http://ssl.pstatic.net/x','script','GET'],['https://naver.com.evil.invalid/x','script','GET'],['https://127.0.0.1/','xhr','GET'],['file:///C:/secret','other','GET'],['https://ssl.pstatic.net/x','script','POST'],['https://search.shopping.naver.com/frame','subFrame','GET']])assert.equal(check(url,type,method),true);
  let prevented=false;win.webContents.emit('will-attach-webview',{preventDefault(){prevented=true;}});assert.equal(prevented,true);examined=true;
 }});assert.equal((await f.host.observe(input)).ok,true);assert.equal(examined,true);f.host.dispose();
 for(const kind of ['will-navigate','will-frame-navigate','will-redirect']){let prevented=false;const g=fixture({load:async win=>{win.webContents.emit(kind,{preventDefault(){prevented=true;}},'https://evil.invalid');}});assert.equal((await g.host.observe(input)).reason,'navigation_blocked');assert.equal(prevented,true);assert.equal(g.recorded.executions.length,0);assert.equal(g.recorded.windows[0].destroyed,true);g.host.dispose();}
 let cancelled=false;const download=fixture({load:async win=>{win.webContents.session.emit('will-download',{preventDefault(){}},{cancel(){cancelled=true;}});}});assert.equal((await download.host.observe(input)).reason,'download_blocked');assert.equal(cancelled,true);download.host.dispose();
 const auth=fixture({load:async win=>{win.webContents.emit('login',{preventDefault(){}},{},{},(...values)=>{assert.equal(values.length,0);});}});assert.equal((await auth.host.observe(input)).reason,'authentication_required');auth.host.dispose();
});
test('unexpected final URLs, malformed snapshots, CAPTCHA and certificate failures fail closed without issuing receipts',async()=>{
 const outputs=[pageSnapshot({keyword:'다른 검색어'}),pageSnapshot({complete:true}),pageSnapshot({ads:[{...pageSnapshot().ads[0],url:'https://ad.click'}]}),pageSnapshot({ads:[pageSnapshot().ads[0],{...pageSnapshot().ads[1],rank:1}]}),pageSnapshot({searchedThroughRank:1}),pageSnapshot({cookies:'secret'})];
 for(const output of outputs){const f=fixture({execute:async()=>output});const result=await f.host.observe(input);assert.equal(result.reason,'invalid_snapshot');assert.equal(f.host.ownsSnapshot(result),false);assert.equal(JSON.stringify(result).includes('secret'),false);f.host.dispose();}
 const captcha=fixture({execute:async()=>({ok:false,status:'unavailable',reason:'access_restricted'})});assert.equal((await captcha.host.observe(input)).reason,'access_restricted');assert.equal(captcha.recorded.executions.length,1);captcha.host.dispose();
 const moved=fixture({execute:async win=>{win.url='https://search.shopping.naver.com/search/all?query=other';return pageSnapshot();}});assert.equal((await moved.host.observe(input)).reason,'navigation_blocked');moved.host.dispose();
 const cert=fixture({load:async win=>{let answer;win.webContents.emit('certificate-error',{preventDefault(){}},win.url,'CERT_INVALID',{},x=>answer=x);assert.equal(answer,false);}});assert.equal((await cert.host.observe(input)).reason,'certificate_error');cert.host.dispose();
});
test('timeout, concurrent calls, disposal and clock failures cannot leave a hidden browser running',async()=>{
 let entered,release;const begun=new Promise(resolve=>entered=resolve),held=new Promise(resolve=>release=resolve);const f=fixture({load:async()=>{entered();await held;},options:{timeoutMs:25}});const result=f.host.observe(input);await begun;assert.equal((await f.host.observe(input)).reason,'busy');assert.equal((await result).reason,'timeout');assert.equal(f.recorded.windows[0].destroyed,true);release();f.host.dispose();assert.equal((await f.host.observe(input)).reason,'disposed');
 const g=fixture({load:async()=>new Promise(()=>{})});const pending=g.host.observe(input);await new Promise(resolve=>setImmediate(resolve));g.host.dispose();assert.equal((await pending).reason,'disposed');assert.equal(g.recorded.windows[0].destroyed,true);
 for(const now of [()=>NaN,()=>{throw Error('sensitive clock error');}]){const h=fixture({options:{now}});assert.equal((await h.host.observe(input)).reason,'clock_unavailable');assert.equal(h.recorded.windows.length,0);h.host.dispose();}
 let count=0;const backwards=fixture({options:{now:()=>count++?NOW-1:NOW}});assert.equal((await backwards.host.observe(input)).reason,'clock_unavailable');backwards.host.dispose();
});
test('sanitization preserves explicit partial coverage and validates contiguous-prefix evidence',()=>{
 const partial=pageSnapshot({searchedThroughRank:0,ads:[{adId:'nad-five',rank:5,slotRank:8,shoppingProductId:'123'}]});assert.equal(sanitizeShoppingRankSnapshot(partial,input.keyword,NOW).searchedThroughRank,0);assert.equal(sanitizeShoppingRankSnapshot({...partial,searchedThroughRank:5},input.keyword,NOW),null);assert.equal(sanitizeShoppingRankSnapshot({...partial,ads:[]},input.keyword,NOW),null);
});

test('blocked child-frame navigation stays blocked without discarding the verified top-level capture',async()=>{
 for(const event of ['will-frame-navigate','will-redirect'])for(const shape of ['details','legacy']){
  let blocked=0;const f=fixture({load:async win=>{const e={preventDefault(){blocked++;},...(shape==='details'?{isMainFrame:false,url:'https://frame.invalid'}:{})};win.webContents.emit(event,e,'https://frame.invalid',false,...(shape==='legacy'?[false]:[]));}});
  const value=await f.host.observe(input);assert.equal(blocked,1);assert.equal(value.ok,true,event+shape);assert.equal(f.host.ownsSnapshot(value),true);f.host.dispose();
 }
 for(const marker of [undefined,true,'false']){const f=fixture({load:async win=>win.webContents.emit('will-frame-navigate',{preventDefault(){},isMainFrame:marker},'https://evil.invalid')});assert.equal((await f.host.observe(input)).reason,'navigation_blocked');assert.equal(f.recorded.executions.length,0);f.host.dispose();}
 const conflict=fixture({load:async win=>win.webContents.emit('will-redirect',{preventDefault(){},isMainFrame:true},'https://evil.invalid',false,false)});assert.equal((await conflict.host.observe(input)).reason,'navigation_blocked');conflict.host.dispose();
});
