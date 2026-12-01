// Server-only notification adapter. No mail provider, credentials, recipient,
// scheduler, or send is configured here. The host injects a transport after
// verifying its identity, sender domain, idempotency and delivery policy.
const allowed=new Set(['observation_unavailable','missing_ticks','unfinished_ticks','execution_failures']);
const validEmail=v=>typeof v==='string'&&v.length<=254&&/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(v);
export function createMockMonitorEmail({enabled=false,recipient,sendEmail}={}){
 if(enabled!==true)return async()=>false;
 if(!validEmail(recipient)||typeof sendEmail!=='function')throw TypeError('invalid_configuration');
 return async(payload,{signal}={})=>{
  if(!payload||payload.status!=='attention'||!Array.isArray(payload.reasons)||payload.reasons.length<1||payload.reasons.length>allowed.size||payload.reasons.some(x=>!allowed.has(x))||new Set(payload.reasons).size!==payload.reasons.length||signal?.aborted)return false;
  // Use fixed text and codes only; neither provider responses nor account,
  // product, session, bid, or exception data can be injected into the mail.
  const text=['키츠노드 자동입찰 모의 스케줄러에 확인이 필요합니다.','관리자 화면에서 상태를 확인해 주세요.','확인 코드: '+payload.reasons.join(', ')].join('\n');
  try{return await sendEmail({to:recipient,subject:'키츠노드 자동입찰 모의 스케줄러 확인',text},{signal})===true}catch{return false}
 };
}
