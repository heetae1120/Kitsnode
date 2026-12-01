import {readLimitedJson} from '../../keyword-api/src/limited-json.mjs';
// Draft only: the text and digest must be approved before any real collection.
export const POLICY=Object.freeze({version:'synthetic-shadow-v1',digest:'f09717530b4aad7492bfd24c131adc75019ca5ccd908ed3059795c45d484e170',text:'이 모의 시험은 선택한 쇼핑광고 상품의 정보를 조회하고 설정에 따른 입찰 제안만 계산합니다. 네이버의 실제 입찰가나 광고 집행을 변경하지 않습니다. 언제든 모의 작업을 중지하고 동의를 철회할 수 있습니다. 이 동의는 실제 자동입찰에 대한 동의가 아닙니다.\n'});
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const safeName=s=>typeof s==='string'&&s.length>0&&s.length<=100&&!/[\u0000-\u001f\u007f]/.test(s);
// verifySession must verify the bearer token and active auth.sessions; RPC is
// server-only and rechecks session, ownership, connection and revision in DB.
export function createMemberMockConsentHttp({enabled=false,origin,verifySession,allowRequest,loadScope,serviceClient}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 if(typeof origin!=='string'||!origin.startsWith('https://')||![verifySession,allowRequest,loadScope].every(f=>typeof f==='function')||typeof serviceClient?.rpc!=='function')throw Error('invalid_configuration');
 return async req=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,'vary':'Origin','x-content-type-options':'nosniff'};
  const reply=(status,data)=>new Response(JSON.stringify(data),{status,headers});
  if(req.headers.get('origin')!==origin)return reply(403,{ok:false});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(req.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(req.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  let body;try{body=await readLimitedJson(req,2048)}catch{return reply(400,{ok:false})}
  const view=exact(body,['action','scopeId'])&&body.action==='view';
  const accept=exact(body,['action','scopeId','operationId','revision','version','digest'])&&body.action==='accept'&&Number.isSafeInteger(body.revision)&&body.revision>=0;
  const revoke=exact(body,['action','scopeId','operationId','version','digest'])&&body.action==='revoke';
  if((!view&&!accept&&!revoke)||!uuid(body.scopeId)||(!view&&(!uuid(body.operationId)||body.version!==POLICY.version||body.digest!==POLICY.digest)))return reply(400,{ok:false});
  try{
   const actor=await verifySession(token);if(!uuid(actor?.id)||!uuid(actor?.sessionId))return reply(401,{ok:false});
   if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   if(view){
    const scope=await loadScope({userId:actor.id,sessionId:actor.sessionId,scopeId:body.scopeId});
    if(!scope||scope.ownerId!==actor.id||scope.scopeId!==body.scopeId||!Number.isSafeInteger(scope.revision)||scope.revision<0||![scope.campaign,scope.group,scope.product].every(safeName))return reply(409,{ok:false});
    const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId)return reply(401,{ok:false});
    return reply(200,{ok:true,mode:'shadow',execution:'disabled',scopeId:scope.scopeId,revision:scope.revision,campaign:scope.campaign,group:scope.group,product:scope.product,policy:POLICY});
   }
   const {data,error}=await serviceClient.rpc('autobid_test_member_consent',{p_user:actor.id,p_session:actor.sessionId,p_scope:body.scopeId,p_action:body.action,p_operation:body.operationId,p_revision:accept?body.revision:null,p_version:POLICY.version,p_digest:POLICY.digest});
   if(error||data?.ok!==true||data.mode!=='shadow'||data.execution!=='disabled')return reply(409,{ok:false});
   // Replay only means the operation was processed in the past, not that
   // consent is currently active. A separate authorized state read is needed.
   return reply(200,{ok:true,mode:'shadow',execution:'disabled',replayed:data.replayed===true});
  }catch{return reply(503,{ok:false})}
 };
}
