import {AUTOBID_LIVE_CONSENT_DRAFT,isLiveConsentDraftAcceptance} from './autobid-live-consent-draft-candidate.mjs';
import {readLimitedJson} from './limited-json.mjs';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const keys=(v,expected)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===expected.length&&expected.every(k=>Object.hasOwn(v,k));

// Isolated, non-authorizing draft. Never mount this as actual user consent.
export function createLiveDraftConsentHttp({enabled=false,origin,fixedOwner,fixedScope,verifySession,allowRequest,clientForToken}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 if(origin!=='https://heetae1120.github.io'||![fixedOwner,fixedScope].every(uuid)||![verifySession,allowRequest,clientForToken].every(x=>typeof x==='function'))throw Error('invalid_configuration');
 return async req=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,'vary':'Origin'};
  const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
  if(req.headers.get('origin')!==origin)return reply(403,{ok:false});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(req.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(req.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  let body;try{body=await readLimitedJson(req,4096)}catch{return reply(400,{ok:false})}
  if(!keys(body,['action','operationId','scopeId','ruleVersion','policyVersion','policyHash','accepted'])||!uuid(body.operationId)||body.scopeId!==fixedScope||!['accept','revoke'].includes(body.action))return reply(400,{ok:false});
  const acceptance={scopeId:body.scopeId,ruleVersion:body.ruleVersion,policyVersion:body.policyVersion,policyHash:body.policyHash,accepted:body.accepted};
  if((body.action==='accept'&&!isLiveConsentDraftAcceptance(acceptance))||(body.action==='revoke'&&(!isLiveConsentDraftAcceptance({...acceptance,accepted:true})||body.accepted!==false)))return reply(400,{ok:false});
  try{
   if((await verifySession(token))?.id!==fixedOwner)return reply(401,{ok:false});
   if(await allowRequest(fixedOwner)!==true)return reply(429,{ok:false});
   const {data,error}=await clientForToken(token).rpc('autobid_live_draft_candidate',{p_operation:body.operationId,p_scope:fixedScope,p_action:body.action,p_revision:body.ruleVersion,p_version:AUTOBID_LIVE_CONSENT_DRAFT.version,p_hash:AUTOBID_LIVE_CONSENT_DRAFT.sha256});
   if(error||data?.ok!==true||data?.mode!=='draft_only')return reply(409,{ok:false});
   return reply(200,{ok:true,mode:'draft_only',execution:'disabled'});
  }catch{return reply(503,{ok:false});}
 };
}
