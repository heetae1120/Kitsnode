'use strict';
const {validExecutionControlState}=require('./execution-control-bridge.cjs');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const fields=['connectionId','campaignId','groupId','productId','profileId','expectedProfileRevision','operationId','expectedRuleId','expectedRuleVersion','expectedControlVersion'];
const validSession=(s,t)=>uuid(s?.actorId)&&uuid(s.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token)&&Number.isSafeInteger(s.expiresAtMs)&&s.expiresAtMs>t;
const sameSession=(a,b)=>a&&b&&['actorId','sessionId','token','expiresAtMs'].every(k=>a[k]===b[k]);
/** Private main-process resume path. No renderer IPC or stored credential. */
function createAdvertisingScheduleResumeClient({getSession,subscribeSession,transport,serverOrigin='https://review.invalid',requestOrigin='https://review.invalid',now=Date.now,timeoutMs=45000}={}){
 if(![getSession,subscribeSession,transport,now].every(f=>typeof f==='function')||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>45000)throw Error('invalid_schedule_resume');
 for(const value of [serverOrigin,requestOrigin]){const u=new URL(value);if(u.origin!==value||u.protocol!=='https:'||u.username||u.password)throw Error('invalid_schedule_resume');}
 let active=true,epoch=0;const controllers=new Set(),off=subscribeSession(()=>{epoch++;for(const c of controllers)c.abort();});
 if(typeof off!=='function')throw Error('invalid_schedule_resume');
 return Object.freeze({
  async resume(input){
   const fail=()=>({status:'unavailable',reason:'start_unconfirmed'});
   if(!active||!exact(input,fields)||!['connectionId','profileId','operationId','expectedRuleId'].every(k=>uuid(input[k]))||!id(input.campaignId,'cmp')||!id(input.groupId,'grp')||!id(input.productId,'nad')||!['expectedProfileRevision','expectedRuleVersion','expectedControlVersion'].every(k=>Number.isSafeInteger(input[k])&&input[k]>=0)||input.expectedProfileRevision<1)return fail();
   input=structuredClone(input);const ticket=epoch,controller=new AbortController();controllers.add(controller);let timer;
   try{const task=(async()=>{
    const current=await getSession();if(!active||!validSession(current,now())||ticket!==epoch)return fail();const s={...current};
    const response=await transport(serverOrigin+'/api/autobid-profile-execution',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${s.token}`,'content-type':'application/json'},body:JSON.stringify({action:'resume',...input}),signal:controller.signal,redirect:'error',credentials:'omit',cache:'no-store'});
    const reader=response?.body?.getReader();if(!reader)return fail();const chunks=[];let size=0;try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>32768)throw Error('oversize');chunks.push(part.value);}}finally{void reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{}}
    const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))),after=await getSession();
    if(!active||controller.signal.aborted||ticket!==epoch||!validSession(after,now())||!sameSession(s,after)||response.status!==200||response.redirected===true||!exact(value,['ok','profileId','profileRevision','state','automationState','advertisingChanged'])||value.ok!==true||value.profileId!==input.profileId||value.profileRevision!==input.expectedProfileRevision||value.automationState!=='awaiting_observations'||value.advertisingChanged!==false||!validExecutionControlState(value.state,now())||!value.state.running||value.state.ruleId!==input.expectedRuleId||value.state.ruleVersion!==input.expectedRuleVersion)return fail();
    return {status:'ready',actorId:s.actorId,sessionId:s.sessionId,connectionId:input.connectionId,productId:input.productId,profileId:value.profileId,profileRevision:value.profileRevision,state:value.state,automationState:value.automationState,advertisingChanged:false};
   })();const expired=new Promise(resolve=>{timer=setTimeout(()=>{controller.abort();resolve(fail());},timeoutMs);controller.signal.addEventListener('abort',()=>resolve(fail()),{once:true});});return await Promise.race([task,expired]);
   }catch{return fail();}finally{clearTimeout(timer);controller.abort();controllers.delete(controller);}
  },
  dispose(){active=false;epoch++;for(const c of controllers)c.abort();off();}
 });
}
module.exports={createAdvertisingScheduleResumeClient};
