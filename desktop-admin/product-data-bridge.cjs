'use strict';
const {createHash,randomUUID}=require('node:crypto');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,prefix)=>typeof x==='string'&&new RegExp(`^${prefix}-[A-Za-z0-9-]{1,100}$`).test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const validSession=s=>uuid(s?.actorId)&&uuid(s?.sessionId)&&typeof s?.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token);
const revision=x=>Number.isSafeInteger(x)&&x>=0;
const nullable=(check,value)=>value===null||check(value);
const money=x=>Number.isSafeInteger(x)&&x>=0&&x<=1_000_000_000;
const label=x=>typeof x==='string'&&x.length<=160&&!/[\u0000-\u001f\u007f]/.test(x);
const state=x=>typeof x==='string'&&/^[A-Z_]{1,50}$/.test(x);
const draft=x=>{
 if(!exact(x,['minBid','maxBid','maxChange','windows','dailyBudget']))return false;
 const bid=v=>Number.isSafeInteger(v)&&v>=50&&v<=100000&&v%10===0;
 if(!bid(x.minBid)||!bid(x.maxBid)||x.minBid>x.maxBid||!Number.isSafeInteger(x.maxChange)||x.maxChange<10||x.maxChange>100000||x.maxChange%10!==0||!nullable(money,x.dailyBudget)||!Array.isArray(x.windows)||x.windows.length<1||x.windows.length>42)return false;
 const fields=['day','startMinute','endMinute','pcRank','mobileRank','maxBid'];
 if(!x.windows.every(w=>exact(w,fields)&&fields.every(k=>Number.isInteger(w[k]))&&w.day>=0&&w.day<=6&&w.startMinute>=0&&w.startMinute<1440&&w.endMinute>w.startMinute&&w.endMinute<=1440&&w.pcRank>=1&&w.pcRank<=3&&w.mobileRank>=1&&w.mobileRank<=4&&bid(w.maxBid)&&w.maxBid>=x.minBid&&w.maxBid<=x.maxBid))return false;
 return !x.windows.some((a,i)=>x.windows.some((b,j)=>i<j&&a.day===b.day&&a.startMinute<b.endMinute&&b.startMinute<a.endMinute));
};
function validCatalog(input){const fields={bizmoney:['action','connectionId'],campaigns:['action','connectionId'],groups:['action','connectionId','campaignId'],products:['action','connectionId','campaignId','groupId'],keywords:['action','connectionId','campaignId','groupId']};return Object.hasOwn(fields,input?.action)&&exact(input,fields[input.action])&&uuid(input.connectionId)&&(['campaigns','bizmoney'].includes(input.action)||id(input.campaignId,'cmp'))&&(!['products','keywords'].includes(input.action)||id(input.groupId,'grp'));}
function validItems(items,action){
 if(!Array.isArray(items)||items.length>1000)return false;
 const prefix={campaigns:'cmp',groups:'grp',products:'nad',keywords:'nkw'}[action];
 const fields=action==='campaigns'?['id','name','status','type']:action==='groups'?['id','name','status','type','bid']:['id','name','status','useGroupBid','individualBid','groupBid','effectiveBid'];
 return items.every(x=>exact(x,Object.hasOwn(x,'statusReason')?[...fields,'statusReason']:fields)&&(!Object.hasOwn(x,'statusReason')||state(x.statusReason))&&id(x.id,prefix)&&nullable(label,x.name)&&nullable(state,x.status)&&(action==='campaigns'||action==='groups'?nullable(state,x.type)&&(action!=='groups'||nullable(money,x.bid)):nullable(v=>typeof v==='boolean',x.useGroupBid)&&['individualBid','groupBid','effectiveBid'].every(k=>nullable(money,x[k]))&&(x.useGroupBid===true?x.individualBid===null&&x.effectiveBid===x.groupBid:x.useGroupBid===false?x.groupBid===null&&x.effectiveBid===x.individualBid:x.individualBid===null&&x.groupBid===null&&x.effectiveBid===null)))&&new Set(items.map(x=>x.id)).size===items.length;
}
async function json(response,limit){
 if(!response?.body?.getReader)throw Error('unavailable');const reader=response.body.getReader(),chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw Error('unavailable');chunks.push(value)}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))}finally{try{await reader.cancel()}catch{}reader.releaseLock()}
}
/** Server generations and access tokens never enter renderer. This bridge only
 * lists catalog items and edits manager drafts; no start or bid-write IPC. */
function installProductDataBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,ensureTargetFresh,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',catalogTimeoutMs=null}={}){
 if(enabled!==true)return()=>{};
 if(typeof ipcMain?.handle!=='function'||typeof ipcMain?.removeHandler!=='function'||!webContents||![getSession,subscribeSession,transport].every(f=>typeof f==='function'))throw Error('invalid_configuration');
 for(const value of [serverOrigin,requestOrigin]){let u;try{u=new URL(value)}catch{throw Error('invalid_configuration')}if(u.protocol!=='https:'||u.origin!==value||u.username||u.password)throw Error('invalid_configuration')}
 let active=true,epoch=0,lastSessionKey,catalogController,balanceController;const proofs=new Map(),reads=new Map(),writes=new Set(),channels=[],targetScopes=new Map();
 const invalidate=()=>{epoch++;lastSessionKey=undefined;catalogController?.abort();catalogController=undefined;balanceController?.abort();balanceController=undefined;proofs.clear();reads.clear()};
 const unsubscribe=subscribeSession(invalidate);if(typeof unsubscribe!=='function')throw Error('invalid_configuration');
 const senderOK=e=>active&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
 const request=async(session,path,body,signal)=>transport(serverOrigin+path,{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${session.token}`,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error',credentials:'omit',cache:'no-store',signal:path==='/api/admin/catalog'?(catalogTimeoutMs===null?signal:AbortSignal.any([signal,AbortSignal.timeout(catalogTimeoutMs)])):AbortSignal.timeout(10000)});
 const unavailable=()=>({status:'unavailable'});
 const handle=action=>async(event,...args)=>{
  if(!senderOK(event)||args.length!==1)return unavailable();let input;try{input=structuredClone(args[0])}catch{return unavailable()}
  const catalog=action==='catalog',read=action==='read',save=action==='save',list=action==='list';
  const exactRead=read&&exact(input,['connectionId','campaignId','groupId','productId'])&&uuid(input.connectionId)&&id(input.campaignId,'cmp')&&id(input.groupId,'grp')&&id(input.productId,'nad');
  if(list?!exact(input,['connectionId'])||!uuid(input.connectionId):catalog?!validCatalog(input):!exactRead&&!exact(input,save?['connectionId','productId','operationId','expectedRevision','settings']:['connectionId','productId'])||!uuid(input.connectionId)||!id(input.productId,'nad')||(save&&(!uuid(input.operationId)||!revision(input.expectedRevision)||input.expectedRevision>=Number.MAX_SAFE_INTEGER||!draft(input.settings))))return unavailable();
  const key=catalog?null:`${input.connectionId}:${input.productId}`,ticket=epoch;let proof,readTicket;
  if(!catalog&&writes.has(key))return unavailable();
  if(read){if(reads.size>=100&&!reads.has(key))return unavailable();readTicket=Symbol();reads.set(key,readTicket);proofs.delete(key)}
  if(save){proof=proofs.get(key);proofs.delete(key);reads.delete(key);if(!proof)return unavailable();writes.add(key)}
  const controller=catalog?new AbortController():null;
  // A background balance refresh must not cancel the product hierarchy read.
  if(controller&&input.action==='bizmoney'){
   balanceController?.abort();
   balanceController=controller;
  }else if(controller){
   catalogController?.abort();
   catalogController=controller;
  }
  try{
   const current=await getSession();if(!senderOK(event)||!validSession(current)){invalidate();return unavailable()}
   const session={actorId:current.actorId,sessionId:current.sessionId,token:current.token};const tokenDigest=createHash('sha256').update(session.token).digest('hex'),sessionKey=`${session.actorId}:${session.sessionId}:${tokenDigest}`;
   if(lastSessionKey!==undefined&&lastSessionKey!==sessionKey)invalidate();lastSessionKey=sessionKey;if(ticket!==epoch||controller?.signal.aborted)return unavailable();
   if(save&&(proof.actorId!==session.actorId||proof.sessionId!==session.sessionId||proof.tokenDigest!==tokenDigest||proof.revision!==input.expectedRevision))return unavailable();
   if(exactRead&&!ensureTargetFresh)return unavailable();
   if((read||save)&&ensureTargetFresh){const scope=exactRead?{connectionId:input.connectionId,campaignId:input.campaignId,groupId:input.groupId,productId:input.productId}:targetScopes.get(key);if(!scope||(await ensureTargetFresh({scope,session:{actorId:session.actorId,sessionId:session.sessionId}}))?.ok!==true)return unavailable();const a=await getSession();if(ticket!==epoch||!validSession(a)||a.actorId!==session.actorId||a.sessionId!==session.sessionId||a.token!==session.token)return unavailable();if(exactRead){if(targetScopes.size>=1000)targetScopes.clear();targetScopes.set(key,scope);}}
   const body=catalog?input:{action,...(exactRead?{connectionId:input.connectionId,productId:input.productId}:input),...(save?{generation:proof.generation}:{})};if(Buffer.byteLength(JSON.stringify(body),'utf8')>16384)return unavailable();
   const response=await request(session,catalog?'/api/admin/catalog':'/api/autobid-product-drafts',body,controller?.signal);
   if(controller?.signal.aborted)return unavailable();
   const data=await json(response,list?8388608:catalog?1048576:16384),after=await getSession();
   if(!senderOK(event)||ticket!==epoch||controller?.signal.aborted||!validSession(after)||after.actorId!==session.actorId||after.sessionId!==session.sessionId||after.token!==session.token)return unavailable();
   if(save&&response.status===409)return exact(data,['ok','reason'])&&data.ok===false&&data.reason==='version_conflict'?{status:'conflict'}:unavailable();
   if(response.status!==200)return unavailable();
   if(list)return exact(data,['ok','items'])&&data.ok===true&&Array.isArray(data.items)&&data.items.length<=1000&&new Set(data.items.map(x=>x.productId)).size===data.items.length&&data.items.every(x=>exact(x,['productId','campaignId','groupId','settings'])&&id(x.productId,'nad')&&nullable(v=>id(v,'cmp'),x.campaignId)&&nullable(v=>id(v,'grp'),x.groupId)&&(x.settings===null||draft(x.settings)))?{status:'ready',actorId:session.actorId,sessionId:session.sessionId,connectionId:input.connectionId,items:data.items}:unavailable();
   if(catalog&&input.action==='bizmoney'){
    if(!exact(data,['ok','amount'])||data.ok!==true||!(Number.isFinite(data.amount)&&Math.abs(Number(data.amount))<=Number.MAX_SAFE_INTEGER))return unavailable();
    return {status:'ready',actorId:session.actorId,sessionId:session.sessionId,connectionId:input.connectionId,amount:data.amount};
   }
   if(catalog){if(!exact(data,['ok','items','complete'])||data.ok!==true||data.complete!=='unknown'||!validItems(data.items,input.action))return unavailable();if(input.action==='products'){for(const item of data.items){if(targetScopes.size>=1000)targetScopes.clear();targetScopes.set(`${input.connectionId}:${item.id}`,{connectionId:input.connectionId,campaignId:input.campaignId,groupId:input.groupId,productId:item.id});}}return {status:'ready',actorId:session.actorId,sessionId:session.sessionId,connectionId:input.connectionId,items:data.items,complete:'unknown'};}
   if(read&&exact(data,['ok','mode','execution','budgetEnforced','generation','revision','settings'])&&data.ok===true&&data.mode==='draft_only'&&data.execution==='disabled'&&data.budgetEnforced===false&&uuid(data.generation)&&revision(data.revision)&&(data.settings===null||draft(data.settings))&&reads.get(key)===readTicket&&!writes.has(key)){
    if(proofs.size>=100&&!proofs.has(key))proofs.delete(proofs.keys().next().value);proofs.set(key,{actorId:session.actorId,sessionId:session.sessionId,tokenDigest,generation:data.generation,revision:data.revision});
    return {status:'ready',actorId:session.actorId,sessionId:session.sessionId,connectionId:input.connectionId,productId:input.productId,loadId:randomUUID(),revision:data.revision,settings:data.settings};
   }
   if(save&&exact(data,['ok','mode','execution','budgetEnforced','revision','replayed'])&&data.ok===true&&data.mode==='draft_only'&&data.execution==='disabled'&&data.budgetEnforced===false&&data.revision===input.expectedRevision+1&&typeof data.replayed==='boolean')return {status:'saved',revision:data.revision};
   return unavailable();
  }catch{return unavailable()}finally{if(controller&&catalogController===controller)catalogController=undefined;if(controller&&balanceController===controller)balanceController=undefined;if(read&&reads.get(key)===readTicket)reads.delete(key);if(save)writes.delete(key)}
 };
 try{for(const [channel,action] of [['admin-catalog:read','catalog'],['product-drafts:list','list'],['product-drafts:read','read'],['product-drafts:save','save']]){ipcMain.handle(channel,handle(action));channels.push(channel)}}catch(error){active=false;try{unsubscribe()}catch{}for(const channel of channels)ipcMain.removeHandler(channel);throw error}
 return()=>{if(!active)return;active=false;invalidate();try{unsubscribe()}catch{}for(const channel of channels)ipcMain.removeHandler(channel)};
}
/** Main-only exact hierarchy refresh. No renderer data can mint a receipt.
 * Successful evidence is reused for at most one minute of the server's five
 * minute proof; each use still checks the current authenticated identity. */
function createExactTargetFreshener({getSession,transport,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now}={}){
 if(![getSession,transport,now].every(x=>typeof x==='function'))throw Error('invalid_configuration');
 for(const origin of [serverOrigin,requestOrigin]){const u=new URL(origin);if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password)throw Error('invalid_configuration');}
 const cache=new Map(),pending=new Map();
 return async({scope,session}={})=>{
  if(!exact(scope,['connectionId','campaignId','groupId','productId'])||!uuid(scope.connectionId)||!id(scope.campaignId,'cmp')||!id(scope.groupId,'grp')||!id(scope.productId,'nad'))return {ok:false};
  const target={connectionId:scope.connectionId,campaignId:scope.campaignId,groupId:scope.groupId,productId:scope.productId};
  try{
   const before={...await getSession()};if(!validSession(before)||!Number.isSafeInteger(before.expiresAtMs)||before.expiresAtMs<=now()||session&&(before.actorId!==session.actorId||before.sessionId!==session.sessionId))return {ok:false};
   const key=[before.actorId,before.sessionId,...Object.values(target)].join(':'),stamp=createHash('sha256').update(before.token).digest('hex'),proof=cache.get(key);
   if(proof?.stamp===stamp&&proof.expiresAtMs===before.expiresAtMs&&now()>=proof.at&&now()-proof.at<60000)return {ok:true};
   const flightKey=key+':'+stamp+':'+before.expiresAtMs;
   const unchanged=after=>validSession(after)&&after.actorId===before.actorId&&after.sessionId===before.sessionId&&after.token===before.token&&after.expiresAtMs===before.expiresAtMs&&after.expiresAtMs>now();
   let flight=pending.get(flightKey);
   if(!flight){
    flight=(async()=>{
     try{
      const response=await transport(serverOrigin+'/api/autobid-target-refresh',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${before.token}`,'content-type':'application/json'},body:JSON.stringify(target),signal:AbortSignal.timeout(25000),redirect:'error',credentials:'omit',cache:'no-store'});
      const data=await json(response,4096),after=await getSession();
      if(response.status!==200||!exact(data,['ok',...Object.keys(target)])||data.ok!==true||Object.keys(target).some(k=>data[k]!==target[k])||!unchanged(after))return {ok:false};
      if(cache.size>=100)cache.clear();cache.set(key,{stamp,expiresAtMs:before.expiresAtMs,at:now()});return {ok:true};
     }catch{return {ok:false};}
    })();
    pending.set(flightKey,flight);
   }
   try{const result=await flight;return result.ok&&unchanged(await getSession())?{ok:true}:{ok:false};}
   finally{if(pending.get(flightKey)===flight)pending.delete(flightKey);}
  }catch{return {ok:false};}
 };
}
module.exports={installProductDataBridge,createExactTargetFreshener};
