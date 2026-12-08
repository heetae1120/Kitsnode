'use strict';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const valid=s=>uuid(s?.actorId)&&uuid(s?.sessionId)&&typeof s?.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
async function boundedJson(response){
  if(response?.status!==200||!response.body?.getReader)throw Error('unavailable');
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384)throw Error('unavailable');chunks.push(value);}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
  finally{try{await reader.cancel();}catch{}reader.releaseLock();}
}
/** Main-only authenticated account list. All account authority remains server
 * owned. Renderer receives scope identifiers/labels, never API/session keys. */
function installAdminDataBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,
  serverOrigin='https://review.invalid',requestOrigin='https://review.invalid'}={}) {
  if(enabled!==true)return()=>{};
  if(typeof ipcMain?.handle!=='function'||typeof ipcMain?.removeHandler!=='function'||!webContents
    ||![getSession,subscribeSession,transport].every(x=>typeof x==='function'))throw Error('invalid_configuration');
  for(const value of [serverOrigin,requestOrigin]){let u;try{u=new URL(value);}catch{throw Error('invalid_configuration');}if(u.protocol!=='https:'||u.origin!==value||u.username||u.password)throw Error('invalid_configuration');}
  let active=true,epoch=0;const unsubscribe=subscribeSession(()=>{epoch++;});
  if(typeof unsubscribe!=='function')throw Error('invalid_configuration');
  const senderOK=event=>active&&event?.sender===webContents&&event.senderFrame===webContents.mainFrame&&event.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
  const list=async(event,...args)=>{
    if(args.length||!senderOK(event))return {status:'unavailable'};
    const ticket=epoch;
    try{
      const session=await getSession();if(!valid(session)||ticket!==epoch||!senderOK(event))return {status:'unavailable'};
      const before={actorId:session.actorId,sessionId:session.sessionId,token:session.token};
      const response=await transport(`${serverOrigin}/api/advertiser-accounts`,{method:'POST',
        headers:{origin:requestOrigin,authorization:`Bearer ${before.token}`,'content-type':'application/json'},
        body:'{"action":"list","cursor":null}',redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(10000)});
      const data=await boundedJson(response),after=await getSession();
      if(ticket!==epoch||!senderOK(event)||!valid(after)||after.actorId!==before.actorId||after.sessionId!==before.sessionId||after.token!==before.token)return {status:'unavailable'};
      if(!exact(data,['ok','items','nextCursor'])||data.ok!==true||data.nextCursor!==null||!Array.isArray(data.items)||data.items.length>100
        ||data.items.some(x=>!(exact(x,['connectionId','accountSuffix'])||exact(x,['connectionId','accountSuffix','delegationExpired'])&&x.delegationExpired===true||exact(x,['connectionId','accountSuffix','adAccountId','customerId'])||exact(x,['connectionId','accountSuffix','adAccountId','customerId','delegationExpired'])&&x.delegationExpired===true)||Object.hasOwn(x,'adAccountId')&&(!/^[1-9][0-9]{0,15}$/.test(x.adAccountId)||!/^[1-9][0-9]{0,15}$/.test(x.customerId))||!uuid(x.connectionId)||(x.accountSuffix!==null&&!/^\d{4}$/.test(x.accountSuffix)))
        ||new Set(data.items.map(x=>x.connectionId)).size!==data.items.length)return {status:'unavailable'};
      return {status:'ready',actorId:before.actorId,sessionId:before.sessionId,items:data.items.map(x=>({scopeId:x.connectionId,...(x.adAccountId?{adAccountId:x.adAccountId,customerId:x.customerId}:{}),name:(x.accountSuffix===null?'광고계정':`광고계정 · ${x.accountSuffix}`)+(x.delegationExpired===true?' · 권한 만료':'')}))};
    }catch{return {status:'unavailable'};}
  };
  try{ipcMain.handle('admin-accounts:list',list);}catch(error){active=false;try{unsubscribe();}catch{}throw error;}
  const dispose=()=>{if(!active)return;active=false;try{unsubscribe();}catch{}ipcMain.removeHandler('admin-accounts:list');};
  dispose.read=list;return dispose;
}
module.exports={installAdminDataBridge};
