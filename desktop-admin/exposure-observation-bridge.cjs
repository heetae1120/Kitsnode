'use strict';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
function installExposureObservationBridge({enabled=false,ipcMain,webContents,getSession,ledger,loadHistory,now=Date.now}={}){
 if(!enabled)return()=>{};let active=true;
 const sender=e=>active&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
 ipcMain.handle('exposure-observation:read',async(e,input,...extra)=>{
  const fields=['connectionId','campaignId','groupId','productId'];if(extra.length||!sender(e)||!input||Object.keys(input).length!==fields.length||!fields.every(k=>Object.hasOwn(input,k))||!uuid(input.connectionId)||!id(input.campaignId,'cmp')||!id(input.groupId,'grp')||!id(input.productId,'nad'))return {status:'unavailable'};
  let s;try{s=await getSession();}catch{return {status:'unavailable'};}if(!sender(e)||!uuid(s?.actorId)||!uuid(s.sessionId)||!Number.isSafeInteger(s.expiresAtMs)||s.expiresAtMs<=now())return {status:'unavailable'};
  const current=async()=>{try{const after=await getSession();return sender(e)&&after?.actorId===s.actorId&&after?.sessionId===s.sessionId&&after?.token===s.token&&after?.expiresAtMs===s.expiresAtMs&&after.expiresAtMs>now();}catch{return false;}};
  if(typeof loadHistory==='function'){try{const records=await loadHistory({session:s,connectionId:input.connectionId});if(!await current())return {status:'unavailable'};const restored=ledger?.restoreHistory({session:s,connectionId:input.connectionId,records});if(restored?.ok!==true)return {status:'unavailable'};}catch{return {status:'unavailable'};}}
  const items=ledger?.snapshotForCompany({actorId:s.actorId,connectionId:input.connectionId}).filter(r=>fields.every(k=>r[k]===input[k])).slice(-20).reverse()??[];
  if(!await current())return {status:'unavailable'};
  return {status:'ready',actorId:s.actorId,sessionId:s.sessionId,...input,items};
 });return()=>{active=false;ipcMain.removeHandler('exposure-observation:read');};
}
module.exports={installExposureObservationBridge};
