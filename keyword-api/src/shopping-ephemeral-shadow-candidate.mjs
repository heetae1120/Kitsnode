import {readLimitedJson} from './limited-json.mjs';
import {SHOPPING_SHADOW_POLICY} from '../../src/lib/shopping-shadow-consent-policy.mjs';
// One process/isolate only. Volatile state is not consent for real bidding.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const own=(x,keys)=>Object.keys(x).sort().join(',')===keys.sort().join(',');
const bid=x=>Number.isSafeInteger(x)&&x>=50&&x<=100000&&x%10===0;
const step=x=>Number.isSafeInteger(x)&&x>=10&&x<=100000&&x%10===0;
export function createEphemeralShadow({enabled=false,fixed,origin,verifySession,inspect,now=Date.now,randomId=()=>crypto.randomUUID(),ttlMs=15*60*1000}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 if(!fixed||!uuid(fixed.ownerId)||!uuid(fixed.connectionId)||typeof origin!=='string'||new URL(origin).origin!==origin||!origin.startsWith('https://')||typeof verifySession!=='function'||typeof inspect!=='function'||!Number.isInteger(ttlMs)||ttlMs<1000||ttlMs>900000)throw Error('invalid_configuration');
 const instanceId=randomId();if(!uuid(instanceId))throw Error('invalid_configuration');const expiresAt=now()+ttlMs;
 let consent=false,rule=null,running=false,revision=0,proposal=null;const operations=new Map();
 const handler=async req=>{
  const headers={'content-type':'application/json','cache-control':'no-store','vary':'Origin'};
  const reply=(status,value)=>new Response(JSON.stringify(value),{status,headers});
  if(req.headers.get('origin')!==origin)return reply(403,{error:'origin_denied'});headers['access-control-allow-origin']=origin;
  const url=new URL(req.url);if(url.pathname!=='/shopping-ephemeral-shadow'||url.search)return reply(404,{error:'not_found'});
  if(req.method==='OPTIONS'){const wanted=(req.headers.get('access-control-request-headers')||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);if(req.headers.get('access-control-request-method')!=='POST'||wanted.some(x=>!['authorization','content-type'].includes(x)))return reply(403,{error:'preflight_denied'});headers['access-control-allow-methods']='POST, OPTIONS';headers['access-control-allow-headers']='Authorization, Content-Type';if(req.headers.get('access-control-request-private-network')==='true')headers['access-control-allow-private-network']='true';return new Response(null,{status:204,headers});}
  if(req.method!=='POST')return reply(405,{error:'method_not_allowed'});
  if(now()>=expiresAt){consent=false;rule=null;running=false;proposal=null;operations.clear();return reply(410,{error:'expired',mode:'memory',execution:'disabled'});}
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(req.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{error:'unauthenticated'});
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers.get('content-type')||''))return reply(400,{error:'invalid_input'});
  let input;try{input=await readLimitedJson(req,2048)}catch{return reply(400,{error:'invalid_input'})}
  if(!input||Array.isArray(input)||typeof input!=='object')return reply(400,{error:'invalid_input'});
  try{
   const user=await verifySession(token);if(user?.id!==fixed.ownerId)return reply(403,{error:'unauthorized'});
   // Stop/revoke must remain available when catalog is down or the bounded
   // operation ledger is full. They never turn on or change a bid.
   if(['stop','revoke'].includes(input.action)){
    if(!own(input,['action','instanceId','operationId'])||!uuid(input.operationId)||input.instanceId!==instanceId)return reply(409,{error:'instance_changed'});
    const signature=JSON.stringify(input),previous=operations.get(input.operationId);if(previous&&previous.signature!==signature)return reply(409,{error:'operation_conflict'});
    let recorded=!!previous;
    if(!previous){running=false;proposal=null;if(input.action==='revoke')consent=false;revision++;if(operations.size<100){operations.set(input.operationId,{signature,applied:true});recorded=true;}}
    return reply(200,{ok:true,mode:'memory',execution:'disabled',instanceId,expiresAt,consent,state:running?'running':'stopped',revision,rule,proposal,currentBid:null,applied:true,operationRecorded:recorded});
   }
   const checked=await inspect(token,fixed);if(!checked||checked.ok!==true||!bid(checked.currentBid)||checked.inherited!==false){if(running){running=false;proposal=null;revision++}return reply(409,{error:'target_unavailable'});}
   const freshUser=await verifySession(token);if(freshUser?.id!==fixed.ownerId)return reply(403,{error:'unauthorized'});
   if(Number.isSafeInteger(checked.revision)&&freshUser.revision!==checked.revision){if(running){running=false;proposal=null;revision++}return reply(409,{error:'target_unavailable'});}
   if(now()>=expiresAt){consent=false;rule=null;running=false;proposal=null;operations.clear();return reply(410,{error:'expired',mode:'memory',execution:'disabled'});}
   const snapshot=()=>({ok:true,mode:'memory',execution:'disabled',instanceId,expiresAt,consent,state:running?'running':'stopped',revision,rule,proposal,currentBid:checked.currentBid});
   if(input.action==='status'&&own(input,['action']))return reply(200,snapshot());
   if(input.action==='operationStatus'&&own(input,['action','instanceId','operationId'])&&uuid(input.operationId)){if(input.instanceId!==instanceId)return reply(409,{error:'instance_changed'});return reply(200,{...snapshot(),operation:operations.has(input.operationId)?'completed':'unknown'});}
   if(!uuid(input.operationId)||input.instanceId!==instanceId)return reply(409,{error:'instance_changed'});
   const signature=JSON.stringify(input),previous=operations.get(input.operationId);if(previous){if(previous.signature!==signature)return reply(409,{error:'operation_conflict'});return reply(200,{...snapshot(),applied:previous.applied});}
   if(operations.size>=100)return reply(429,{error:'capacity_reached'});
   let applied=false;
   if(input.action==='consent'&&own(input,['action','instanceId','operationId','accepted','policyVersion','policyHash','expectedRevision'])&&input.accepted===true&&input.expectedRevision===revision&&input.policyVersion===SHOPPING_SHADOW_POLICY.version&&input.policyHash===SHOPPING_SHADOW_POLICY.sha256){consent=true;revision++;applied=true;}
   else if(input.action==='save'&&own(input,['action','instanceId','operationId','minBid','maxBid','maxChange','referenceBid','expectedRevision'])&&consent&&!running&&input.expectedRevision===revision&&bid(input.minBid)&&bid(input.maxBid)&&step(input.maxChange)&&bid(input.referenceBid)&&input.minBid<=input.maxBid){rule={minBid:input.minBid,maxBid:input.maxBid,maxChange:input.maxChange,referenceBid:input.referenceBid};revision++;applied=true;}
   else if(input.action==='start'&&own(input,['action','instanceId','operationId','expectedRevision'])&&freshUser.operator===true&&consent&&rule&&!running&&input.expectedRevision===revision&&checked.currentBid>=rule.minBid&&checked.currentBid<=rule.maxBid){const desired=Math.max(rule.minBid,Math.min(rule.maxBid,rule.referenceBid));proposal=checked.currentBid+Math.max(-rule.maxChange,Math.min(rule.maxChange,desired-checked.currentBid));running=true;revision++;applied=true;}
   else return reply(400,{error:'rejected'});
   operations.set(input.operationId,{signature,applied});return reply(200,{...snapshot(),applied});
  }catch{return reply(503,{error:'unavailable'})}
 };
 Object.defineProperties(handler,{instanceId:{value:instanceId},expiresAt:{value:expiresAt},invalidate:{value:()=>{if(running||consent){running=false;consent=false;proposal=null;revision++}}}});
 return handler;
}
