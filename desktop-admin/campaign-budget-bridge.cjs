'use strict';
const {createHash}=require('node:crypto');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const campaign=x=>typeof x==='string'&&/^cmp-[A-Za-z0-9-]{1,100}$/.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const budget=x=>exact(x,['useDailyBudget','dailyBudget'])&&typeof x.useDailyBudget==='boolean'&&Number.isSafeInteger(x.dailyBudget)&&x.dailyBudget>=0&&x.dailyBudget<=1000000000&&(!x.useDailyBudget||x.dailyBudget>0);
const sessionOK=s=>uuid(s?.actorId)&&uuid(s?.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token);
const stamp=s=>`${s.actorId}:${s.sessionId}:${createHash('sha256').update(s.token).digest('hex')}`;
function installCampaignBudgetBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now}={}){
 if(!enabled)return()=>{};
 if(![getSession,subscribeSession,transport,now].every(x=>typeof x==='function')||typeof ipcMain?.handle!=='function'||typeof ipcMain?.removeHandler!=='function'||!webContents)throw Error('invalid_configuration');
 for(const value of [serverOrigin,requestOrigin]){const u=new URL(value);if(u.protocol!=='https:'||u.origin!==value||u.username||u.password)throw Error('invalid_configuration');}
 let active=true,epoch=0;const proofs=new Map(),pending=new Set(),controllers=new Set();
 const reset=()=>{epoch++;proofs.clear();for(const c of controllers)c.abort();};const off=subscribeSession(reset);if(typeof off!=='function')throw Error('invalid_configuration');
 const sender=e=>active&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
 const handler=async(e,input,...rest)=>{
  const fail=(reason='unavailable')=>({status:'unavailable',reason});
  if(!sender(e)||rest.length||!['read','update'].includes(input?.action)||!exact(input,input.action==='read'?['action','connectionId','campaignId']:['action','connectionId','campaignId','operationId','useDailyBudget','dailyBudget'])||!uuid(input.connectionId)||!campaign(input.campaignId)||input.action==='update'&&(!uuid(input.operationId)||!budget({useDailyBudget:input.useDailyBudget,dailyBudget:input.dailyBudget})))return fail();
  input=structuredClone(input);const key=`${input.connectionId}:${input.campaignId}`,ticket=epoch,write=input.action==='update';if(pending.has(key))return fail('busy');
  pending.add(key);const controller=new AbortController();controllers.add(controller);let timeout;
  try{
   const task=(async()=>{
    const current=await getSession();if(!sender(e)||ticket!==epoch||!sessionOK(current))return fail();const session={...current},finger=stamp(session),proof=proofs.get(key);
    if(write){proofs.delete(key);if(!proof||proof.stamp!==finger||now()-proof.at>120000||now()<proof.at)return fail('reload_required');}
    const body={...input,...(write?{expectedBudget:proof.budget,expectedFingerprint:proof.fingerprint}:{})};
    const response=await transport(serverOrigin+'/api/autobid-campaign-budget',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${session.token}`,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error',credentials:'omit',cache:'no-store',signal:controller.signal});
    const reader=response.body?.getReader();if(!reader)return fail();let size=0;const chunks=[];try{for(;;){const value=await reader.read();if(value.done)break;size+=value.value.byteLength;if(size>16384)throw Error('oversize');chunks.push(value.value);}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))),after=await getSession();
    if(!sender(e)||ticket!==epoch||controller.signal.aborted||!sessionOK(after)||stamp(after)!==finger)return fail();
    if(response.status!==200||data.ok!==true){proofs.delete(key);return fail(typeof data.reason==='string'&&/^[a-z_]{1,80}$/.test(data.reason)?data.reason:'unavailable');}
    const fields=write?['ok','status','connectionId','campaignId','operationId','budget','fetchedAtMs','fingerprint','writeEnabled','budgetEnforced']:['ok','status','connectionId','campaignId','budget','fetchedAtMs','fingerprint','writeEnabled','budgetEnforced'];
    if(!exact(data,fields)||data.status!==(write?'observed_applied':'observed')||data.connectionId!==input.connectionId||data.campaignId!==input.campaignId||write&&data.operationId!==input.operationId||!budget(data.budget)||data.budgetEnforced!==false||!Number.isSafeInteger(data.fetchedAtMs)||data.fetchedAtMs>now()+1000||now()-data.fetchedAtMs>120000||typeof data.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(data.fingerprint)||typeof data.writeEnabled!=='boolean')return fail();
    if(write&&(data.budget.dailyBudget!==input.dailyBudget||data.budget.useDailyBudget!==input.useDailyBudget))return fail('verification_failed');
    if(!write)proofs.set(key,{stamp:finger,budget:data.budget,fingerprint:data.fingerprint,at:now()});
    return {status:'ready',actorId:session.actorId,sessionId:session.sessionId,connectionId:input.connectionId,campaignId:input.campaignId,budget:data.budget,fetchedAtMs:data.fetchedAtMs,writeEnabled:data.writeEnabled,applied:write};
   })();
   const expired=new Promise(resolve=>{timeout=setTimeout(()=>{controller.abort();resolve(fail(write?'write_result_unknown':'timeout'));},45000);controller.signal.addEventListener('abort',()=>resolve(fail(write?'write_result_unknown':'unavailable')),{once:true});});
   return await Promise.race([task,expired]);
  }catch{return fail(write?'write_result_unknown':'unavailable');}finally{clearTimeout(timeout);controller.abort();controllers.delete(controller);pending.delete(key);}
 };
 try{ipcMain.handle('campaign-budget:request',handler);}catch(error){off();throw error;}
 return()=>{active=false;reset();off();ipcMain.removeHandler('campaign-budget:request');};
}
module.exports={installCampaignBudgetBridge};
