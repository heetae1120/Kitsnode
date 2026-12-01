import {readLimitedJson} from '../../keyword-api/src/limited-json.mjs';
import {validTimeWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
// Draft and implementation default OFF. Acceptance is never a writer grant.
export const POLICY=Object.freeze({version:'autobid-live-draft-v2',hash:'f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c',text:'본인은 아래 표시된 네이버 광고계정과 쇼핑 상품에 대해, 키츠노드가 표시된 요일·시간, PC·모바일 목표 순위, 입찰가 범위와 1회 최대 변경폭에 따라 실제 입찰가를 변경하도록 위임합니다. 광고비가 발생할 수 있으며 최대 입찰가는 일일 광고비 한도가 아닙니다. 목표 순위와 노출은 보장되지 않습니다. 해당 상품의 입찰은 키츠노드에서 관리하며 외부 변경이나 결과 확인 불가 시 자동입찰이 중지될 수 있습니다. 언제든 중지하거나 동의를 철회할 수 있습니다. 이미 네이버에 전송된 요청은 완료될 수 있고, 중지·철회는 광고 중단이나 기존 입찰가 복원을 뜻하지 않습니다.\n'});
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const safeName=s=>typeof s==='string'&&s.length>0&&s.length<=100&&!/[\u0000-\u001f\u007f]/.test(s);
const safeBid=x=>Number.isSafeInteger(x)&&x>=50&&x<=100000&&x%10===0;
// loadScope is trusted, owner-scoped and returns the exact immutable snapshot
// presented to the member; verifySession validates the token and session.
export function createLiveDraftConsentHttp({enabled=false,origin,verifySession,allowRequest,loadScope,serviceClient}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 if(typeof origin!=='string'||!origin.startsWith('https://')||![verifySession,allowRequest,loadScope].every(f=>typeof f==='function')||typeof serviceClient?.rpc!=='function')throw Error('invalid_configuration');
 return async req=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,'vary':'Origin','x-content-type-options':'nosniff'};
  const reply=(status,data)=>new Response(JSON.stringify(data),{status,headers});
  if(req.headers.get('origin')!==origin)return reply(403,{ok:false});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(req.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(req.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  let b;try{b=await readLimitedJson(req,16384)}catch{return reply(400,{ok:false})}
  const view=exact(b,['action','scopeId'])&&b.action==='view';
  const accept=exact(b,['action','scopeId','operationId','revision','terms','version','hash'])&&b.action==='accept'&&Number.isSafeInteger(b.revision)&&b.revision>=0&&b.terms&&typeof b.terms==='object'&&!Array.isArray(b.terms)&&b.terms.scopeId===b.scopeId&&b.terms.revision===b.revision;
  const revoke=exact(b,['action','scopeId','operationId','version','hash'])&&b.action==='revoke';
  if((!view&&!accept&&!revoke)||!uuid(b.scopeId)||(!view&&(!uuid(b.operationId)||b.version!==POLICY.version||b.hash!==POLICY.hash)))return reply(400,{ok:false});
  try{
   const user=await verifySession(token);if(!uuid(user?.id)||!uuid(user?.sessionId))return reply(401,{ok:false});
   if(await allowRequest(user.id)!==true)return reply(429,{ok:false});
   if(view){
    const s=await loadScope({userId:user.id,sessionId:user.sessionId,scopeId:b.scopeId});
    if(!s||s.ownerId!==user.id||s.scopeId!==b.scopeId||!Number.isSafeInteger(s.revision)||s.revision<0||![s.account,s.campaign,s.group,s.product].every(safeName)||!safeBid(s.minBid)||!safeBid(s.maxBid)||s.minBid>s.maxBid||!Number.isSafeInteger(s.maxChange)||s.maxChange<10||s.maxChange>100000||s.maxChange%10!==0||!validTimeWindows(s.windows,s.minBid,s.maxBid))return reply(409,{ok:false});
    const after=await verifySession(token);if(after?.id!==user.id||after?.sessionId!==user.sessionId)return reply(401,{ok:false});
    return reply(200,{ok:true,mode:'draft_only',execution:'disabled',terms:{scopeId:s.scopeId,revision:s.revision,account:s.account,campaign:s.campaign,group:s.group,product:s.product,minBid:s.minBid,maxBid:s.maxBid,maxChange:s.maxChange,windows:s.windows},policy:POLICY});
   }
   const {data,error}=await serviceClient.rpc('autobid_live_consent_review',{p_user:user.id,p_session:user.sessionId,p_scope:b.scopeId,p_action:b.action,p_operation:b.operationId,p_revision:accept?b.revision:null,p_terms:accept?b.terms:null,p_version:POLICY.version,p_hash:POLICY.hash});
   if(error||data?.ok!==true||data.mode!=='draft_only'||data.execution!=='disabled')return reply(409,{ok:false});
   return reply(200,{ok:true,mode:'draft_only',execution:'disabled',replayed:data.replayed===true});
  }catch{return reply(503,{ok:false})}
 };
}
