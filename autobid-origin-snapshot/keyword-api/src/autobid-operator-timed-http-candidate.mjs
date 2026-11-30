import {readLimitedJson} from './limited-json.mjs';
import {validTimeWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';

// Mock-only unmounted boundary. Scope is chosen by trusted server config and
// the injected reader/writer must enforce administrator assignment in DB.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export function createOperatorTimedHttp({enabled=false,origin,ruleId,verifySession,allowRequest,readStrategy,saveStrategy}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404});
 if(origin!=='https://heetae1120.github.io'||!uuid(ruleId)||![verifySession,allowRequest,readStrategy,saveStrategy].every(x=>typeof x==='function'))throw TypeError('invalid_configuration');
 return async req=>{
  const headers={'cache-control':'no-store','content-type':'application/json','access-control-allow-origin':origin,'vary':'Origin','x-content-type-options':'nosniff'};
  const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
  if(req.headers.get('origin')!==origin)return reply(403,{ok:false});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(req.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(req.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  if(Number(req.headers.get('content-length')||0)>16384)return reply(413,{ok:false});
  let body;try{body=await readLimitedJson(req,16384)}catch{return reply(400,{ok:false})}
  const load=exact(body,['action'])&&body.action==='load';
  const save=exact(body,['action','operationId','windows','expectedVersion','expectedControlVersion'])&&body.action==='save'&&uuid(body.operationId)&&validTimeWindows(body.windows,50,100000)&&[body.expectedVersion,body.expectedControlVersion].every(x=>Number.isSafeInteger(x)&&x>=0);
  if(!load&&!save)return reply(400,{ok:false});
  try{
   const actor=await verifySession(token);if(!uuid(actor?.id))return reply(401,{ok:false});
   if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   const result=load?await readStrategy({token,ruleId}):await saveStrategy({token,ruleId,operationId:body.operationId,windows:body.windows,expectedVersion:body.expectedVersion,expectedControlVersion:body.expectedControlVersion});
   if(result?.ok!==true||result.mode!=='shadow'||result.execution!=='disabled')return reply(result?.reason==='unauthorized'?403:409,{ok:false});
   if(save)return reply(200,{ok:true,mode:'shadow',execution:'disabled'});
   const {revision,controlVersion,minBid,maxBid,running,strategy}=result;
   if(![revision,controlVersion].every(x=>Number.isSafeInteger(x)&&x>=0)||!Number.isSafeInteger(minBid)||!Number.isSafeInteger(maxBid)||minBid<50||maxBid>100000||minBid>maxBid||minBid%10||maxBid%10||typeof running!=='boolean'||(strategy!==null&&(strategy?.timezone!=='Asia/Seoul'||strategy?.version!==1||!validTimeWindows(strategy?.windows,minBid,maxBid))))return reply(503,{ok:false});
   const safeStrategy=strategy===null?null:{version:1,timezone:'Asia/Seoul',windows:strategy.windows.map(({day,startMinute,endMinute,pcRank,mobileRank,maxBid})=>({day,startMinute,endMinute,pcRank,mobileRank,maxBid}))};
   return reply(200,{ok:true,mode:'shadow',execution:'disabled',revision,controlVersion,minBid,maxBid,running,strategy:safeStrategy});
  }catch{return reply(503,{ok:false})}
 };
}
