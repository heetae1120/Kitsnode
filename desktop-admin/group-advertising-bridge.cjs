'use strict';
const {createHash}=require('node:crypto');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const sessionOK=(s,time)=>uuid(s?.actorId)&&uuid(s.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token)&&Number.isSafeInteger(s.expiresAtMs)&&Number.isSafeInteger(time)&&s.expiresAtMs>time;
const sessionStamp=s=>`${s.actorId}:${s.sessionId}:${s.expiresAtMs}:${createHash('sha256').update(s.token).digest('hex')}`;
const scopeKeys=['connectionId','campaignId','groupId','productId'];
const resultKeys=['ok','status',...scopeKeys,'groupEnabled','groupStatus','campaignEnabled','campaignStatus','adEnabled','adStatus','servingEligible','automationRunning','inFlight','fetchedAtMs','fingerprint','writeEnabled'];
const reasons=new Set(['disabled','writes_disabled','version_conflict','write_not_authorized','automation_running','automation_stop_required','in_flight','group_running','group_unresolved','group_running_or_unverified','write_result_unknown','provider_unavailable','authorization_changed','state_changed','operation_already_recorded','journal_unavailable','pre_send_failed','target_unverified','cancelled']);
const status=x=>x===null||typeof x==='string'&&/^[A-Z_]{1,80}$/.test(x);

/** Main-process only. The renderer requests an intent, never supplies the
 * expected provider state, credentials or fingerprint. Every write consumes a
 * fresh read proof and is never automatically retried after timeout. */
function installGroupAdvertisingBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now,timeoutMs=45000,onApplied}={}){
 if(enabled!==true)return()=>{};
 if(![getSession,subscribeSession,transport,now].every(f=>typeof f==='function')||typeof ipcMain?.handle!=='function'||typeof ipcMain?.removeHandler!=='function'||!webContents||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>45000||onApplied!==undefined&&typeof onApplied!=='function')throw Error('invalid_configuration');
 for(const origin of [serverOrigin,requestOrigin]){const u=new URL(origin);if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password)throw Error('invalid_configuration');}
 let active=true,epoch=0;const proofs=new Map(),pending=new Set(),controllers=new Set();
 const reset=()=>{epoch++;proofs.clear();for(const controller of controllers)controller.abort();};
 const unsubscribe=subscribeSession(reset);if(typeof unsubscribe!=='function')throw Error('invalid_configuration');
 const sender=e=>active&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
 const handler=async(e,submitted,...extra)=>{
  const fail=(reason='unavailable')=>({status:'unavailable',reason});
  if(!sender(e)||extra.length||!['read','update'].includes(submitted?.action)||!(exact(submitted,submitted.action==='read'?['action',...scopeKeys]:['action',...scopeKeys,'operationId','enabled'])||submitted.action==='update'&&submitted.target==='ad'&&exact(submitted,['action',...scopeKeys,'operationId','enabled','target']))||!uuid(submitted.connectionId)||!id(submitted.campaignId,'cmp')||!id(submitted.groupId,'grp')||!id(submitted.productId,'nad')||submitted.action==='update'&&(!uuid(submitted.operationId)||typeof submitted.enabled!=='boolean'))return fail();
  let input;try{input=structuredClone(submitted);}catch{return fail();}
  const key=`${input.connectionId}:${input.campaignId}:${input.groupId}`,write=input.action==='update',ticket=epoch;
  if(pending.has(key))return fail('busy');pending.add(key);
  if(!write)proofs.delete(key);
  const controller=new AbortController();controllers.add(controller);let timer;
  try{
   const task=(async()=>{
    const current=await getSession();if(!sender(e)||ticket!==epoch||!sessionOK(current,now())||controller.signal.aborted)return fail();
    const session={...current},stamp=sessionStamp(session),proof=proofs.get(key);
    if(write){
     proofs.delete(key);if(!proof||proof.productId!==input.productId||proof.stamp!==stamp||now()<proof.at||now()-proof.at>45000)return fail('reload_required');
     if(!proof.writeEnabled)return fail('writes_disabled');if(proof.automationRunning||proof.inFlight)return fail(proof.inFlight?'in_flight':'automation_running');
     if(proof[input.target==='ad'?'adEnabled':'groupEnabled']===input.enabled)return fail('unchanged');
    }
    const body={...input,...(write?{expectedEnabled:proof[input.target==='ad'?'adEnabled':'groupEnabled'],expectedFingerprint:proof.fingerprint}:{})};
    const response=await transport(serverOrigin+'/api/autobid-group-advertising',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${session.token}`,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error',credentials:'omit',cache:'no-store',signal:controller.signal});
    const reader=response.body?.getReader();if(!reader)return fail();let size=0;const chunks=[];
    try{for(;;){const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>16384)throw Error('response_too_large');chunks.push(item.value);}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))),after=await getSession();
    if(!sender(e)||ticket!==epoch||controller.signal.aborted||!sessionOK(after,now())||sessionStamp(after)!==stamp)return fail();
    if(response.status!==200||data.ok!==true){proofs.delete(key);return fail(reasons.has(data.reason)?data.reason:'unavailable');}
    if(!exact(data,write?[...resultKeys,'operationId','changed']:resultKeys)||data.status!==(write?'observed_applied':'observed')||scopeKeys.some(k=>data[k]!==input[k])||write&&(data.operationId!==input.operationId||typeof data.changed!=='boolean')||!['groupEnabled','campaignEnabled','adEnabled','automationRunning','inFlight','writeEnabled'].every(k=>typeof data[k]==='boolean')||!['groupStatus','campaignStatus','adStatus'].every(k=>status(data[k]))||![true,false,null].includes(data.servingEligible)||!Number.isSafeInteger(data.fetchedAtMs)||data.fetchedAtMs<0||data.fetchedAtMs>now()+1000||now()-data.fetchedAtMs>45000||typeof data.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(data.fingerprint))return fail();
    if(data.servingEligible===true&&(!data.groupEnabled||!data.campaignEnabled||!data.adEnabled||['groupStatus','campaignStatus','adStatus'].some(k=>data[k]!=='ELIGIBLE')))return fail('verification_failed');
    if(write&&(data[input.target==='ad'?'adEnabled':'groupEnabled']!==input.enabled||data.campaignEnabled!==proof.campaignEnabled||data[input.target==='ad'?'groupEnabled':'adEnabled']!==proof[input.target==='ad'?'groupEnabled':'adEnabled']))return fail('verification_failed');
    if(!write)proofs.set(key,{stamp,productId:input.productId,groupEnabled:data.groupEnabled,adEnabled:data.adEnabled,campaignEnabled:data.campaignEnabled,fingerprint:data.fingerprint,at:now(),writeEnabled:data.writeEnabled,automationRunning:data.automationRunning,inFlight:data.inFlight});
    const view=Object.fromEntries(['groupEnabled','groupStatus','campaignEnabled','campaignStatus','adEnabled','adStatus','servingEligible','automationRunning','inFlight','fetchedAtMs','writeEnabled'].map(k=>[k,data[k]]));
    const ready={status:'ready',actorId:session.actorId,sessionId:session.sessionId,...Object.fromEntries(scopeKeys.map(k=>[k,input[k]])),...view,applied:write};
    // Bookkeeping cannot turn a confirmed provider switch into a failed or
    // retriable mutation. Keep the callback and session strictly in main.
    if(write&&data.changed===true&&onApplied)try{Promise.resolve(onApplied({session:{...session},input:{...input},response:{...ready}})).catch(()=>{});}catch{}
    return ready;
   })();
   const expired=new Promise(resolve=>{timer=setTimeout(()=>{proofs.delete(key);resolve(fail(write?'write_result_unknown':'timeout'));controller.abort();},timeoutMs);controller.signal.addEventListener('abort',()=>resolve(fail(write?'write_result_unknown':'unavailable')),{once:true});});
   return await Promise.race([task,expired]);
  }catch{proofs.delete(key);return fail(write?'write_result_unknown':'unavailable');}
  finally{clearTimeout(timer);controller.abort();controllers.delete(controller);pending.delete(key);}
 };
 try{ipcMain.handle('group-advertising:request',handler);}catch(error){unsubscribe();throw error;}
 return()=>{active=false;reset();unsubscribe();ipcMain.removeHandler('group-advertising:request');};
}
module.exports={installGroupAdvertisingBridge};
