'use strict';
const scopeKeys=['connectionId','campaignId','groupId','productId'];
const maxObservationAgeMs=16*60*1000;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const session=s=>uuid(s?.actorId)&&uuid(s.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token);
function installKeywordPerformanceBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now}={}){
 if(!enabled)return()=>{};
 if(![getSession,subscribeSession,transport,now].every(x=>typeof x==='function')||!ipcMain?.handle||!ipcMain?.removeHandler||!webContents)throw Error('invalid_configuration');
 for(const origin of [serverOrigin,requestOrigin]){const url=new URL(origin);if(url.protocol!=='https:'||url.origin!==origin)throw Error('invalid_configuration');}
 let active=true,epoch=0;const pending=new Set(),controllers=new Set();const off=subscribeSession(()=>{epoch++;for(const c of controllers)c.abort();});if(typeof off!=='function')throw Error('invalid_configuration');
 const sender=e=>active&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
 ipcMain.handle('advertising-profiles:keywords',async(e,input,...rest)=>{
  const fail=reason=>({status:'unavailable',reason});
  if(!sender(e)||rest.length||!exact(input,scopeKeys)||!uuid(input.connectionId)||!['campaignId','groupId','productId'].every((k,i)=>typeof input[k]==='string'&&new RegExp('^'+['cmp','grp','nad'][i]+'-[A-Za-z0-9-]{1,100}$').test(input[k])))return fail('invalid_input');
  input=structuredClone(input);const key=JSON.stringify(input),ticket=epoch;if(pending.has(key))return fail('busy');pending.add(key);
  const controller=new AbortController();controllers.add(controller);const timer=setTimeout(()=>controller.abort(),40000);
  try{
   const before=await getSession();if(!sender(e)||ticket!==epoch||!session(before))return fail('unavailable');const identity={...before};
   const response=await transport(serverOrigin+'/api/autobid-keyword-performance',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${identity.token}`,'content-type':'application/json'},body:JSON.stringify(input),signal:controller.signal,redirect:'error',credentials:'omit',cache:'no-store'});
   const reader=response.body?.getReader();if(!reader)return fail('invalid_response');const chunks=[];let size=0;
   try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>1048576)throw Error('oversize');chunks.push(part.value);}}finally{void reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{}}
   const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))),after=await getSession();
   if(!sender(e)||ticket!==epoch||controller.signal.aborted||!session(after)||['actorId','sessionId','token','expiresAtMs'].some(k=>after[k]!==identity[k]))return fail('unavailable');
   if(response.status!==200||data.ok!==true)return fail(['rate_limited','timeout','access_denied'].includes(data.reason)?data.reason:'unavailable');
   const seen=new Set();
   if(!exact(data,['ok',...scopeKeys,'period','observedAtMs','limit','truncated','rows'])||scopeKeys.some(k=>data[k]!==input[k])||data.period!=='last30days'||data.limit!==1000||!Number.isSafeInteger(data.observedAtMs)||data.observedAtMs>now()||now()-data.observedAtMs>maxObservationAgeMs||!Array.isArray(data.rows)||data.rows.length>1000||data.truncated!==(data.rows.length===1000)||data.rows.some(row=>!exact(row,['keyword','impressions','clicks','cost','directConversionRate'])||typeof row.keyword!=='string'||!row.keyword.trim()||row.keyword.length>100||/[\u0000-\u001f\u007f]/.test(row.keyword)||seen.has(row.keyword)||!seen.add(row.keyword)||!['impressions','clicks','cost'].every(k=>Number.isSafeInteger(row[k])&&row[k]>=0)||!(row.directConversionRate===null||typeof row.directConversionRate==='number'&&Number.isFinite(row.directConversionRate)&&row.directConversionRate>=0)))return fail('invalid_response');
   return {status:'ready',actorId:identity.actorId,sessionId:identity.sessionId,...input,period:data.period,observedAtMs:data.observedAtMs,truncated:data.truncated,rows:data.rows};
  }catch{return fail(controller.signal.aborted?'timeout':'unavailable');}
  finally{clearTimeout(timer);controller.abort();controllers.delete(controller);pending.delete(key);}
 });
 return()=>{active=false;epoch++;for(const c of controllers)c.abort();off();ipcMain.removeHandler('advertising-profiles:keywords');};
}
module.exports={installKeywordPerformanceBridge};
