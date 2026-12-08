import {collectShoppingAdRankDocument} from './ad-rank-page.mjs';
export const EXTENSION_ID='mlanpbefbjjgmidbfecpppaoehmhacmd';
export const NATIVE_HOST='com.kitsnode.chrome_rank_source';
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
// InjectionResult.documentId is Chromium's nonempty UnguessableToken string,
// not an RFC UUID: base::Token::ToString() emits 32 uppercase hex characters.
const documentId=x=>typeof x==='string'&&/^[0-9A-F]{32}$/.test(x)&&!/^0{32}$/.test(x);
const key=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x);
const keyword=x=>typeof x==='string'&&x===x.trim().normalize('NFC')&&x.length>0&&x.length<=100&&!/[\u0000-\u001f\u007f]/.test(x);
const requestOK=x=>exact(x,['v','type','requestId','requestNonce','keyword','device','surface','timeoutMs'])&&x.v===1&&x.type==='observe'&&uuid(x.requestId)&&key(x.requestNonce)&&keyword(x.keyword)&&x.device==='PC'&&x.surface==='SHOPPING_SEARCH'&&Number.isInteger(x.timeoutMs)&&x.timeoutMs>=1&&x.timeoutMs<=25000;
const pageReasons=new Set(['unsupported_context','keyword_mismatch','unsupported_page','unsupported_filters','unsupported_device','access_restricted','too_many_markers','inconsistent_ad_markers','visibility_unverified','missing_slot_metadata','missing_ad_metadata','invalid_ad_metadata','conflicting_ad_identity','conflicting_ad_rank','no_verified_ad_markers']);
const fail=reason=>({ok:false,status:'unavailable',reason});
const target=word=>{const u=new URL('https://search.shopping.naver.com/search/all');u.searchParams.set('query',word);return u.href;};
/** No tab enumeration, content message listener, page-world bridge, fetch,
 * cookie/storage API or arbitrary URL exists here. Only our own tab ID is used. */
export function createChromeRankSourceController({chrome,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),collectPage=collectShoppingAdRankDocument}={}){
 if(!chrome?.runtime?.connectNative||!chrome?.tabs?.create||!chrome?.tabs?.get||!chrome?.tabs?.update||!chrome?.tabs?.remove||!chrome?.scripting?.executeScript||typeof collectPage!=='function')throw Error('invalid_configuration');
 let port=null,managedTabId=null,active=false,ready=false,pending=false,generation=0,navigationEpoch=0,currentRequest=null;const used=new Set();
 const badge=value=>{try{Promise.resolve(chrome.action?.setBadgeText({text:value})).catch(()=>{});}catch{}};
 async function stop(){active=false;ready=false;pending=false;currentRequest=null;generation++;const p=port;port=null;try{p?.disconnect();}catch{}const tab=managedTabId;managedTabId=null;if(tab!==null)try{await chrome.tabs.remove(tab);}catch{}badge('');}
 async function collect(request,ticket){
  const url=target(request.keyword),began=now();if(!Number.isSafeInteger(began)||began<0)return fail('clock_unavailable');let previous=began;
  const current=()=>active&&port&&ready&&ticket===generation;
  try{
   if(managedTabId===null){const tab=await chrome.tabs.create({url,active:false});if(!Number.isInteger(tab?.id)||tab.id<0)return fail('window_closed');if(!current()){try{await chrome.tabs.remove(tab.id);}catch{}return fail('disposed');}managedTabId=tab.id;}
   else await chrome.tabs.update(managedTabId,{url,active:false});
   while(current()){
    const t=now();if(!Number.isSafeInteger(t)||t<previous)return fail('clock_unavailable');previous=t;if(t-began>=request.timeoutMs)return fail('timeout');
    const id=managedTabId;if(id===null)return fail('window_closed');const tab=await chrome.tabs.get(id);if(!current()||managedTabId!==id)return fail('disposed');if(tab?.id!==id||tab.pendingUrl&&tab.pendingUrl!==url||tab.status==='loading'&&tab.url!==url&&tab.pendingUrl!==url)return fail('navigation_blocked');
    if(tab.status==='complete'){
     if(tab.url!==url)return fail('navigation_blocked');const documentEpoch=navigationEpoch;
     const rows=await chrome.scripting.executeScript({target:{tabId:id},world:'ISOLATED',func:collectPage,args:[{expectedKeyword:request.keyword,expectedDevice:'PC',expectedSurface:'SHOPPING_SEARCH'}]});
     if(!current()||managedTabId!==id)return fail('disposed');const after=await chrome.tabs.get(id);if(after?.url!==url||after?.status!=='complete'||after?.pendingUrl&&after.pendingUrl!==url||navigationEpoch!==documentEpoch)return fail('navigation_blocked');
     if(!Array.isArray(rows)||rows.length!==1||rows[0].frameId!==0||!documentId(rows[0].documentId)||!rows[0].result)return fail('invalid_snapshot');
     const identity=await chrome.scripting.executeScript({target:{tabId:id},world:'ISOLATED',func:function readChromeRankDocumentIdentity(){return {href:location.href};},args:[]});
     if(!current()||managedTabId!==id||navigationEpoch!==documentEpoch)return fail('navigation_blocked');
     if(!Array.isArray(identity)||identity.length!==1||identity[0].frameId!==0||identity[0].documentId!==rows[0].documentId||!exact(identity[0].result,['href'])||identity[0].result.href!==url)return fail('navigation_blocked');const result=rows[0].result;
     if(result.ok===true)return result;
     if(!exact(result,['ok','status','reason'])||result.ok!==false||result.status!=='unavailable'||!pageReasons.has(result.reason))return fail('invalid_snapshot');
     // Bounded DOM-only readiness wait; never repeat navigation or bypass a
     // restriction. An access restriction is returned immediately unchanged.
     if(result.reason!=='no_verified_ad_markers')return result;
    }
    await sleep(Math.min(200,Math.max(1,request.timeoutMs-(now()-began))));
   }
   return fail('disposed');
  }catch{return fail(managedTabId===null?'window_closed':'collection_unavailable');}
 }
 async function receive(message,p){
  if(p!==port||!active)return;
  if(!ready){if(!exact(message,['v','type'])||message.v!==1||message.type!=='ready')return stop();ready=true;badge('ON');return;}
  if(!requestOK(message)||pending||used.has(message.requestId))return stop();used.add(message.requestId);if(used.size>1000)used.delete(used.values().next().value);pending=true;currentRequest=message;const ticket=generation;
  try{const result=await collect(message,ticket);if(active&&p===port&&ticket===generation)p.postMessage({v:1,type:'observation',requestId:message.requestId,requestNonce:message.requestNonce,keyword:message.keyword,device:'PC',surface:'SHOPPING_SEARCH',result});}catch{await stop();}finally{if(currentRequest===message){pending=false;currentRequest=null;}}
 }
 function start(){if(active)return true;if(chrome.runtime.id!==EXTENSION_ID)return false;active=true;generation++;used.clear();try{const p=chrome.runtime.connectNative(NATIVE_HOST);port=p;p.onMessage.addListener(m=>{void receive(m,p);});p.onDisconnect.addListener(()=>{if(port===p){void chrome.runtime.lastError;void stop();}});badge('…');return true;}catch{void stop();return false;}}
 const removed=id=>{if(id===managedTabId){managedTabId=null;void stop();}};
 const updated=(id,change)=>{if(id!==managedTabId)return;if(change?.status==='loading'||typeof change?.url==='string')navigationEpoch++;if(!currentRequest||typeof change?.url!=='string')return;if(change.url!==target(currentRequest.keyword))void stop();};
 chrome.tabs.onRemoved?.addListener(removed);chrome.tabs.onUpdated?.addListener(updated);
 return Object.freeze({start,stop,toggle:()=>active?stop():start(),status:()=>({active,ready,pending,hasManagedTab:managedTabId!==null}),dispose:async()=>{chrome.tabs.onRemoved?.removeListener(removed);chrome.tabs.onUpdated?.removeListener(updated);await stop();}});
}
