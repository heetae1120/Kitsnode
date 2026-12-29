'use strict';
const {validExecutionControlState}=require('./execution-control-bridge.cjs');
const {installProfilePreflightBridge}=require('./profile-preflight-bridge.cjs');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
function installProfileExecutionBridge({enabled=false,ipcMain,webContents,getSession,subscribeSession,transport,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now,timeoutMs=180000,onStarted,armAdvertisingSchedule,prepareAdvertisingForStart}={}){
 if(!enabled)return()=>{};if(![getSession,subscribeSession,transport,now].every(x=>typeof x==='function')||typeof ipcMain?.handle!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>180000)throw Error('invalid_configuration');
 for(const origin of [serverOrigin,requestOrigin]){const u=new URL(origin);if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password)throw Error('invalid_configuration');}
 const validSession=s=>uuid(s?.actorId)&&uuid(s.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token)&&Number.isSafeInteger(s.expiresAtMs)&&s.expiresAtMs>now();
 const disposePreflight=installProfilePreflightBridge({enabled,ipcMain,webContents,getSession,subscribeSession,transport,serverOrigin,requestOrigin,now,timeoutMs:Math.min(timeoutMs,60000)});
 let active=true,epoch=0;const pending=new Set(),controllers=new Set();const off=subscribeSession(()=>{epoch++;for(const c of controllers)c.abort();});
 const sender=e=>active&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame?.url==='kitsadmin://ui/index.html'&&!webContents.isDestroyed();
 ipcMain.handle('profile-execution:start',async(e,input,...rest)=>{
  let advertisingPrepared=false;
  const fail=(reason='unavailable')=>({status:'unavailable',reason});
  const fields=['connectionId','campaignId','groupId','productId','profileId','expectedProfileRevision','operationId'];
  if(rest.length||!sender(e)||!(exact(input,fields)||exact(input,[...fields,'manageAdvertising'])&&input.manageAdvertising===true||exact(input,[...fields,'manageAdvertising','reservationOnly'])&&input.manageAdvertising===true&&input.reservationOnly===true)||!uuid(input.connectionId)||!uuid(input.profileId)||!uuid(input.operationId)||!id(input.campaignId,'cmp')||!id(input.groupId,'grp')||!id(input.productId,'nad')||!Number.isSafeInteger(input.expectedProfileRevision)||input.expectedProfileRevision<1)return fail();
  if(input.manageAdvertising===true&&(typeof armAdvertisingSchedule!=='function'||typeof prepareAdvertisingForStart!=='function'))return fail('schedule_not_ready');
  input=structuredClone(input);const key=input.connectionId+':'+input.groupId,ticket=epoch;if(pending.has(key))return fail('busy');pending.add(key);const controller=new AbortController();controllers.add(controller);let timer;
  try{const work=async()=>{const initial=await getSession();if(!sender(e)||ticket!==epoch||!validSession(initial))return fail();const s={...initial};
    const inspection=await disposePreflight.check(e,Object.fromEntries(fields.filter(k=>k!=='operationId').map(k=>[k,input[k]])));const inspectedSession=await getSession();
    if(!sender(e)||controller.signal.aborted||ticket!==epoch||!validSession(inspectedSession)||['actorId','sessionId','token','expiresAtMs'].some(k=>inspectedSession[k]!==s[k]))return fail('start_unconfirmed');
    if(inspection?.status!=='ready')return fail(inspection?.reason??'preflight_unavailable');
    if(input.manageAdvertising===true){const prepared=await prepareAdvertisingForStart({session:structuredClone(s),input:structuredClone(input),signal:controller.signal});const checked=await getSession();if(!sender(e)||controller.signal.aborted||ticket!==epoch||!validSession(checked)||['actorId','sessionId','token','expiresAtMs'].some(k=>checked[k]!==s[k]))return fail('start_unconfirmed');if(prepared?.ok!==true)return fail(['ad_off','campaign_schedule_conflict','campaign_unavailable','campaign_busy','campaign_on_unconfirmed','group_unavailable','group_on_unconfirmed','profile_changed','expired_schedule','reservation_time_passed'].includes(prepared?.reason)?prepared.reason:'campaign_on_unconfirmed');advertisingPrepared=prepared.advertisingPrepared===true;}
    const body=Object.fromEntries(fields.map(k=>[k,input[k]]));
    const response=await transport(serverOrigin+'/api/autobid-profile-execution',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${s.token}`,'content-type':'application/json'},body:JSON.stringify({action:'start',...body,...(input.reservationOnly?{reservationOnly:true}:{})}),signal:controller.signal,redirect:'error',credentials:'omit',cache:'no-store'});const reader=response.body?.getReader();if(!reader)return fail();let size=0;const chunks=[];try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>32768)throw Error('oversize');chunks.push(r.value);}}finally{void reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{}}
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))),after=await getSession();if(!sender(e)||controller.signal.aborted||ticket!==epoch||!validSession(after)||after.actorId!==s.actorId||after.sessionId!==s.sessionId||after.token!==s.token||after.expiresAtMs!==s.expiresAtMs)return fail('start_unconfirmed');
    if(response.status!==200||data.ok!==true)return advertisingPrepared?fail('advertising_prepared_start_unconfirmed'):fail(typeof data.reason==='string'&&/^[a-z_]{1,80}$/.test(data.reason)?data.reason:'start_unconfirmed');
    if(!exact(data,['ok','profileId','profileRevision','state','automationState','advertisingChanged'])||data.profileId!==input.profileId||data.profileRevision!==input.expectedProfileRevision||!['awaiting_observations','reserved'].includes(data.automationState)||data.advertisingChanged!==false||!validExecutionControlState(data.state,now())||!(data.automationState==='awaiting_observations'&&data.state.running===true||input.manageAdvertising===true&&data.automationState==='reserved'&&data.state.running===false&&!data.state.inFlight))return fail('start_unconfirmed');
    const ready={status:'ready',actorId:s.actorId,sessionId:s.sessionId,connectionId:input.connectionId,productId:input.productId,profileId:data.profileId,profileRevision:data.profileRevision,state:data.state,automationState:data.automationState,advertisingChanged:false};
    try{if(data.automationState!=='reserved')onStarted?.({session:structuredClone(s),input:structuredClone(body),response:structuredClone(ready)});}catch{}
    if(input.manageAdvertising===true){
     let armed=false,schedulePhase;try{const arm=await armAdvertisingSchedule({session:structuredClone(s),input:structuredClone(input),response:structuredClone(ready)});armed=arm?.ok===true;if(['running','off_confirmed','hold','disarmed'].includes(arm?.phase))schedulePhase=arm.phase;}catch{}
     const current=await getSession();if(controller.signal.aborted||ticket!==epoch||!validSession(current)||current.actorId!==s.actorId||current.sessionId!==s.sessionId||current.token!==s.token||current.expiresAtMs!==s.expiresAtMs)return fail('start_unconfirmed');
     return {...ready,advertisingScheduleArmed:armed,...(schedulePhase?{advertisingSchedulePhase:schedulePhase}:{})};
    }
    return ready;};
   const expired=new Promise(resolve=>{timer=setTimeout(()=>{resolve(fail('start_unconfirmed'));controller.abort();},timeoutMs);controller.signal.addEventListener('abort',()=>resolve(fail('start_unconfirmed')),{once:true});});return await Promise.race([work(),expired]);
  }catch{return fail('start_unconfirmed');}finally{clearTimeout(timer);controller.abort();controllers.delete(controller);pending.delete(key);}
 });
 return()=>{active=false;epoch++;for(const c of controllers)c.abort();off?.();disposePreflight();ipcMain.removeHandler('profile-execution:start');};
}
module.exports={installProfileExecutionBridge};
