'use strict';
const {validAdvertisingScheduleRecord}=require('./advertising-schedule-host.cjs');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const keys=['connectionId','campaignId','groupId','productId','profileId'];
function installAdvertisingScheduleStatusBridge({ipcMain,webContents,getSession,readStatus,now=Date.now}={}){
 if(![getSession,readStatus,now,ipcMain?.handle,ipcMain?.removeHandler].every(f=>typeof f==='function')||!webContents)throw Error('invalid_schedule_status');let active=true;
 const validSession=s=>uuid(s?.actorId)&&uuid(s.sessionId)&&typeof s.token==='string'&&Number.isSafeInteger(s.expiresAtMs)&&s.expiresAtMs>now();
 const sender=e=>active&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
 ipcMain.handle('advertising-schedule:status',async(e,input,...rest)=>{
  const fail=()=>({status:'unavailable'});
  if(!sender(e)||rest.length||!input||Object.keys(input).length!==keys.length||!keys.every(k=>Object.hasOwn(input,k))||!uuid(input.connectionId)||!uuid(input.profileId)||!['campaignId','groupId','productId'].every((k,i)=>typeof input[k]==='string'&&new RegExp('^'+['cmp','grp','nad'][i]+'-[A-Za-z0-9-]{1,100}$').test(input[k])))return fail();
  try{const s=await getSession();if(!sender(e)||!validSession(s))return fail();const rows=readStatus()?.records;if(!Array.isArray(rows)||rows.length>1000)return fail();
   const selected=rows.filter(r=>validAdvertisingScheduleRecord(r)&&r.actorId===s.actorId&&r.profileId===input.profileId&&keys.slice(0,4).every(k=>r.scope[k]===input[k])).sort((a,b)=>b.armedAtMs-a.armedAtMs)[0];
   const after=await getSession();if(!sender(e)||!validSession(after)||['actorId','sessionId','token','expiresAtMs'].some(k=>after[k]!==s[k]))return fail();
   const stopped=selected?.phase==='disarmed';
   const record=selected?{phase:stopped||selected.sessionId===s.sessionId?selected.phase:'hold',reason:stopped||selected.sessionId===s.sessionId?selected.reason:'session_changed',profileRevision:selected.profileRevision,updatedAtMs:selected.updatedAtMs,lastBoundaryAtMs:selected.lastBoundaryAtMs}:null;
   return {status:'ready',actorId:s.actorId,sessionId:s.sessionId,...input,record};
  }catch{return fail();}
 });return()=>{active=false;ipcMain.removeHandler('advertising-schedule:status');};
}
module.exports={installAdvertisingScheduleStatusBridge};
