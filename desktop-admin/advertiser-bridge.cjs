'use strict';
// Isolated review candidate only: no listener or real server exists here.
// A trusted main-process session provider and transport are injected by tests.
// The server must independently verify the administrator session and advertiser connection/delegation; individual assignment is not required.
const {randomUUID,createHash} = require('node:crypto');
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
function installAdvertiserBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,serverOrigin=ORIGIN,requestOrigin=ORIGIN}={}){
 if(enabled!==true)return ()=>{};
 if(!ipcMain||typeof ipcMain.handle!=='function'||typeof ipcMain.removeHandler!=='function'||!webContents||typeof getSession!=='function'||typeof transport!=='function'||typeof subscribeSession!=='function')throw Error('invalid_configuration');
 for(const origin of [serverOrigin,requestOrigin]){let u;try{u=new URL(origin)}catch{throw Error('invalid_configuration')}if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password)throw Error('invalid_configuration')}
 const endpoint=serverOrigin+'/api/advertiser-requests';
 let active=true;
 // Server generations stay in main. A save is allowed only after a matching
 // authorized read by the same principal/session/token and at that revision.
 // Any write attempt consumes the proof until another read succeeds.
 const capabilities=new Map(),reads=new Map(),writes=new Set();
 let sessionEpoch=0,lastSessionKey;
 const invalidate=()=>{sessionEpoch++;lastSessionKey=undefined;capabilities.clear();reads.clear()};
 // The main-process session owner MUST notify every transition, including
 // sign-out and same-token reauthentication. Polling alone misses ABA.
 const unsubscribe=subscribeSession(invalidate);
 if(typeof unsubscribe!=='function')throw Error('invalid_configuration');
 const digest=token=>createHash('sha256').update(token).digest('hex');
 const senderOK=event=>active&&event?.sender===webContents&&event.senderFrame===webContents.mainFrame&&event.senderFrame?.url===INDEX&&!webContents.isDestroyed();
 const processRequest=async(event,action,input)=>{
  if(!senderOK(event))return {status:'unavailable'};
  const read=action==='read'&&exact(input,['scopeId'])&&uuid(input.scopeId);
  const save=action==='save'&&exact(input,['scopeId','operationId','expectedRevision','preferences'])&&uuid(input.scopeId)&&uuid(input.operationId)&&writableRevision(input.expectedRevision)&&preferences(input.preferences);
  if((!read&&!save)||writes.has(input.scopeId))return {status:'unavailable'};
  const callEpoch=sessionEpoch;let ticket,proof;
  if(read){if(reads.size>=100&&!reads.has(input.scopeId))return {status:'unavailable'};ticket=Symbol();reads.set(input.scopeId,ticket);capabilities.delete(input.scopeId)}
  if(save){proof=capabilities.get(input.scopeId);capabilities.delete(input.scopeId);reads.delete(input.scopeId);if(!proof)return {status:'unavailable'};writes.add(input.scopeId)}
  try {
   const session=await getSession();if(!senderOK(event)||!validSession(session)){invalidate();return {status:'unavailable'}};
   const s={actorId:session.actorId,sessionId:session.sessionId,token:session.token};
   const tokenDigest=digest(s.token),sessionKey=`${s.actorId}:${s.sessionId}:${tokenDigest}`;
   if(lastSessionKey!==undefined&&lastSessionKey!==sessionKey)invalidate();
   lastSessionKey=sessionKey;if(callEpoch!==sessionEpoch)return {status:'unavailable'};
   if(save&&(proof.actorId!==s.actorId||proof.sessionId!==s.sessionId||proof.tokenDigest!==tokenDigest||proof.revision!==input.expectedRevision))return {status:'unavailable'};
   const body=JSON.stringify(save?{action,...input,generation:proof.generation}:{action,...input});if(Buffer.byteLength(body,'utf8')>16384)return {status:'unavailable'};
   const response=await transport(endpoint,{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${s.token}`,'content-type':'application/json'},body,redirect:'error',credentials:'omit',signal:AbortSignal.timeout(10000)});
   if(!senderOK(event)||callEpoch!==sessionEpoch)return {status:'unavailable'};
   const current=await getSession();if(!validSession(current)||current.actorId!==s.actorId||current.sessionId!==s.sessionId||current.token!==s.token||!senderOK(event))return {status:'unavailable'};
   if(save&&response.status===409){const data=await boundedJson(response);const after=await getSession();if(!senderOK(event)||callEpoch!==sessionEpoch||!validSession(after)||after.actorId!==s.actorId||after.sessionId!==s.sessionId||after.token!==s.token)return {status:'unavailable'};return exact(data,['ok','reason'])&&data.ok===false&&data.reason==='version_conflict'?{status:'conflict'}:{status:'unavailable'}}
   if(response.status!==200)return {status:'unavailable'};
   const data=await boundedJson(response);
   const after=await getSession();if(!senderOK(event)||callEpoch!==sessionEpoch||!validSession(after)||after.actorId!==s.actorId||after.sessionId!==s.sessionId||after.token!==s.token)return {status:'unavailable'};
   if(read&&exact(data,['ok','revision','generation','preferences'])&&data.ok===true&&revision(data.revision)&&uuid(data.generation)&&(data.preferences===null||preferences(data.preferences))&&reads.get(input.scopeId)===ticket&&!writes.has(input.scopeId)){
    if(capabilities.size>=100&&!capabilities.has(input.scopeId))capabilities.delete(capabilities.keys().next().value);
    capabilities.set(input.scopeId,{actorId:s.actorId,sessionId:s.sessionId,tokenDigest,generation:data.generation,revision:data.revision});
    return {status:'ready',actorId:s.actorId,sessionId:s.sessionId,scopeId:input.scopeId,loadId:randomUUID(),revision:data.revision,preferences:data.preferences};
   }
   if(save&&exact(data,['ok','revision','replayed'])&&data.ok===true&&data.revision===input.expectedRevision+1&&typeof data.replayed==='boolean')return {status:'saved',revision:data.revision};
   return {status:'unavailable'};
  }catch{return {status:'unavailable'}}finally{if(read&&reads.get(input.scopeId)===ticket)reads.delete(input.scopeId);if(save)writes.delete(input.scopeId)}
 };
 const read=(e,i)=>processRequest(e,'read',i),save=(e,i)=>processRequest(e,'save',i);
 let readRegistered=false;
 try { ipcMain.handle('advertiser-request:read',read);readRegistered=true;ipcMain.handle('advertiser-request:save',save); } catch(error) { active=false;try{unsubscribe()}catch{}capabilities.clear();reads.clear();if(readRegistered)ipcMain.removeHandler('advertiser-request:read');throw error; }
 return ()=>{if(!active)return;active=false;try{unsubscribe()}catch{}capabilities.clear();reads.clear();ipcMain.removeHandler('advertiser-request:read');ipcMain.removeHandler('advertiser-request:save')};
}
module.exports={installAdvertiserBridge};
