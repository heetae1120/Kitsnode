// Isolated, injected candidate only. No real HTTP route, credentials or DB.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
export function createRestartService({enabled=false,verifyServerSession,restart}={}){
 if(enabled!==true)return Object.freeze({restart:async()=>({status:'disabled'})});
 if(typeof verifyServerSession!=='function'||typeof restart!=='function')throw TypeError('invalid_dependencies');
 return Object.freeze({restart:async(requestContext,input)=>{
  if(!input||typeof input!=='object'||Array.isArray(input))return {status:'denied'};
  let snapshot;try{snapshot=Object.freeze({...input})}catch{return {status:'denied'}}
  input=snapshot;
  if(Object.keys(input).sort().join(',')!=='connectionGeneration,grantGeneration,operationId,reviewedAsOf,reviewedBudget,reviewedSpend,targetId,version'||!uuid(input.connectionGeneration)||!uuid(input.grantGeneration)||!uuid(input.targetId)||!uuid(input.operationId)||![input.version,input.reviewedSpend,input.reviewedBudget].every(Number.isSafeInteger)||input.version<0||input.version>=Number.MAX_SAFE_INTEGER||input.reviewedSpend<0||input.reviewedBudget<1||typeof input.reviewedAsOf!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(input.reviewedAsOf)||!Number.isFinite(Date.parse(input.reviewedAsOf)))return {status:'denied'};
  try{const actor=await verifyServerSession(requestContext);if(!actor||!uuid(actor.actorId)||!uuid(actor.sessionId))return {status:'denied'};const status=await restart(Object.freeze({...snapshot,actorId:actor.actorId,sessionId:actor.sessionId}));return {status:['restarted','replayed','conflict','denied','disabled'].includes(status)?status:'denied'};}catch{return {status:'denied'}}
 }});
}
