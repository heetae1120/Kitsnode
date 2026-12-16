'use strict';
const {createHash}=require('node:crypto');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const sessionOK=(s,t)=>uuid(s?.actorId)&&uuid(s.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token)&&Number.isSafeInteger(s.expiresAtMs)&&Number.isSafeInteger(t)&&s.expiresAtMs>t;
const stamp=s=>`${s.actorId}:${s.sessionId}:${s.expiresAtMs}:${createHash('sha256').update(s.token).digest('hex')}`;
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const scopeKeys=['connectionId','campaignId'];
const fields=['ok','status',...scopeKeys,'campaignEnabled','campaignStatus','automationRunning','inFlight','fetchedAtMs','fingerprint','writeEnabled','groupCount','enabledGroupCount','enabledGroups','groupsFingerprint'];
const reasons=new Set(['disabled','writes_disabled','version_conflict','write_not_authorized','automation_stop_required','campaign_switch_unresolved','write_result_unknown','provider_unavailable','authorization_changed','scope_changed','state_changed','operation_already_recorded','journal_unavailable','pre_send_failed','cancelled','timeout']);
const validGroups=x=>Number.isSafeInteger(x.groupCount)&&x.groupCount>=0&&x.groupCount<=1000&&Number.isSafeInteger(x.enabledGroupCount)&&x.enabledGroupCount>=0&&x.enabledGroupCount<=x.groupCount&&Array.isArray(x.enabledGroups)&&x.enabledGroups.length===x.enabledGroupCount&&x.enabledGroups.every(g=>exact(g,['groupId','name'])&&id(g.groupId,'grp')&&typeof g.name==='string'&&g.name.trim().length>0&&g.name.length<=120&&!/[\u0000-\u001f\u007f]/.test(g.name))&&new Set(x.enabledGroups.map(g=>g.groupId)).size===x.enabledGroups.length;
const groupJson=x=>JSON.stringify([...x].sort((a,b)=>a.groupId.localeCompare(b.groupId)));
/** Campaign-only main bridge. Fresh proof is one-use and private; the renderer
 * supplies no expected provider state, credentials, budget, schedule or groups. */
function installCampaignAdvertisingBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now,timeoutMs=45000,stopCampaign}={}){
 if(enabled!==true)return()=>{};
 if(![getSession,subscribeSession,transport,now].every(x=>typeof x==='function')||typeof ipcMain?.handle!=='function'||typeof ipcMain?.removeHandler!=='function'||!webContents||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>45000)throw Error('invalid_configuration');
 for(const origin of [serverOrigin,requestOrigin]){const u=new URL(origin);if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password)throw Error('invalid_configuration');}
 let active=true,epoch=0;const proofs=new Map(),pending=new Set(),controllers=new Set();
 const reset=()=>{epoch++;proofs.clear();for(const c of controllers)c.abort();};
 const unsubscribe=subscribeSession(reset);if(typeof unsubscribe!=='function')throw Error('invalid_configuration');
 const sender=e=>active&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
 const handler=async(e,submitted,...extra)=>{
  const fail=(reason='unavailable')=>({status:'unavailable',reason});
  if(!sender(e)||extra.length||!['read','update'].includes(submitted?.action)||!exact(submitted,submitted.action==='read'?['action',...scopeKeys]:['action',...scopeKeys,'operationId','enabled'])||!uuid(submitted.connectionId)||!id(submitted.campaignId,'cmp')||submitted.action==='update'&&(!uuid(submitted.operationId)||typeof submitted.enabled!=='boolean'))return fail();
  let input;try{input=structuredClone(submitted);}catch{return fail();}const key=input.connectionId+':'+input.campaignId,write=input.action==='update',ticket=epoch;
  if(pending.has(key))return fail('busy');pending.add(key);if(!write)proofs.delete(key);const controller=new AbortController();controllers.add(controller);let timer;
  try{
   const task=(async()=>{
    const current=await getSession();if(!sender(e)||ticket!==epoch||controller.signal.aborted||!sessionOK(current,now()))return fail();const session={...current},identity=stamp(session),proof=proofs.get(key);
    if(write){proofs.delete(key);if(!proof||proof.identity!==identity||now()<proof.at||now()-proof.at>45000)return fail('reload_required');if(!proof.writeEnabled)return fail('writes_disabled');if(input.enabled===false&&typeof stopCampaign==='function')return stopCampaign({...input,signal:controller.signal});if(proof.automationRunning||proof.inFlight)return fail('automation_stop_required');if(proof.campaignEnabled===input.enabled)return fail('unchanged');}
    const body={...input,...(write?{expectedEnabled:proof.campaignEnabled,expectedFingerprint:proof.fingerprint}:{})};
    const response=await transport(serverOrigin+'/api/autobid-campaign-advertising',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${session.token}`,'content-type':'application/json'},body:JSON.stringify(body),signal:controller.signal,redirect:'error',credentials:'omit',cache:'no-store'});
    const reader=response.body?.getReader();if(!reader)return fail();let size=0;const chunks=[];try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>262144)throw Error('response_too_large');chunks.push(r.value);}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))),after=await getSession();if(!sender(e)||ticket!==epoch||controller.signal.aborted||!sessionOK(after,now())||stamp(after)!==identity)return fail();
    if(response.status!==200||data.ok!==true)return fail(reasons.has(data.reason)?data.reason:'unavailable');
    if(!exact(data,write?[...fields,'operationId','changed']:fields)||data.status!==(write?'observed_applied':'observed')||scopeKeys.some(k=>data[k]!==input[k])||!['campaignEnabled','automationRunning','inFlight','writeEnabled'].every(k=>typeof data[k]==='boolean')||!(typeof data.campaignStatus==='string'&&/^[A-Z0-9_]{1,100}$/.test(data.campaignStatus))||!Number.isSafeInteger(data.fetchedAtMs)||data.fetchedAtMs<0||data.fetchedAtMs>now()+1000||now()-data.fetchedAtMs>45000||!hash(data.fingerprint)||!hash(data.groupsFingerprint)||!validGroups(data)||write&&(data.operationId!==input.operationId||typeof data.changed!=='boolean'))return fail(write?'write_result_unknown':'unavailable');
    if(write&&(data.campaignEnabled!==input.enabled||data.groupsFingerprint!==proof.groupsFingerprint||data.groupCount!==proof.groupCount||data.enabledGroupCount!==proof.enabledGroupCount||groupJson(data.enabledGroups)!==proof.enabledGroups))return fail('write_result_unknown');
    if(!write)proofs.set(key,{identity,at:now(),campaignEnabled:data.campaignEnabled,fingerprint:data.fingerprint,groupsFingerprint:data.groupsFingerprint,groupCount:data.groupCount,enabledGroupCount:data.enabledGroupCount,enabledGroups:groupJson(data.enabledGroups),writeEnabled:data.writeEnabled,automationRunning:data.automationRunning,inFlight:data.inFlight});
    return {status:'ready',actorId:session.actorId,sessionId:session.sessionId,...Object.fromEntries(scopeKeys.map(k=>[k,input[k]])),...Object.fromEntries(['campaignEnabled','campaignStatus','automationRunning','inFlight','writeEnabled','fetchedAtMs','groupCount','enabledGroupCount'].map(k=>[k,data[k]])),enabledGroups:data.enabledGroups.map(g=>({...g})),applied:write};
   })();
   const expired=new Promise(resolve=>{timer=setTimeout(()=>{proofs.delete(key);resolve(fail(write?'write_result_unknown':'timeout'));controller.abort();},timeoutMs);controller.signal.addEventListener('abort',()=>resolve(fail(write?'write_result_unknown':'unavailable')),{once:true});});
   return await Promise.race([task,expired]);
  }catch{return fail(write?'write_result_unknown':'unavailable');}finally{clearTimeout(timer);controller.abort();controllers.delete(controller);pending.delete(key);if(write)proofs.delete(key);}
 };
 try{ipcMain.handle('campaign-advertising:request',handler);}catch(error){unsubscribe();throw error;}
 return()=>{active=false;reset();unsubscribe();ipcMain.removeHandler('campaign-advertising:request');};
}
module.exports={installCampaignAdvertisingBridge};
