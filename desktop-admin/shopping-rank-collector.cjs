'use strict';
const {randomUUID}=require('node:crypto');

const SOURCE='naver_shopping_dom_shp_v1',WORLD_ID=1001;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const whole=(x,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const keyword=x=>typeof x==='string'&&x===x.trim().normalize('NFC')&&x.length>0&&x.length<=100&&!/[\u0000-\u001f\u007f]/u.test(x);
const unavailable=reason=>Object.freeze({ok:false,status:'unavailable',reason});
const pageReasons=new Set(['unsupported_context','keyword_mismatch','unsupported_page','unsupported_filters','unsupported_device','access_restricted','too_many_markers','inconsistent_ad_markers','visibility_unverified','missing_slot_metadata','missing_ad_metadata','invalid_ad_metadata','conflicting_ad_identity','conflicting_ad_rank','no_verified_ad_markers']);
const shoppingRankCollectorReasons=Object.freeze([...pageReasons,'disabled','busy','disposed','collector_unavailable','timeout','isolation_unavailable','navigation_blocked','download_blocked','authentication_required','certificate_error','renderer_unavailable','window_closed','clock_unavailable','invalid_snapshot','collection_unavailable']);
const collectorReasonSet=new Set(shoppingRankCollectorReasons);
const shoppingRankFailureReason=value=>exact(value,['ok','status','reason'])&&value.ok===false&&value.status==='unavailable'&&collectorReasonSet.has(value.reason)?value.reason:'capture_unavailable';
const snapshotKeys=['ok','status','sourceContract','keyword','device','surface','page','observedAtMs','coverage','complete','searchedThroughRank','ads'];

function sanitizeShoppingRankSnapshot(value,expectedKeyword,observedAtMs){
 if(!keyword(expectedKeyword)||!whole(observedAtMs,0,8640000000000000))return null;
 if(!exact(value,snapshotKeys)||value.ok!==true||value.status!=='observed'||value.sourceContract!==SOURCE||value.keyword!==expectedKeyword||value.device!=='PC'||value.surface!=='SHOPPING_SEARCH'||value.page!==1||!whole(value.observedAtMs)||value.coverage!=='rendered_dom_only'||value.complete!==false||!whole(value.searchedThroughRank,0,100)||!Array.isArray(value.ads)||value.ads.length<1||value.ads.length>100)return null;
 const ids=new Set(),ranks=new Set(),ads=[];
 for(const row of value.ads){
  if(!exact(row,['adId','rank','slotRank','shoppingProductId'])||typeof row.adId!=='string'||!/^nad-[A-Za-z0-9-]{1,100}$/.test(row.adId)||!whole(row.rank,1,100)||!whole(row.slotRank,1,10000)||typeof row.shoppingProductId!=='string'||!/^[1-9][0-9]{0,19}$/.test(row.shoppingProductId)||ids.has(row.adId)||ranks.has(row.rank))return null;
  ids.add(row.adId);ranks.add(row.rank);ads.push(Object.freeze({adId:row.adId,rank:row.rank,slotRank:row.slotRank,shoppingProductId:row.shoppingProductId}));
 }
 let prefix=0;while(ranks.has(prefix+1))prefix++;if(prefix!==value.searchedThroughRank)return null;
 ads.sort((a,b)=>a.rank-b.rank);
 return Object.freeze({ok:true,status:'observed',sourceContract:SOURCE,keyword:expectedKeyword,device:'PC',surface:'SHOPPING_SEARCH',page:1,observedAtMs,coverage:'rendered_dom_only',complete:false,searchedThroughRank:prefix,ads:Object.freeze(ads)});
}

function searchUrl(value){const url=new URL('https://search.shopping.naver.com/search/all');url.searchParams.set('query',value);return url.href;}
function allowedResource(details,target){
 let url;try{url=new URL(details.url);}catch{return false;}
 if(url.protocol!=='https:'||url.username||url.password||url.port&&url.port!=='443'||!['GET','HEAD'].includes(details.method))return false;
 if(details.resourceType==='mainFrame')return details.method==='GET'&&url.href===target;
 if(details.resourceType==='subFrame')return false;
 return ['naver.com','pstatic.net','naver.net'].some(host=>url.hostname===host||url.hostname.endsWith('.'+host));
}
const defaultLoadPageCollector=async()=>{const module=await import('./shopping-rank-page.mjs');return module.collectShoppingAdRankDocument;};

/** Host-only, public PC shopping first-page observation. No renderer IPC, saved
 * cookies, browser extensions, credentials, ad clicks or bid writes are used.
 * A snapshot is NOT group attribution; callers must map its native ad ID to a
 * freshly authenticated provider binding before proposing any bid change. */
function createShoppingRankCollector({enabled=false,BrowserWindow,session,collectPage,loadPageCollector=defaultLoadPageCollector,now=Date.now,timeoutMs=30000}={}){
 if(enabled!==true)return Object.freeze({observe:async()=>unavailable('disabled'),ownsSnapshot:()=>false,dispose(){}});
 if(typeof BrowserWindow!=='function'||typeof session?.fromPartition!=='function'||typeof now!=='function'||typeof loadPageCollector!=='function'||collectPage!==undefined&&typeof collectPage!=='function'||!whole(timeoutMs,1,30000))throw TypeError('invalid_configuration');
 const issued=new WeakSet();let busy=false,disposed=false,cancelActive=null;
 async function observe(input){
  if(disposed)return unavailable('disposed');
  if(!exact(input,['keyword','device','surface'])||!keyword(input.keyword)||input.device!=='PC'||input.surface!=='SHOPPING_SEARCH')return unavailable('unsupported_context');
  if(busy)return unavailable('busy');busy=true;
  input=Object.freeze({...input});let startedAtMs;try{startedAtMs=now();}catch{busy=false;return unavailable('clock_unavailable');}if(!whole(startedAtMs,0,8640000000000000)){busy=false;return unavailable('clock_unavailable');}
  let win=null,ses=null,timer=null,settled=false,reason=null,downloadHandler=null,rejectFailure;
  const failure=new Promise((_,reject)=>{rejectFailure=reject;});void failure.catch(()=>{});
  const close=()=>{try{if(win&&!win.isDestroyed())win.destroy();}catch{}};
  const abort=why=>{if(settled||reason)return;reason=why;rejectFailure(Error(why));close();};cancelActive=abort;
  const bound=promise=>Promise.race([Promise.resolve(promise),failure]);
  timer=setTimeout(()=>abort('timeout'),timeoutMs);
  const target=searchUrl(input.keyword);
  try{
   const pageCollector=collectPage??await bound(loadPageCollector());
   if(typeof pageCollector!=='function'||pageCollector.toString().includes('[native code]')||pageCollector.toString().length>100000)throw Error('collector_unavailable');
   if(disposed)throw Error('disposed');
   const partition=`kitsnode-shopping-rank-${randomUUID()}`;ses=session.fromPartition(partition,{cache:false});
   if(!ses||ses===session.defaultSession||!['setPermissionRequestHandler','setPermissionCheckHandler','on','removeListener'].every(k=>typeof ses[k]==='function')||typeof ses.webRequest?.onBeforeRequest!=='function')throw Error('isolation_unavailable');
   ses.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));ses.setPermissionCheckHandler(()=>false);ses.setDevicePermissionHandler?.(()=>false);
   downloadHandler=(event,item)=>{event.preventDefault();item?.cancel?.();abort('download_blocked');};ses.on('will-download',downloadHandler);
   ses.webRequest.onBeforeRequest((details,callback)=>{const allowed=allowedResource(details,target);callback({cancel:!allowed});if(!allowed&&details.resourceType==='mainFrame')abort('navigation_blocked');});
   win=new BrowserWindow({width:1365,height:1000,useContentSize:true,show:false,skipTaskbar:true,autoHideMenuBar:true,webPreferences:{session:ses,nodeIntegration:false,nodeIntegrationInWorker:false,nodeIntegrationInSubFrames:false,contextIsolation:true,sandbox:true,webSecurity:true,allowRunningInsecureContent:false,webviewTag:false,plugins:false,devTools:false,spellcheck:false,backgroundThrottling:false,disableDialogs:true,navigateOnDragDrop:false,safeDialogs:true}});
   const contents=win.webContents;
   if(!contents||contents.session!==ses||!['setWindowOpenHandler','on','getURL','setUserAgent','executeJavaScriptInIsolatedWorld','isDestroyed'].every(k=>typeof contents[k]==='function')||typeof win.on!=='function'||typeof win.loadURL!=='function'||typeof win.destroy!=='function'||typeof win.isDestroyed!=='function')throw Error('isolation_unavailable');
   const chromium=/^\d+\.\d+\.\d+\.\d+$/.test(process.versions.chrome??'')?process.versions.chrome:'140.0.0.0';
   contents.setUserAgent(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromium} Safari/537.36`);
   contents.setWindowOpenHandler(()=>({action:'deny'}));
   for(const event of ['will-navigate','will-frame-navigate','will-redirect','will-attach-webview'])contents.on(event,(e,_url,_inPlace,isMainFrame)=>{
    e.preventDefault();
    // A blocked child-frame request is not a top-level navigation. Keep every
    // navigation blocked; unknown or conflicting frame attribution fails closed.
    const verifiedChild=e?.isMainFrame===false&&isMainFrame!==true||isMainFrame===false&&e?.isMainFrame!==true;
    if(event!=='will-attach-webview'&&!verifiedChild)abort('navigation_blocked');
   });
   for(const event of ['did-start-navigation','did-navigate','did-navigate-in-page'])contents.on(event,(details,url,_inPlace,isMainFrame)=>{const current=typeof details?.url==='string'?details.url:url;const main=(details?.isMainFrame??isMainFrame)!==false;if(main&&current!==target)abort('navigation_blocked');});
   contents.on('login',(event,_request,_authInfo,callback)=>{event.preventDefault();callback();abort('authentication_required');});
   contents.on('certificate-error',(event,_url,_error,_certificate,callback)=>{event.preventDefault();callback(false);abort('certificate_error');});
   contents.on('render-process-gone',()=>abort('renderer_unavailable'));win.on('unresponsive',()=>abort('renderer_unavailable'));win.on('closed',()=>abort('window_closed'));
   await bound(win.loadURL(target));
   if(contents.isDestroyed()||contents.getURL()!==target)throw Error('navigation_blocked');
   const options={expectedKeyword:input.keyword,expectedDevice:'PC',expectedSurface:'SHOPPING_SEARCH'};
   const code=`(${pageCollector.toString()})(${JSON.stringify(options)})`;
   const output=await bound(contents.executeJavaScriptInIsolatedWorld(WORLD_ID,[{code}],false));
   if(contents.isDestroyed()||contents.getURL()!==target)throw Error('navigation_blocked');
   if(exact(output,['ok','status','reason'])&&output.ok===false&&output.status==='unavailable'&&pageReasons.has(output.reason))throw Error(output.reason);
   const observedAtMs=now();if(!whole(observedAtMs,startedAtMs,8640000000000000))throw Error('clock_unavailable');
   const snapshot=sanitizeShoppingRankSnapshot(output,input.keyword,observedAtMs);if(!snapshot)throw Error('invalid_snapshot');
   issued.add(snapshot);settled=true;return snapshot;
  }catch(error){settled=true;const known=new Set([...pageReasons,'collector_unavailable','disposed','timeout','isolation_unavailable','navigation_blocked','download_blocked','authentication_required','certificate_error','renderer_unavailable','window_closed','clock_unavailable','invalid_snapshot']);return unavailable(reason??(known.has(error?.message)?error.message:'collection_unavailable'));}
  finally{settled=true;if(timer)clearTimeout(timer);close();if(ses){if(downloadHandler)ses.removeListener('will-download',downloadHandler);try{ses.webRequest.onBeforeRequest(null);}catch{}for(const method of ['closeAllConnections','clearStorageData','clearCache'])try{void Promise.resolve(ses[method]?.()).catch(()=>{});}catch{}}cancelActive=null;busy=false;}
 }
 return Object.freeze({observe,ownsSnapshot:snapshot=>!!snapshot&&typeof snapshot==='object'&&issued.has(snapshot),dispose(){disposed=true;cancelActive?.('disposed');}});
}
module.exports={createShoppingRankCollector,sanitizeShoppingRankSnapshot,shoppingRankCollectorReasons,shoppingRankFailureReason};
