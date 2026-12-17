'use strict';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const fields=['connectionId','campaignId','groupId','productId','profileId','expectedProfileRevision'];
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
function installProfilePreflightBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now,timeoutMs=60000}={}){
 if(!enabled)return()=>{};
 if(![getSession,subscribeSession,transport,now].every(f=>typeof f==='function')||typeof ipcMain?.handle!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>180000)throw Error('invalid_configuration');
 for(const origin of [serverOrigin,requestOrigin]){const u=new URL(origin);if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password)throw Error('invalid_configuration');}
 let active=true,epoch=0;const controllers=new Set();
 const off=subscribeSession(()=>{epoch++;for(const c of controllers)c.abort();});
 const valid=s=>uuid(s?.actorId)&&uuid(s.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token)&&Number.isSafeInteger(s.expiresAtMs)&&s.expiresAtMs>now();
 const sender=e=>active&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
 const check=async(e,input,...rest)=>{
  const fail=(reason='preflight_unavailable')=>({status:'unavailable',reason});
  if(rest.length||!sender(e)||!exact(input,fields)||!uuid(input.connectionId)||!uuid(input.profileId)||!['campaignId','groupId','productId'].every((k,i)=>typeof input[k]==='string'&&new RegExp(`^${['cmp','grp','nad'][i]}-[A-Za-z0-9-]{1,100}$`).test(input[k]))||!Number.isSafeInteger(input.expectedProfileRevision)||input.expectedProfileRevision<1)return fail();
  input=structuredClone(input);const ticket=epoch,c=new AbortController();controllers.add(c);let timer;
  try{return await Promise.race([(async()=>{
   const s=await getSession();if(!sender(e)||ticket!==epoch)return fail('authority_changed');if(!valid(s))return fail('session_unavailable');const session={...s};
   const response=await transport(serverOrigin+'/api/autobid-profile-preflight',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${session.token}`,'content-type':'application/json'},body:JSON.stringify(input),signal:c.signal,redirect:'error',credentials:'omit',cache:'no-store'});
   if([401,403,429].includes(response.status)){void response.body?.cancel().catch(()=>{});return fail(response.status===401?'session_unavailable':response.status===403?'permission_required':'preflight_rate_limited');}
   const reader=response.body?.getReader();if(!reader)return fail();let size=0;const chunks=[];try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>4096)throw Error('oversize');chunks.push(r.value);}}finally{void reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{}}
   const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))),after=await getSession();
   if(!sender(e)||c.signal.aborted||ticket!==epoch||!valid(after)||['actorId','sessionId','token','expiresAtMs'].some(k=>after[k]!==session[k]))return fail('authority_changed');
   if(response.status!==200||data.ok!==true)return fail(typeof data.reason==='string'&&/^[a-z_]{1,80}$/.test(data.reason)?data.reason:'preflight_unavailable');
   if(!exact(data,['ok','mode','profileId','profileRevision','checkedAtMs','individualBidSetupRequired'])||data.mode!=='read_only'||data.profileId!==input.profileId||data.profileRevision!==input.expectedProfileRevision||!Number.isSafeInteger(data.checkedAtMs)||data.checkedAtMs>now()||now()-data.checkedAtMs>60000||typeof data.individualBidSetupRequired!=='boolean')return fail();
   return {status:'ready',actorId:session.actorId,sessionId:session.sessionId,...input,...{profileRevision:data.profileRevision,mode:data.mode,checkedAtMs:data.checkedAtMs,individualBidSetupRequired:data.individualBidSetupRequired}};
  })(),new Promise(resolve=>{timer=setTimeout(()=>{resolve(fail('preflight_timeout'));c.abort();},timeoutMs);c.signal.addEventListener('abort',()=>resolve(fail('authority_changed')),{once:true});})]);}
  catch{return fail();}finally{clearTimeout(timer);c.abort();controllers.delete(c);}
 };
 ipcMain.handle('profile-execution:preflight',check);
 const dispose=()=>{active=false;epoch++;for(const c of controllers)c.abort();off?.();ipcMain.removeHandler('profile-execution:preflight');};
 dispose.check=check;return dispose;
}
module.exports={installProfilePreflightBridge};
