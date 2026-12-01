'use strict';
// Isolated review candidate only: no listener or real server exists here.
// A trusted main-process session provider and transport are injected by tests.
// The server must independently verify the administrator session and advertiser connection/delegation; individual assignment is not required.
const {randomUUID} = require('node:crypto');
const ENDPOINT = 'https://review.invalid/api/advertiser-requests';
const ORIGIN = 'https://review.invalid';
const INDEX = 'kitsadmin://ui/index.html';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const revision=x=>Number.isSafeInteger(x)&&x>=0;
const writableRevision=x=>revision(x)&&x<Number.MAX_SAFE_INTEGER;
const money=x=>x===null||Number.isSafeInteger(x)&&x>=0&&x<=1_000_000_000;
const preferences=p=>exact(p,['days','startMinute','endMinute','minBid','maxBid','dailyBudget','notes'])&&Array.isArray(p.days)&&p.days.length>0&&p.days.length<=7&&p.days.every(d=>Number.isInteger(d)&&d>=0&&d<=6)&&new Set(p.days).size===p.days.length&&Number.isInteger(p.startMinute)&&p.startMinute>=0&&p.startMinute<1440&&Number.isInteger(p.endMinute)&&p.endMinute>p.startMinute&&p.endMinute<=1440&&money(p.minBid)&&money(p.maxBid)&&money(p.dailyBudget)&&(p.minBid===null||p.maxBid===null||p.minBid<=p.maxBid)&&typeof p.notes==='string'&&p.notes.length<=1000&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(p.notes);
const validSession=s=>uuid(s?.actorId)&&uuid(s?.sessionId)&&typeof s?.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token);
async function boundedJson(response) {
 if (!response?.body || typeof response.body.getReader!=='function') throw Error('invalid_response');
 const reader=response.body.getReader(),chunks=[];let size=0;
 try { for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384)throw Error('response_too_large');chunks.push(value)} } finally {try{await reader.cancel()}catch{}}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
function installAdvertiserBridge({enabled=false,ipcMain,webContents,getSession,transport}={}){
 if(enabled!==true)return ()=>{};
 if(!ipcMain||typeof ipcMain.handle!=='function'||typeof ipcMain.removeHandler!=='function'||!webContents||typeof getSession!=='function'||typeof transport!=='function')throw Error('invalid_configuration');
 let active=true;
 const senderOK=event=>active&&event?.sender===webContents&&event.senderFrame===webContents.mainFrame&&event.senderFrame?.url===INDEX&&!webContents.isDestroyed();
 const processRequest=async(event,action,input)=>{
  if(!senderOK(event))return {status:'unavailable'};
  const read=action==='read'&&exact(input,['scopeId'])&&uuid(input.scopeId);
  const save=action==='save'&&exact(input,['scopeId','operationId','expectedRevision','preferences'])&&uuid(input.scopeId)&&uuid(input.operationId)&&writableRevision(input.expectedRevision)&&preferences(input.preferences);
  if(!read&&!save)return {status:'unavailable'};
  try {
   const session=await getSession();if(!senderOK(event)||!validSession(session))return {status:'unavailable'};
   const s={actorId:session.actorId,sessionId:session.sessionId,token:session.token};
   const body=JSON.stringify({action,...input});if(Buffer.byteLength(body,'utf8')>16384)return {status:'unavailable'};
   const response=await transport(ENDPOINT,{method:'POST',headers:{origin:ORIGIN,authorization:`Bearer ${s.token}`,'content-type':'application/json'},body,redirect:'error',credentials:'omit',signal:AbortSignal.timeout(10000)});
   if(!senderOK(event))return {status:'unavailable'};
   const current=await getSession();if(!validSession(current)||current.actorId!==s.actorId||current.sessionId!==s.sessionId||current.token!==s.token||!senderOK(event))return {status:'unavailable'};
   if(save&&response.status===409){const data=await boundedJson(response);const after=await getSession();if(!senderOK(event)||!validSession(after)||after.actorId!==s.actorId||after.sessionId!==s.sessionId||after.token!==s.token)return {status:'unavailable'};return exact(data,['ok','reason'])&&data.ok===false&&data.reason==='version_conflict'?{status:'conflict'}:{status:'unavailable'}}
   if(response.status!==200)return {status:'unavailable'};
   const data=await boundedJson(response);
   const after=await getSession();if(!senderOK(event)||!validSession(after)||after.actorId!==s.actorId||after.sessionId!==s.sessionId||after.token!==s.token)return {status:'unavailable'};
   if(read&&exact(data,['ok','revision','preferences'])&&data.ok===true&&revision(data.revision)&&(data.preferences===null||preferences(data.preferences)))return {status:'ready',actorId:s.actorId,sessionId:s.sessionId,scopeId:input.scopeId,loadId:randomUUID(),revision:data.revision,preferences:data.preferences};
   if(save&&exact(data,['ok','revision','replayed'])&&data.ok===true&&data.revision===input.expectedRevision+1&&typeof data.replayed==='boolean')return {status:'saved',revision:data.revision};
   return {status:'unavailable'};
  }catch{return {status:'unavailable'}}
 };
 const read=(e,i)=>processRequest(e,'read',i),save=(e,i)=>processRequest(e,'save',i);
 ipcMain.handle('advertiser-request:read',read);
 try { ipcMain.handle('advertiser-request:save',save); } catch(error) { active=false;ipcMain.removeHandler('advertiser-request:read');throw error; }
 return ()=>{if(!active)return;active=false;ipcMain.removeHandler('advertiser-request:read');ipcMain.removeHandler('advertiser-request:save')};
}
module.exports={installAdvertiserBridge};
