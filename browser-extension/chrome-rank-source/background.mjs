import {createChromeRankSourceController} from './source-controller.mjs';
export const RECONNECT_ALARM='kitsnode-rank-reconnect-v1';
export const RECONNECT_KEY='rankAutoReconnectEnabled';

// Only the user's connection preference is stored. No keyword, account, nonce,
// credentials or browsing history. Alarms survive MV3 worker timer eviction.
export function installChromeRankBackground({chrome,createController=createChromeRankSourceController}={}){
 let writes=Promise.resolve(),jobs=Promise.resolve(),disposed=false;
 const persist=enabled=>{
  writes=writes.catch(()=>{}).then(async()=>{
   await chrome.storage.local.set({[RECONNECT_KEY]:enabled});
   if(enabled)await chrome.alarms.create(RECONNECT_ALARM,{periodInMinutes:1});
   else await chrome.alarms.clear(RECONNECT_ALARM);
  });return writes;
 };
 const source=createController({chrome,onIntentChange:persist});
 const restore=async()=>{
  await writes;
  const value=await chrome.storage.local.get(RECONNECT_KEY);
  if(disposed)return;
  if(value[RECONNECT_KEY]===true){
   if(!await chrome.alarms.get(RECONNECT_ALARM))await chrome.alarms.create(RECONNECT_ALARM,{periodInMinutes:1});
   source.start();
  }else await chrome.alarms.clear(RECONNECT_ALARM);
 };
 const enqueue=fn=>{jobs=jobs.catch(()=>{}).then(()=>disposed?undefined:fn());jobs.catch(()=>{});return jobs;};
 const clicked=()=>{void enqueue(async()=>{await source.toggle();await writes;});};
 const alarm=value=>{if(value?.name===RECONNECT_ALARM)void enqueue(restore);};
 const startup=()=>{void enqueue(restore);};
 chrome.action.onClicked.addListener(clicked);
 chrome.alarms.onAlarm.addListener(alarm);
 chrome.runtime.onStartup.addListener(startup);
 chrome.runtime.onInstalled.addListener(startup);
 const ready=enqueue(restore);
 return {source,ready,settled:async()=>{await jobs;await writes;},dispose:async()=>{disposed=true;chrome.action.onClicked.removeListener(clicked);chrome.alarms.onAlarm.removeListener(alarm);chrome.runtime.onStartup.removeListener(startup);chrome.runtime.onInstalled.removeListener(startup);await jobs.catch(()=>{});await source.dispose();await writes.catch(()=>{});}};
}
if(globalThis.chrome?.runtime?.id)installChromeRankBackground({chrome:globalThis.chrome});
