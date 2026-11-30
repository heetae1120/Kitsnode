import {timingSafeEqual} from 'node:crypto';

// Unmounted, mock-only cron boundary. The trusted server must inject a DB-backed
// listCandidates and a mock-only runner whose claim/append use database time.
// A tick never accepts target IDs, clocks, schedules, or configuration from HTTP.
// No provider writer is accepted by this module. No log contains credentials or IDs.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const response=(status,body)=>new Response(body===null?null:JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'}});
const validSecret=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{32,256}$/.test(s);
const authorized=(supplied,secret)=>{
 if(!validSecret(secret)||typeof supplied!=='string'||!supplied.startsWith('Bearer '))return false;
 const token=supplied.slice(7);if(!validSecret(token))return false;
 const encoder=new TextEncoder(),a=encoder.encode(token),b=encoder.encode(secret);return a.length===b.length&&timingSafeEqual(a,b);
};

export function createAutobidCronTick({enabled=false,secret,listCandidates,run,observe}={}){
 if(enabled!==true)return async()=>response(404,null);
 if(!validSecret(secret)||![listCandidates,run,observe].every(x=>typeof x==='function'))throw TypeError('invalid_configuration');
 return async request=>{
  if(!(request instanceof Request)||request.method!=='GET')return response(405,null);
  const url=new URL(request.url);if(url.search||url.hash)return response(400,null);
  if(!authorized(request.headers.get('authorization'),secret))return response(401,null);
  // Discovery failures happen before candidate count is known. Record a
  // completed blocked heartbeat (count zero means no work was attempted), so
  // an otherwise healthy scheduler cannot hide repeated discovery outages.
  const preflightFailure=async status=>{
   try{await observe({event:'tick_started',count:0});await observe({event:'tick_finished',status:'blocked'})}
   catch{return response(503,{status:'observation_unavailable'})}
   return response(503,{status});
  };
  // QP1000C only: refuse overflow rather than silently omitting candidates.
  let rows;try{rows=await listCandidates()}catch{return preflightFailure('unavailable')}
  if(!Array.isArray(rows)||rows.length>1||rows.some(r=>!r||Object.keys(r).sort().join(',')!=='ruleId,ruleVersion'||!uuid(r.ruleId)||!Number.isSafeInteger(r.ruleVersion)||r.ruleVersion<0))return preflightFailure('invalid_batch');
  try{await observe({event:'tick_started',count:rows.length})}catch{return response(503,{status:'observation_unavailable'})}
  if(rows.length===0){try{await observe({event:'tick_finished',status:'idle'})}catch{return response(503,{status:'observation_unavailable'})}return response(200,{status:'idle'})}
  let result;try{result=await run(rows[0])}catch{result=null}
  const status=result?.execution==='disabled'&&result?.retry==='disabled'&&['recorded','skipped','blocked','unconfirmed'].includes(result.status)?result.status:'unconfirmed';
  try{await observe({event:'tick_finished',status})}catch{return response(503,{status:'observation_unavailable'})}
  // Do not automatically retry ambiguous claims or failures. DB claim remains
  // the cross-instance fence; external heartbeat is required for missing ticks.
  return response(status==='unconfirmed'?503:200,{status});
 };
}
