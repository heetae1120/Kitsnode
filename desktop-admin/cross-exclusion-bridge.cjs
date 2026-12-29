'use strict';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const label=(x,max=100)=>typeof x==='string'&&x.length>0&&x.length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
const sessionOK=x=>uuid(x?.actorId)&&uuid(x.sessionId)&&typeof x.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(x.token);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const rows=x=>Array.isArray(x)&&x.length<=70&&x.every(r=>exact(r,['keyword','matchType'])&&label(r.keyword)&&['EXACT','PHRASE'].includes(r.matchType));
function installCrossExclusionBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now,timeoutMs=120000}={}){
 if(!enabled)return()=>{};if(![getSession,subscribeSession,transport,now].every(x=>typeof x==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>180000)throw Error('invalid_configuration');
 for(const origin of [serverOrigin,requestOrigin]){const u=new URL(origin);if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password)throw Error('invalid_configuration');}
 let active=true,epoch=0;const proofs=new Map(),pending=new Set(),controllers=new Set();const off=subscribeSession(()=>{epoch++;proofs.clear();for(const c of controllers)c.abort();});
 const sender=e=>active&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
 const handle=async(e,input,...extra)=>{
  const fail=(reason='unavailable')=>({status:'unavailable',reason});const fields={inspect:['operationId','groups'],preview:['operationId','groups'],prepare:['operationId','groups'],prepare_direct:['operationId','groups','anchorGroupId','keyword'],read:['planId'],confirm:['planId','planVersion','operationId'],apply:['planId','planVersion','operationId']};
  if(extra.length||!sender(e)||!Object.hasOwn(fields,input?.action)||!exact(input,['action','connectionId','campaignId',...fields[input.action],...(['prepare','preview','inspect'].includes(input.action)&&Object.hasOwn(input,'anchorGroupId')?['anchorGroupId']:[])])||!uuid(input.connectionId)||!id(input.campaignId,'cmp'))return fail();
  if(['prepare','prepare_direct','preview','inspect'].includes(input.action)?(!uuid(input.operationId)||!Array.isArray(input.groups)||input.groups.length<1||input.groups.length>70||!input.groups.every(x=>exact(x,['groupId','productId'])&&id(x.groupId,'grp')&&id(x.productId,'nad'))):(!uuid(input.planId)||input.action!=='read'&&(!Number.isSafeInteger(input.planVersion)||input.planVersion<1||!uuid(input.operationId))))return fail();
  if(input.action==='prepare_direct'&&(input.groups.length!==1||input.groups[0].groupId!==input.anchorGroupId||!label(input.keyword)||input.keyword.trim()!==input.keyword||input.keyword.normalize('NFC')!==input.keyword))return fail();
  if(input.anchorGroupId!==undefined&&(!id(input.anchorGroupId,'grp')||!input.groups.some(g=>g.groupId===input.anchorGroupId)))return fail();
  input=structuredClone(input);const k=`${input.connectionId}:${input.campaignId}`,ticket=epoch;if(pending.has(k))return fail('busy');pending.add(k);const controller=new AbortController();controllers.add(controller);let timer;
  try{
   const work=async()=>{const initial=await getSession();if(!sender(e)||ticket!==epoch||!sessionOK(initial))return fail();const s={...initial},proof=proofs.get(k),same=p=>p?.actorId===s.actorId&&p?.sessionId===s.sessionId&&p?.token===s.token;
    const mutation=['confirm','apply'].includes(input.action);if(mutation&&(!same(proof)||proof.planId!==input.planId||proof.planVersion!==input.planVersion||proof.expiresAtMs<=now()||input.action==='apply'&&!proof.confirmed))return fail('review_required');
    if(input.action==='apply')proofs.delete(k);
    const body={...input,...(mutation?{planHash:proof.planHash}:{})};if(Buffer.byteLength(JSON.stringify(body))>16384)return fail();
    const response=await transport(serverOrigin+'/api/autobid-cross-exclusions',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${s.token}`,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error',credentials:'omit',cache:'no-store',signal:controller.signal});const reader=response.body?.getReader();if(!reader)return fail();let size=0;const chunks=[];try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>1048576)throw Error('oversize');chunks.push(r.value);}}finally{void reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{}}
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))),after=await getSession();if(!sender(e)||controller.signal.aborted||ticket!==epoch||!same(after))return fail();
    if(response.status!==200||data.ok!==true){proofs.delete(k);return fail(typeof data.reason==='string'&&/^[a-z_]{1,80}$/.test(data.reason)?data.reason:'unavailable');}
    if(input.action==='inspect'){
     if(!exact(data,['ok','status','observedAtMs','groups'])||data.status!=='inspection'||!Number.isSafeInteger(data.observedAtMs)||data.observedAtMs>now()||now()-data.observedAtMs>180000||!Array.isArray(data.groups)||!data.groups.length||data.groups.length>70||!data.groups.every(g=>exact(g,['groupId','productId','profileId','profileRevision','profileName','representativeKeyword','rows'])&&id(g.groupId,'grp')&&id(g.productId,'nad')&&uuid(g.profileId)&&Number.isSafeInteger(g.profileRevision)&&g.profileRevision>0&&label(g.profileName,80)&&label(g.representativeKeyword)&&rows(g.rows))||data.groups.length!==input.groups.length||data.groups.some(g=>!input.groups.some(ref=>ref.groupId===g.groupId&&ref.productId===g.productId)))return fail();
     return {status:'ready',actorId:s.actorId,sessionId:s.sessionId,connectionId:input.connectionId,campaignId:input.campaignId,inspection:{observedAtMs:data.observedAtMs,groups:data.groups}};
    }
    if(input.action==='preview'){
     if(!exact(data,['ok','status','expiresAtMs','groups'])||data.status!=='preview'||!Number.isSafeInteger(data.expiresAtMs)||data.expiresAtMs<=now()||!Array.isArray(data.groups)||!data.groups.length||data.groups.length>70||!data.groups.every(g=>exact(g,['groupId','productId','profileId','profileRevision','profileName','representativeKeyword','groupEnabled','add','remove','preserve'])&&id(g.groupId,'grp')&&id(g.productId,'nad')&&uuid(g.profileId)&&Number.isSafeInteger(g.profileRevision)&&g.profileRevision>0&&label(g.profileName,80)&&label(g.representativeKeyword)&&typeof g.groupEnabled==='boolean'&&rows(g.add)&&rows(g.remove)&&rows(g.preserve)))return fail();
     return {status:'ready',actorId:s.actorId,sessionId:s.sessionId,connectionId:input.connectionId,campaignId:input.campaignId,preview:{expiresAtMs:data.expiresAtMs,groups:data.groups}};
    }
    if(input.action==='apply'){
     if(!exact(data,['ok','status','planId','planVersion','writeCount','groups'])||data.status!=='observed_applied'||data.planId!==input.planId||data.planVersion!==input.planVersion||!Number.isSafeInteger(data.writeCount)||data.writeCount<0||data.writeCount>140||!Array.isArray(data.groups)||data.groups.length>70||!data.groups.every(g=>exact(g,['groupId','targetId','fingerprint'])&&id(g.groupId,'grp')&&id(g.targetId,'tgt')&&hash(g.fingerprint)))return fail('write_result_unknown');
     return {status:'ready',actorId:s.actorId,sessionId:s.sessionId,connectionId:input.connectionId,campaignId:input.campaignId,applied:true,planId:data.planId,planVersion:data.planVersion,writeCount:data.writeCount};
    }
    if(!exact(data,['ok','status','planId','planVersion','planHash','expiresAtMs','groups'])||!['review_required','confirmed','applied','unknown','blocked'].includes(data.status)||!uuid(data.planId)||!Number.isSafeInteger(data.planVersion)||data.planVersion<1||!hash(data.planHash)||!Number.isSafeInteger(data.expiresAtMs)||!Array.isArray(data.groups)||data.groups.length>70||!data.groups.every(g=>exact(g,['groupId','profileId','profileRevision','profileName','representativeKeyword','add','remove','preserve'])&&id(g.groupId,'grp')&&uuid(g.profileId)&&Number.isSafeInteger(g.profileRevision)&&g.profileRevision>0&&label(g.profileName,80)&&label(g.representativeKeyword)&&rows(g.add)&&rows(g.remove)&&rows(g.preserve)))return fail();
    proofs.set(k,{actorId:s.actorId,sessionId:s.sessionId,token:s.token,planId:data.planId,planVersion:data.planVersion,planHash:data.planHash,expiresAtMs:data.expiresAtMs,confirmed:data.status==='confirmed'});
    return {status:'ready',actorId:s.actorId,sessionId:s.sessionId,connectionId:input.connectionId,campaignId:input.campaignId,plan:{id:data.planId,version:data.planVersion,status:data.status,expiresAtMs:data.expiresAtMs,groups:data.groups}};
   };
   const expired=new Promise(resolve=>{timer=setTimeout(()=>{resolve(fail(input.action==='apply'?'write_result_unknown':'timeout'));controller.abort();},timeoutMs);controller.signal.addEventListener('abort',()=>resolve(fail('unavailable')),{once:true});});return await Promise.race([work(),expired]);
  }catch{return fail(input.action==='apply'?'write_result_unknown':'unavailable');}finally{clearTimeout(timer);controller.abort();controllers.delete(controller);pending.delete(k);}
 };
 ipcMain.handle('cross-exclusions:request',handle);return()=>{active=false;epoch++;for(const c of controllers)c.abort();proofs.clear();off?.();ipcMain.removeHandler('cross-exclusions:request');};
}
module.exports={installCrossExclusionBridge};
