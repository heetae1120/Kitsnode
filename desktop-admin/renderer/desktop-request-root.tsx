import {useMemo} from 'react';
import {RequestWorkspace} from './request-workspace';
import type {AdvertiserRequest} from '../../src/lib/advertiser-request';

type Identity={actorId:string;sessionId:string};
type Account={scopeId:string;name:string};
type Session={status:()=>Promise<unknown>};
type Requests={read:(scopeId:string)=>Promise<unknown>;save:(input:{scopeId:string;operationId:string;expectedRevision:number;preferences:AdvertiserRequest})=>Promise<unknown>};
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const same=(v:unknown,id:Identity)=>{if(!v||typeof v!=='object')return false;const x=v as Record<string,unknown>;return x.status==='authenticated'&&x.actorId===id.actorId&&x.sessionId===id.sessionId};

// Candidate only: caller must supply data from server-verified session and
// account list. UI checks never replace server authorization or generation fences.
export function DesktopRequestRoot({enabled=false,identity,accounts,session,requests}:{enabled?:boolean;identity?:Identity;accounts?:readonly Account[];session?:Session;requests?:Requests}){
 const adapter=useMemo(()=>{
  if(!enabled||!identity||!uuid(identity.actorId)||!uuid(identity.sessionId)||!Array.isArray(accounts)||accounts.length>100||!session||typeof session.status!=='function'||!requests||typeof requests.read!=='function'||typeof requests.save!=='function')return undefined;
  const ids=new Set(accounts.map(x=>x?.scopeId).filter(uuid));
  const authorized=async()=>{try{return same(await session.status(),identity)}catch{return false}};
  return {identity,accounts,
   async load(scopeId:string){try{if(!ids.has(scopeId)||!await authorized())return {status:'unavailable' as const};const result=await requests.read(scopeId);if(!await authorized()||!result||typeof result!=='object')return {status:'unavailable' as const};const v=result as Record<string,unknown>;if(!Object.hasOwn(v,'preferences')||v.status!=='ready'||v.scopeId!==scopeId||v.actorId!==identity.actorId||v.sessionId!==identity.sessionId||!uuid(v.loadId)||!Number.isSafeInteger(v.revision)||Number(v.revision)<0)return {status:'unavailable' as const};return {status:'ready' as const,scopeId,actorId:identity.actorId,sessionId:identity.sessionId,loadId:v.loadId,revision:v.revision as number,preferences:v.preferences}}catch{return {status:'unavailable' as const}}},
   async save(input:Identity&{scopeId:string;expectedRevision:number;operationId:string;preferences:AdvertiserRequest}){try{if(input.actorId!==identity.actorId||input.sessionId!==identity.sessionId||!ids.has(input.scopeId)||!await authorized())return {status:'unavailable' as const};const result=await requests.save({scopeId:input.scopeId,operationId:input.operationId,expectedRevision:input.expectedRevision,preferences:input.preferences});if(!await authorized()||!result||typeof result!=='object')return {status:'unavailable' as const};const v=result as Record<string,unknown>;if(v.status==='saved'&&Number.isSafeInteger(v.revision)&&v.revision===input.expectedRevision+1)return {status:'saved' as const,revision:v.revision as number};if(v.status==='conflict')return {status:'conflict' as const};return {status:'unavailable' as const}}catch{return {status:'unavailable' as const}}},
  };
 },[enabled,identity,accounts,session,requests]);
 return <RequestWorkspace adapter={adapter}/>;
}
