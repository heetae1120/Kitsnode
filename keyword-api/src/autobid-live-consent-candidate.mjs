import {createActiveSessionVerifier} from '../../supabase/functions/kitsnode-ad-api/src/invite-active-session.mjs';
import {validTimeWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
import {readLimitedJson} from './limited-json.mjs';

// Review draft; approval of final wording and operational activation are separate.
export const LIVE_CONSENT_DRAFT=Object.freeze({version:'autobid-live-draft-v2',hash:'f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c',text:'본인은 아래 표시된 네이버 광고계정과 쇼핑 상품에 대해, 키츠노드가 표시된 요일·시간, PC·모바일 목표 순위, 입찰가 범위와 1회 최대 변경폭에 따라 실제 입찰가를 변경하도록 위임합니다. 광고비가 발생할 수 있으며 최대 입찰가는 일일 광고비 한도가 아닙니다. 목표 순위와 노출은 보장되지 않습니다. 해당 상품의 입찰은 키츠노드에서 관리하며 외부 변경이나 결과 확인 불가 시 자동입찰이 중지될 수 있습니다. 언제든 중지하거나 동의를 철회할 수 있습니다. 이미 네이버에 전송된 요청은 완료될 수 있고, 중지·철회는 광고 중단이나 기존 입찰가 복원을 뜻하지 않습니다.\n'});
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const name=s=>typeof s==='string'&&s.length>0&&s.length<=100&&!/[\u0000-\u001f\u007f]/.test(s);
const bid=x=>Number.isSafeInteger(x)&&x>=50&&x<=100000&&x%10===0;
const validTerms=(t,scope)=>exact(t,['scopeId','revision','account','campaign','group','product','minBid','maxBid','maxChange','windows'])&&t.scopeId===scope&&Number.isSafeInteger(t.revision)&&t.revision>=0&&[t.account,t.campaign,t.group,t.product].every(name)&&bid(t.minBid)&&bid(t.maxBid)&&t.minBid<=t.maxBid&&Number.isSafeInteger(t.maxChange)&&t.maxChange>=10&&t.maxChange<=100000&&t.maxChange%10===0&&validTimeWindows(t.windows,t.minBid,t.maxBid);

// Default OFF. No endpoint registration, secrets, provider access or writer.
// Required server-only DB RPC contract (not provided by this module):
// - kits_autobid_live_consent_view_candidate verifies current session/ownership
//   and returns {ok:true,mode:'draft_only',execution:'disabled',terms} from the
//   canonical rule and connection, or rejects. No client-provided labels.
// - kits_autobid_live_consent_change_candidate rechecks session, ownership,
//   deletion, connection and canonical terms under the common lock order. It
//   records exact displayed terms/policy with an idempotent operation and
//   rejects stale versions. Revoke must not depend on an old rule revision.
// These RPC names are intentionally not wired to isolated review fixtures.
// Actual implementation, audit retention, disconnect/withdraw fencing, final
// policy approval and authorization tests are required before mounting.
export function createLiveConsentCandidate({enabled=false,origin,authClient,serviceClient,allowRequest}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let parsedOrigin;try{parsedOrigin=new URL(origin)}catch{throw Error('invalid_configuration')}
 if(parsedOrigin.protocol!=='https:'||parsedOrigin.origin!==origin||typeof serviceClient?.rpc!=='function'||typeof allowRequest!=='function')throw Error('invalid_configuration');
 const verifySession=createActiveSessionVerifier({authClient,isActive:async({userId,sessionId})=>{const {data,error}=await serviceClient.rpc('kits_invite_active_session',{p_user:userId,p_session:sessionId});return !error&&data===true}});
 return async req=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,'vary':'Origin','x-content-type-options':'nosniff'};
  const reply=(status,data)=>new Response(JSON.stringify(data),{status,headers});
  if(req.headers.get('origin')!==origin)return reply(403,{ok:false});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(req.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(req.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  let b;try{b=await readLimitedJson(req,16384)}catch{return reply(400,{ok:false})}
  const list=exact(b,['action'])&&b.action==='list';
  const view=exact(b,['action','scopeId'])&&b.action==='view';
  const accept=exact(b,['action','scopeId','operationId','accepted','terms','version','hash'])&&b.action==='accept'&&b.accepted===true&&validTerms(b.terms,b.scopeId);
  const revoke=exact(b,['action','scopeId','operationId','accepted'])&&b.action==='revoke'&&b.accepted===false;
  if((!list&&!view&&!accept&&!revoke)||(!list&&!uuid(b.scopeId))||((accept||revoke)&&!uuid(b.operationId))||(accept&&(b.version!==LIVE_CONSENT_DRAFT.version||b.hash!==LIVE_CONSENT_DRAFT.hash)))return reply(400,{ok:false});
  try{
   const actor=await verifySession(token);if(!actor)return reply(401,{ok:false});
   if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   if(list){
    const {data,error}=await serviceClient.rpc('kits_autobid_live_consent_list_candidate',{p_user:actor.id,p_session:actor.sessionId});
    const scopes=data?.scopes;
    if(error||data?.ok!==true||data.mode!=='draft_only'||data.execution!=='disabled'||!Array.isArray(scopes)||scopes.length>100||scopes.some(s=>!exact(s,['scopeId','account','campaign','group','product'])||!uuid(s.scopeId)||![s.account,s.campaign,s.group,s.product].every(name))||new Set(scopes.map(s=>s.scopeId)).size!==scopes.length)return reply(409,{ok:false});
    const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId)return reply(401,{ok:false});
    return reply(200,{ok:true,mode:'draft_only',execution:'disabled',scopes});
   }
   if(view){
    const {data,error}=await serviceClient.rpc('kits_autobid_live_consent_view_candidate',{p_user:actor.id,p_session:actor.sessionId,p_scope:b.scopeId});
    if(error||data?.ok!==true||data.mode!=='draft_only'||data.execution!=='disabled'||!validTerms(data.terms,b.scopeId))return reply(409,{ok:false});
    const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId)return reply(401,{ok:false});
    return reply(200,{ok:true,mode:'draft_only',execution:'disabled',terms:data.terms,policy:LIVE_CONSENT_DRAFT});
   }
   const {data,error}=await serviceClient.rpc('kits_autobid_live_consent_change_candidate',{p_user:actor.id,p_session:actor.sessionId,p_scope:b.scopeId,p_action:b.action,p_operation:b.operationId,p_terms:accept?b.terms:null,p_version:LIVE_CONSENT_DRAFT.version,p_hash:LIVE_CONSENT_DRAFT.hash});
   if(error||data?.ok!==true||data.mode!=='draft_only'||data.execution!=='disabled')return reply(409,{ok:false});
   // A replay confirms a previous operation only; it never means currently active.
   return reply(200,{ok:true,mode:'draft_only',execution:'disabled',replayed:data.replayed===true});
  }catch{return reply(503,{ok:false})}
 };
}
