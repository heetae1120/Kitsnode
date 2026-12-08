import {readStrictRequestJson} from './advertiser-request-json.mjs';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const key=x=>typeof x==='string'&&/^(업체정보\.json|설정\/저장설정\.json|운영일정\/시간표\.json|보고서\/\d{4}-\d{2}-\d{2}\.(json|md)|실행기록\/\d{4}-\d{2}-\d{2}(-\d{1,16}-[a-f0-9-]{36})?\.json|실행기록\/노출관측\/\d{4}-\d{2}-\d{2}-[a-f0-9-]{36}\.json)$/.test(x);
export function validSupervisionRequest(x){
 if(!uuid(x?.connectionId))return false;
 if(x.action==='list')return exact(x,['action','connectionId']);
 if(x.action==='read')return exact(x,['action','connectionId','producerId','key'])&&uuid(x.producerId)&&key(x.key);
 return x.action==='push'&&exact(x,['action','connectionId','producerId','generation','documents'])&&uuid(x.producerId)&&uuid(x.generation)&&Array.isArray(x.documents)&&x.documents.length>0&&x.documents.length<=16&&x.documents.every(d=>exact(d,['key','content'])&&key(d.key)&&typeof d.content==='string'&&Buffer.byteLength(d.content)<=4194304&&!d.content.includes('\u0000'))&&Buffer.byteLength(JSON.stringify(x))<=4400000;
}
export function createSupervisionDocumentsStore({pool,trustedAdminActorId}){
 return {async call({actor,input}){
  try{actor=structuredClone(actor);input=structuredClone(input);}catch{return null;}
  if(!uuid(actor?.id)||actor.id!==trustedAdminActorId||!uuid(actor.sessionId)||!Number.isSafeInteger(actor.expiresAtMs)||!validSupervisionRequest(input))return null;
  let db,begun=false;
  try{db=await pool.connect();await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s';SET LOCAL statement_timeout='10s'");
   const value=(await db.query('SELECT kitsnode_autobid_admin.supervision_documents($1,$2,$3,$4::jsonb) AS value',[actor.id,actor.sessionId,actor.expiresAtMs,JSON.stringify(input)])).rows[0]?.value;
   if(value?.ok!==true)throw Error('unavailable');
   const active=(await db.query('SELECT kitsnode_autobid_admin.session_active($1,$2,$3) AND EXISTS(SELECT FROM kitsnode_autobid_admin.connections WHERE id=$4 AND active AND read_allowed AND delegation_generation=$5 AND delegation_expires_at>clock_timestamp()) AS active',[actor.id,actor.sessionId,actor.expiresAtMs,input.connectionId,value.generation])).rows[0]?.active;
   if(!active)throw Error('unavailable');await db.query('COMMIT');begun=false;return value;
  }catch{return null;}finally{if(begun)try{await db.query('ROLLBACK');}catch{}db?.release();}
 }};
}
export function createSupervisionDocumentsHttp({origin,verifySession,verifyOperator,allowRequest,store}){
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,vary:'Origin','x-content-type-options':'nosniff'},reply=(s,x)=>new Response(JSON.stringify(x),{status:s,headers});
  if(request.headers.get('origin')!==origin)return reply(403,{ok:false});
  const url=new URL(request.url);if(url.pathname!=='/api/autobid-supervision-documents'||url.search)return reply(404,{ok:false});
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(request.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')??'')?.[1];if(!token)return reply(401,{ok:false});
  try{
   const actor=await verifySession(token);if(!actor)return reply(401,{ok:false});if(!await verifyOperator(actor.id))return reply(403,{ok:false});if(!await allowRequest(actor.id))return reply(429,{ok:false});
   if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')??''))return reply(400,{ok:false});
   const input=await readStrictRequestJson(request,4400000);if(!validSupervisionRequest(input))return reply(400,{ok:false});
   const result=await store.call({actor,input});if(!result)return reply(409,{ok:false});
   const latest=await verifySession(token);if(latest?.id!==actor.id||latest?.sessionId!==actor.sessionId||!await verifyOperator(actor.id))return reply(401,{ok:false});
   return reply(200,result);
  }catch{return reply(503,{ok:false});}
 };
}
