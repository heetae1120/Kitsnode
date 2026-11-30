// Pilot adapter. Mount in the trusted backend, not in the static web bundle.
import {createTemporaryCredentialService} from './member-temporary-credential.mjs';
import {createD1TemporaryCredentialStore} from './member-temporary-credential-store.mjs';

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noCache = {'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer', Vary:'Origin'};
const bodyLimit = 2048;
function httpsOrigin(value) {
 const u = new URL(value);
 if(u.protocol!=='https:' || u.origin!==value) throw Error('reset_pilot_origin_invalid');
 return u.origin;
}
async function readJson(request) {
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json' || !request.body) return null;
 const reader=request.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
 let n=0, serialized='';
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   n+=value.byteLength;
   if(n>bodyLimit){await reader.cancel();return null;}
   serialized+=decoder.decode(value,{stream:true});
  }
  const parsed=JSON.parse(serialized+decoder.decode());
  return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:null;
 }catch{return null;}
 finally{reader.releaseLock();}
}

export function createTemporaryCredentialPilot(options={}) {
 if(options.enabled!==true) return async()=>Response.json({status:'unavailable'},{status:404,headers:noCache});
 const {db,pepper,now,intranetOrigin,memberOrigin,resolveActor,authorizeMaster,eligibleMember,sendCredential,changePassword,consumeBudget,pilotMemberIds}=options;
 const staff=httpsOrigin(intranetOrigin), member=httpsOrigin(memberOrigin);
 if(staff===member || !Array.isArray(pilotMemberIds) || !pilotMemberIds.length ||
    !pilotMemberIds.every(value=>typeof value==='string'&&id.test(value)) ||
    ![resolveActor,authorizeMaster,eligibleMember,sendCredential,changePassword,consumeBudget].every(fn=>typeof fn==='function'))throw Error('reset_pilot_misconfigured');
 const allowed=new Set(pilotMemberIds);
 const service=createTemporaryCredentialService({
  store:createD1TemporaryCredentialStore(db),pepper,now,authorizeMaster,sendCredential,changePassword,
  eligibleMember:subject=>allowed.has(subject)?eligibleMember(subject):null
 });
 return async function handle(request,operation){
  const isIssue=operation==='issue', publicOperation=operation==='exchange'||operation==='finish';
  const origin=request.headers.get('origin');
  const matches=(isIssue&&origin===staff)||(publicOperation&&origin===member);
  const headers=matches&&publicOperation?{...noCache,'Access-Control-Allow-Origin':member}:noCache;
  const reply=(status,code=200,fields={})=>Response.json({status,...fields},{status:code,headers});
  if(!matches)return reply('unavailable',404);
  if(request.method==='OPTIONS'&&publicOperation&&request.headers.get('Access-Control-Request-Method')==='POST') {
   return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type'}});
  }
  if(request.method!=='POST')return reply('unavailable',405);
  try{
   // Must use the backend's trusted network identity, never client-supplied IP headers.
   if(await consumeBudget(request,operation)!==true)return reply('try_later',429);
   const data=await readJson(request);
   if(!data)return reply('invalid',400);
   if(isIssue){
    // Derive operator identity from authenticated server session; ignore client actor/email.
    const actorId=await resolveActor(request);
    if(!id.test(actorId??'')||typeof data.memberId!=='string'||!id.test(data.memberId))return reply('denied',403);
    const result=await service.issue({actorId,memberId:data.memberId});
    return reply(result.status,result.status==='sent'?200:result.status==='denied'?403:503);
   }
   if(operation==='exchange'){
    const result=await service.exchange({email:data.email,code:data.code});
    return result.status==='password_change_only'?reply(result.status,200,{ticket:result.ticket}):reply('invalid',400);
   }
   const result=await service.finish({email:data.email,ticket:data.ticket,password:data.password});
   return reply(result.status,result.status==='changed'?200:result.status==='invalid'?400:503);
  }catch{
   // Error messages from auth, storage and mail providers must never echo credentials.
   return reply('unavailable',503);
  }
 };
}
