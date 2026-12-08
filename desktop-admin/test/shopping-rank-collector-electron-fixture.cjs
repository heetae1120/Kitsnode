'use strict';
// Dedicated test process: never installs the desktop runtime or reads its data.
const {app,BrowserWindow,session}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createShoppingRankCollector}=require('../shopping-rank-collector.cjs');
const root=process.env.KITS_SYNTHETIC_COLLECTOR_DIRECTORY;
if(!root||!path.isAbsolute(root))throw Error('synthetic_directory_required');
app.setPath('userData',path.join(root,'user-data'));app.setPath('sessionData',path.join(root,'session-data'));app.setPath('crashDumps',path.join(root,'crash-dumps'));
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-sync');
app.on('window-all-closed',()=>{});
const input={keyword:'합성 수집 경계',device:'PC',surface:'SHOPPING_SEARCH'};
const target=new URL('https://search.shopping.naver.com/search/all');target.searchParams.set('query',input.keyword);
const marker=`<a href="https://search.shopping.naver.com/never-click" data-shp-contents-id="nad-synthetic" data-shp-area-id="title" data-shp-contents-type="SA_prod" data-shp-contents-grp="ad" data-shp-inventory="lst*A" data-shp-contents-rank="1" data-shp-contents-dtl='[{"key":"ad_expose_order","value":"1"},{"key":"nv_mid","value":"12345"}]' style="display:block;width:200px;height:60px">합성 광고</a>`;
const html=mode=>`<!doctype html><html><head><meta charset="utf-8"></head><body>${marker}<script>window.__syntheticPageGlobal='poison';window.collectShoppingAdRankDocument=()=>{throw Error('page function must not run')};</script>${mode==='main'?'<script>location.href="https://search.shopping.naver.com/blocked-main";</script>':'<iframe srcdoc="&lt;script&gt;location.href=\'https://search.shopping.naver.com/blocked-child\';&lt;/script&gt;"></iframe>'}</body></html>`;

async function scenario(mode,collectPage){
 const record={mode,requests:[],frameEvents:[],topNavigationRequests:[],windows:[],transport:'in_memory_protocol_response'};let currentSession;
 const sessionFacade={defaultSession:session.defaultSession,fromPartition(name,options){const ses=session.fromPartition(name,options);currentSession=ses;record.partitionNonPersistent=!name.startsWith('persist:');record.defaultSessionUsed=ses===session.defaultSession;
  // Every HTTP(S) request is answered in memory. No net.fetch, socket or remote
  // transport exists, and the DNS rule independently prevents real host lookup.
  for(const scheme of ['https','http'])ses.protocol.handle(scheme,request=>{record.requests.push(request.url);return new Response(request.url===target.href?html(mode):'synthetic blocked',{status:request.url===target.href?200:403,headers:{'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'none'; script-src 'unsafe-inline'; frame-src 'self' about: data: https:"}});});
  return ses;
 }};
 function Window(options){const win=new BrowserWindow(options),contents=win.webContents;record.windows.push({show:options.show,visible:win.isVisible(),preferences:contents.getLastWebPreferences()});contents.on('will-frame-navigate',event=>record.frameEvents.push({isMainFrame:event.isMainFrame,url:event.url}));for(const name of ['will-navigate','did-start-navigation'])contents.on(name,(event,url)=>record.topNavigationRequests.push(event.url??url));return win;}
 const collector=createShoppingRankCollector({enabled:true,BrowserWindow:Window,session:sessionFacade,...(collectPage?{collectPage}:{}),timeoutMs:10000});
 try{const value=await collector.observe(input);record.result=value;record.owned=collector.ownsSnapshot(value);record.allWindowsDestroyed=BrowserWindow.getAllWindows().length===0;assert.ok(record.requests.every(url=>url===target.href),'subframes/main redirects never reach even the local protocol transport');return record;}finally{collector.dispose();for(const scheme of ['https','http'])currentSession?.protocol.unhandle(scheme);}
}

// This function is serialized, so every required value is local to its body.
function isolatedProbe({expectedKeyword}){
 if(typeof require!=='undefined'||typeof process!=='undefined'||typeof window.__syntheticPageGlobal!=='undefined')return {ok:false,status:'unavailable',reason:'access_restricted'};
 return {ok:true,status:'observed',sourceContract:'naver_shopping_dom_shp_v1',keyword:expectedKeyword,device:'PC',surface:'SHOPPING_SEARCH',page:1,observedAtMs:Date.now(),coverage:'rendered_dom_only',complete:false,searchedThroughRank:1,ads:[{adId:'nad-synthetic',rank:1,slotRank:1,shoppingProductId:'12345'}]};
}

app.whenReady().then(async()=>{
 const result={electron:process.versions.electron,chrome:process.versions.chrome,scenarios:[]};
 for(const [mode,fn] of [['child',null],['isolated',isolatedProbe],['main',null]])result.scenarios.push(await scenario(mode,fn));
 fs.writeFileSync(path.join(root,'result.json'),JSON.stringify(result));app.exit(0);
}).catch(error=>{fs.writeFileSync(path.join(root,'failure.json'),JSON.stringify({message:String(error?.message??'fixture_failed')}));app.exit(1);});
