'use strict';
const {shoppingRankFailureReason}=require('./shopping-rank-collector.cjs');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
function installShoppingRankBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,profiles,collector,publisher,collectorId='desktop-isolated-pc-v1',onObservation,now=Date.now,loadMapper=async()=>import('./shopping-rank-observation.mjs')}={}){
 if(!enabled)return()=>{};if(typeof ipcMain?.handle!=='function'||![getSession,subscribeSession,profiles,now,loadMapper].every(x=>typeof x==='function')||onObservation!==undefined&&typeof onObservation!=='function'||!['desktop-isolated-pc-v1','chrome-existing-pc-v1'].includes(collectorId))throw Error('invalid_configuration');
 let active=true,epoch=0,pending=false;const off=subscribeSession(()=>{epoch++;});
 const sender=e=>active&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
 ipcMain.handle('shopping-rank:observe',async(e,input,...rest)=>{
  const fail=reason=>({status:'unavailable',reason});const fields=['connectionId','campaignId','groupId','productId','profileId'];
  if(rest.length||!sender(e)||pending||!input||Object.keys(input).length!==fields.length||!fields.every(k=>Object.hasOwn(input,k))||!uuid(input.connectionId)||!uuid(input.profileId)||!id(input.campaignId,'cmp')||!id(input.groupId,'grp')||!id(input.productId,'nad'))return fail('invalid_input');
  if(typeof collector?.observe!=='function'||typeof collector?.ownsSnapshot!=='function')return fail('collector_disabled');
  input=structuredClone(input);const ticket=epoch;pending=true;
  try{
   const before=await getSession();if(!sender(e)||ticket!==epoch||!uuid(before?.actorId)||!uuid(before.sessionId))return fail('session_unavailable');
   const session={...before},scope={connectionId:input.connectionId,campaignId:input.campaignId,groupId:input.groupId,productId:input.productId};
   const read=await profiles(e,{action:'read',...scope,profileId:input.profileId});
   if(!sender(e)||ticket!==epoch||read?.status!=='ready'||read.actorId!==session.actorId||read.sessionId!==session.sessionId||!Object.entries(scope).every(([k,v])=>read[k]===v)||read.item?.id!==input.profileId)return fail('profile_unavailable');
   const p=read.item;if(typeof p.representativeKeyword!=='string'||!p.representativeKeyword.trim())return fail('keyword_required');
   if(p.searchSurface!=='shopping'||!['pc','both'].includes(p.device))return fail('unsupported_context');
   let challenge=null,publication={status:'not_published',reason:'source_disabled'};
   if(typeof publisher?.issue==='function'&&typeof publisher?.ingest==='function'){
    try{const issued=await publisher.issue({scope,profile:p});if(issued?.ok===true&&issued.challenge)challenge=issued.challenge;else publication={status:'not_published',reason:typeof issued?.reason==='string'&&/^[a-z_]{1,60}$/.test(issued.reason)?issued.reason:'source_unavailable'};}catch{publication={status:'not_published',reason:'source_unavailable'};}
    const authorized=await getSession();if(!sender(e)||ticket!==epoch||authorized?.actorId!==session.actorId||authorized?.sessionId!==session.sessionId||authorized?.token!==session.token)return fail('context_changed');
   }
   const snapshot=await collector.observe({keyword:p.representativeKeyword,device:'PC',surface:'SHOPPING_SEARCH'});
   if(!collector.ownsSnapshot(snapshot))return fail(shoppingRankFailureReason(snapshot));
   const current=await profiles(e,{action:'read',...scope,profileId:input.profileId});
   const after=await getSession();if(!sender(e)||ticket!==epoch||after?.actorId!==session.actorId||after?.sessionId!==session.sessionId||after?.token!==session.token||current?.status!=='ready'||current.actorId!==session.actorId||current.sessionId!==session.sessionId||!Object.entries(scope).every(([k,v])=>current[k]===v)||current.item?.id!==p.id||current.item.revision!==p.revision||current.item.representativeKeyword!==p.representativeKeyword)return fail('context_changed');
   const {bindShoppingAdRankObservation}=await loadMapper();const result=bindShoppingAdRankObservation({capture:snapshot,expected:{...scope,keyword:p.representativeKeyword,device:'PC',surface:'SHOPPING_SEARCH'},collectorId,nowMs:now()});
   if(!sender(e)||ticket!==epoch||result?.ok!==true)return fail('capture_unavailable');
   if(challenge){
    try{const saved=await publisher.ingest({challenge,capture:snapshot});publication=saved?.ok===true&&saved.status==='published'?{status:'published'}:{status:'not_published',reason:typeof saved?.reason==='string'&&/^[a-z_]{1,60}$/.test(saved.reason)?saved.reason:'source_unavailable'};}catch{publication={status:'not_published',reason:'write_result_unknown'};}
    const latest=await profiles(e,{action:'read',...scope,profileId:input.profileId}),auth=await getSession();if(!sender(e)||ticket!==epoch||auth?.actorId!==session.actorId||auth?.sessionId!==session.sessionId||auth?.token!==session.token||latest?.status!=='ready'||latest.actorId!==session.actorId||latest.sessionId!==session.sessionId||!Object.entries(scope).every(([k,v])=>latest[k]===v)||latest.item?.id!==p.id||latest.item.revision!==p.revision||latest.item.representativeKeyword!==p.representativeKeyword)return fail('context_changed');
    if(publication.status==='published'&&onObservation){try{await onObservation({session:{...auth},scope:{...scope},profile:structuredClone(latest.item),capture:snapshot,published:true});}catch{}const final=await getSession();if(!sender(e)||ticket!==epoch||final?.actorId!==session.actorId||final?.sessionId!==session.sessionId||final?.token!==session.token)return fail('context_changed');}
   }
   return {status:'ready',actorId:session.actorId,sessionId:session.sessionId,...scope,profileId:p.id,profileRevision:p.revision,observation:result.observation,publication,execution:'disabled'};
  }catch{return fail('capture_unavailable');}finally{pending=false;}
 });
 return()=>{active=false;epoch++;off?.();ipcMain.removeHandler('shopping-rank:observe');};
}
module.exports={installShoppingRankBridge};
