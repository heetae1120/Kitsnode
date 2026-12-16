'use strict';
const {createHash}=require('node:crypto');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const scopeKeys=['connectionId','campaignId','groupId','productId'];
const rev=x=>Number.isSafeInteger(x)&&x>=0;
const label=(x,max=80)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
const amount=(x,min,max,step=1)=>Number.isSafeInteger(x)&&x>=min&&x<=max&&x%step===0;
function validSettings(x){
 if(!exact(x,['minBid','maxBid','maxChange','dailyBudget','windows'])||!amount(x.minBid,50,100000,10)||!amount(x.maxBid,x.minBid,100000,10)||!amount(x.maxChange,10,100000,10)||!(x.dailyBudget===null||amount(x.dailyBudget,0,1000000000))||!Array.isArray(x.windows)||x.windows.length<1||x.windows.length>42)return false;
 return x.windows.every(w=>exact(w,['day','startMinute','endMinute','pcRank','mobileRank','maxBid'])&&amount(w.day,0,6)&&amount(w.startMinute,0,1439)&&amount(w.endMinute,w.startMinute+1,1440)&&amount(w.pcRank,1,3)&&amount(w.mobileRank,1,4)&&amount(w.maxBid,x.minBid,x.maxBid,10))&&!x.windows.some((a,i)=>x.windows.some((b,j)=>i<j&&a.day===b.day&&a.startMinute<b.endMinute&&b.startMinute<a.endMinute));
}
function validSchedule(s){
 if(!exact(s,['mode','startDate','endDate','endAction'])||!['bid_only','stop_ad'].includes(s.endAction))return false;
 if(s.mode==='weekly')return s.startDate===null&&s.endDate===null;
 const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
 try{return s.mode==='dated'&&date(s.startDate)&&date(s.endDate)&&s.startDate<=s.endDate;}catch{return false;}
}
const validData=x=>object(x)&&label(x.name)&&validSettings(x.settings)&&(x.representativeKeyword===null||label(x.representativeKeyword,100))&&['shopping','integrated'].includes(x.searchSurface)&&['pc','mobile','both'].includes(x.device)&&validSchedule(x.schedule);
const itemKeys=['id','revision','name','settings','representativeKeyword','searchSurface','device','schedule','selected','createdAt','updatedAt'];
const validItem=x=>exact(x,itemKeys)&&uuid(x.id)&&rev(x.revision)&&x.revision>0&&validData(x)&&typeof x.selected==='boolean'&&['createdAt','updatedAt'].every(k=>typeof x[k]==='string'&&Number.isFinite(Date.parse(x[k])));
const validOverviewItem=x=>exact(x,[...itemKeys,'campaignId','groupId','productId'])&&id(x.campaignId,'cmp')&&id(x.groupId,'grp')&&id(x.productId,'nad')&&validItem(Object.fromEntries(itemKeys.map(k=>[k,x[k]])));
function validInput(x){
 if(object(x)&&x.action==='overview')return exact(x,['action','connectionId'])&&uuid(x.connectionId);
 const extra={snapshot:[],list:[],read:['profileId'],save:['profileId','expectedRevision','operationId','name','settings','representativeKeyword','searchSurface','device','schedule'],duplicate:['profileId','expectedRevision','operationId','newProfileId','name'],delete:['profileId','expectedRevision','operationId'],select:['profileId','expectedRevision','operationId']};
 if(!object(x)||!Object.hasOwn(extra,x.action)||!exact(x,['action',...scopeKeys,...extra[x.action]])||!uuid(x.connectionId)||!id(x.campaignId,'cmp')||!id(x.groupId,'grp')||!id(x.productId,'nad'))return false;
 if(!['list','snapshot'].includes(x.action)&&!uuid(x.profileId))return false;
 if(!['list','snapshot','read'].includes(x.action)&&(!uuid(x.operationId)||!rev(x.expectedRevision)||x.expectedRevision>=Number.MAX_SAFE_INTEGER||x.action!=='save'&&x.expectedRevision===0))return false;
 if(['save','duplicate'].includes(x.action)&&!label(x.name))return false;
 if(x.action==='duplicate'&&(!uuid(x.newProfileId)||x.newProfileId===x.profileId))return false;
 return x.action!=='save'||validData(x);
}
function installAdvertisingProfilesBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,ensureTargetFresh,prepareDelete,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',timeoutMs=45000}={}){
 if(!enabled)return()=>{};
 if(![getSession,subscribeSession,transport].every(x=>typeof x==='function')||typeof ipcMain?.handle!=='function'||!webContents||!amount(timeoutMs,1,45000))throw Error('invalid_configuration');
 for(const value of [serverOrigin,requestOrigin]){const u=new URL(value);if(u.protocol!=='https:'||u.origin!==value)throw Error('invalid_configuration');}
 let live=true,epoch=0;const generations=new Map(),pending=new Set();
 const reset=()=>{epoch++;generations.clear();};const unsubscribe=subscribeSession(reset);
 const sender=e=>live&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
 const validSession=s=>uuid(s?.actorId)&&uuid(s?.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token);
 const key=s=>s.action==='overview'?`overview:${s.connectionId}`:scopeKeys.map(k=>s[k]).join(':');
 const identity=s=>`${s.actorId}:${s.sessionId}:${createHash('sha256').update(s.token).digest('hex')}`;
 const handler=async(e,input,...rest)=>{
  const unavailable=()=>({status:'unavailable'});if(!sender(e)||rest.length||!validInput(input))return unavailable();
  input=structuredClone(input);const k=key(input),ticket=epoch,mutation=!['list','snapshot','read','overview'].includes(input.action),deadline=Date.now()+timeoutMs;if(pending.has(k))return unavailable();
  const bounded=promise=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('timeout')),Math.max(0,deadline-Date.now()));Promise.resolve(promise).then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});});
  pending.add(k);
  try{
   const s=await bounded(getSession());if(!sender(e)||!validSession(s)||ticket!==epoch)return unavailable();const session={...s},stamp=identity(session),proof=generations.get(k);
   if(mutation&&(!proof||proof.stamp!==stamp))return unavailable();
   if(!['overview','snapshot'].includes(input.action)&&ensureTargetFresh){if((await bounded(ensureTargetFresh({scope:Object.fromEntries(scopeKeys.map(k=>[k,input[k]])),session:{actorId:session.actorId,sessionId:session.sessionId}})))?.ok!==true)return unavailable();const current=await bounded(getSession());if(ticket!==epoch||!validSession(current)||identity(current)!==stamp)return unavailable();}
   if(input.action==='delete'&&typeof prepareDelete==='function'){
    const guard=async()=>{const current=await getSession();return sender(e)&&ticket===epoch&&Date.now()<deadline&&validSession(current)&&identity(current)===stamp;};
    const prepared=await bounded(prepareDelete({session:structuredClone(session),input:structuredClone(input),guard}));
    if(!await guard())return unavailable();
    if(prepared?.ok!==true)return {status:'unavailable',reason:['profile_changed','group_running','group_unresolved','schedule_disarm_unconfirmed'].includes(prepared?.reason)?prepared.reason:'control_unavailable'};
   }
   const dataKeys=['name','settings','representativeKeyword','searchSurface','device','schedule'];
   const body=input.action==='snapshot'?{action:'overview',connectionId:input.connectionId}:input.action==='save'?{...Object.fromEntries(Object.entries(input).filter(([k])=>!dataKeys.includes(k))),generation:proof.generation,data:Object.fromEntries(dataKeys.map(k=>[k,input[k]]))}:{...input,...(mutation?{generation:proof.generation}:{})};if(Buffer.byteLength(JSON.stringify(body))>16384)return unavailable();
   const response=await bounded(transport(serverOrigin+'/api/autobid-advertising-profiles',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${session.token}`,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(timeoutMs),redirect:'error',credentials:'omit',cache:'no-store'}));
   const reader=response.body?.getReader();if(!reader)return unavailable();let size=0;const chunks=[];try{for(;;){const r=await bounded(reader.read());if(r.done)break;size+=r.value.byteLength;if(size>1048576)throw Error('too_large');chunks.push(r.value);}}finally{void reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{}}
   const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))),after=await bounded(getSession());
   if(!sender(e)||ticket!==epoch||!validSession(after)||identity(after)!==stamp)return unavailable();
   if(response.status===409){generations.delete(k);return {status:'conflict',reason:typeof data.reason==='string'&&/^[a-z_]{1,60}$/.test(data.reason)?data.reason:'version_conflict'};}
   if(response.status!==200||data.ok!==true||data.mode!=='saved_profiles'||data.execution!=='disabled'||!uuid(data.generation))return unavailable();
   const allowed=['ok','mode','execution','generation','items','selectedProfileId','item','revision','draftRevision','replayed','reason'];
   if(Object.keys(data).some(x=>!allowed.includes(x)))return unavailable();
   if(input.action==='snapshot'){
    if(!Array.isArray(data.items)||data.items.length>500||!data.items.every(validOverviewItem)||new Set(data.items.map(x=>x.id)).size!==data.items.length)return unavailable();
    data.items=data.items.filter(x=>['campaignId','groupId','productId'].every(k=>x[k]===input[k])).map(x=>Object.fromEntries(itemKeys.map(k=>[k,x[k]])));
    if(data.items.length>100||data.items.filter(x=>x.selected).length>1)return unavailable();
    data.selectedProfileId=data.items.find(x=>x.selected)?.id??null;
   }
   if(input.action==='list'&&(!Array.isArray(data.items)||data.items.length>100||!data.items.every(validItem)||new Set(data.items.map(x=>x.id)).size!==data.items.length||!(data.selectedProfileId===null||uuid(data.selectedProfileId))||data.items.filter(x=>x.selected).length>1||data.items.find(x=>x.selected)?.id!==(data.selectedProfileId??undefined)))return unavailable();
   if(input.action==='overview'&&(!Array.isArray(data.items)||data.items.length>500||!data.items.every(validOverviewItem)||new Set(data.items.map(x=>x.id)).size!==data.items.length))return unavailable();
   if(!['list','snapshot','overview'].includes(input.action)&&(input.action==='delete'?data.item!==null:!validItem(data.item)))return unavailable();
   if(input.action!=='overview')generations.set(k,{generation:data.generation,stamp});
   const safe=Object.fromEntries(Object.entries(data).filter(([k])=>k!=='generation'&&k!=='ok'));
   return {status:'ready',actorId:session.actorId,sessionId:session.sessionId,...Object.fromEntries((input.action==='overview'?['connectionId']:scopeKeys).map(k=>[k,input[k]])),...safe};
  }catch{return unavailable();}finally{pending.delete(k);}
 };
 ipcMain.handle('advertising-profiles:request',handler);
 const dispose=()=>{live=false;reset();unsubscribe?.();ipcMain.removeHandler('advertising-profiles:request');};
 dispose.request=handler;return dispose;
}
module.exports={installAdvertisingProfilesBridge,validInput};
