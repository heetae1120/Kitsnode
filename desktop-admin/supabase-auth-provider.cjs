'use strict';
// Development candidate only. It is NOT wired to the application entry point.
// Authentication does not grant administrator or advertiser access; sensitive
// trustedProjectRef must come from independently trusted main-process config,
// never from renderer input or the server URL. Server operations must separately check administrator status, connection,
// delegation and live auth.sessions. No service key is accepted here.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const opaque=x=>typeof x==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(x);
async function boundedJson(response){
 if(!response?.body?.getReader)throw Error('auth_unavailable');const reader=response.body.getReader(),chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>32768)throw Error('auth_unavailable');chunks.push(value)}}finally{try{await reader.cancel()}catch{}}
 const data=new Uint8Array(size);let n=0;for(const c of chunks){data.set(c,n);n+=c.byteLength}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
}
const matchesSession=(a,b)=>a&&b&&a.actorId===b.actorId&&a.sessionId===b.sessionId&&a.token===b.token;
function createSupabaseAuthProvider({enabled=false,origin,trustedProjectRef,trustedAdminActorId,verifyAdminSession,publishableKey,getCredentials,transport,confirmSessionRevoked,confirmKnownSessionRevoked,recordLogoutAttempt,now=Date.now}={}){
 if(enabled!==true)return Object.freeze({signIn:async()=>{throw Error('disabled')},renew:async()=>{throw Error('disabled')},revoke:async()=>false});
 let u;try{u=new URL(origin)}catch{throw Error('invalid_configuration')}
 if(typeof trustedProjectRef!=='string'||!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(trustedProjectRef)||origin!==`https://${trustedProjectRef}.supabase.co`||u.protocol!=='https:'||u.origin!==origin||u.username||u.password||typeof publishableKey!=='string'||!/^sb_publishable_[A-Za-z0-9_-]{10,200}$/.test(publishableKey)||typeof getCredentials!=='function'||typeof transport!=='function'||(confirmSessionRevoked!==undefined&&typeof confirmSessionRevoked!=='function')||typeof now!=='function')throw Error('invalid_configuration');
 // The designated kitsnode application account is a trusted Auth UUID, never
 // an editable username, email, renderer flag or user_metadata claim. This
 // check is separate from Naver operator credentials and advertiser delegation.
 if(!uuid(trustedAdminActorId)||typeof verifyAdminSession!=='function')throw Error('invalid_configuration');
 let state=null,busy=false,epoch=0,unknown=false,confirming=false,failedRenewal=null,revokedRenewal=null,unconfirmedRevocation=null;
 const quarantine=new Set();
 async function call(path,{method='POST',body,token,timeoutMs=10000}={}){
  const headers={apikey:publishableKey,accept:'application/json'};if(body!==undefined)headers['content-type']='application/json';if(token)headers.authorization=`Bearer ${token}`;
  return transport(`${origin}${path}`,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(timeoutMs)});
 }
 async function revokeToken(token){
  if(!opaque(token)){unknown=true;return false}
  // Retry only this credential's local logout after transient failures.
  for(let attempt=1;attempt<=2;attempt++){
   let status=null,outcome='transport_error';
   try{
    const response=await call('/auth/v1/logout?scope=local',{token,timeoutMs:4000});
    status=Number.isInteger(response?.status)&&response.status>=100&&response.status<=599?response.status:null;
    outcome=status===null?'invalid_response':'http';
   }catch(error){if(error?.name==='TimeoutError'||error?.name==='AbortError')outcome='timeout';}
   try{recordLogoutAttempt?.({event:'logout_attempt',attempt,outcome,status});}catch{}
   if(status===204||status===200){quarantine.delete(token);return true}
   if(outcome==='invalid_response'||outcome==='http'&&status!==408&&status<500)break;
   if(attempt===1)await new Promise(resolve=>setTimeout(resolve,250));
  }
  quarantine.add(token);return false;
 }

 async function validate(response,expectedActor,expectedEmail){
  if(response?.status!==200){unknown=true;throw Error('auth_unavailable')}let raw;try{raw=await boundedJson(response)}catch{unknown=true;throw Error('auth_unavailable')}
  const access=raw?.access_token,refresh=raw?.refresh_token;
  try{
   if(!opaque(access)||!opaque(refresh))throw Error('auth_unavailable');
   const parts=access.split('.');if(parts.length!==3||parts.some(v=>!v||v.length>8192))throw Error('auth_unavailable');const claims=JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8'));
   const t=now();if(!Number.isSafeInteger(t)||t<0||!uuid(claims.sub)||!uuid(claims.session_id)||claims.aud!=='authenticated'||!Number.isSafeInteger(claims.exp)||claims.exp*1000<=t||!Number.isSafeInteger(claims.exp*1000)||(expectedActor&&claims.sub!==expectedActor))throw Error('auth_unavailable');
   // getUser asks Supabase to validate the access token; decoded claims alone
   // are not a signature or authorization check.
   const userResponse=await call('/auth/v1/user',{method:'GET',token:access});if(userResponse?.status!==200)throw Error('auth_unavailable');const user=await boundedJson(userResponse);
   if(user?.id!==claims.sub||typeof user.email_confirmed_at!=='string'||!user.email_confirmed_at||(expectedEmail&&(typeof user.email!=='string'||user.email.toLowerCase()!==expectedEmail)))throw Error('auth_unavailable');
   if(claims.sub!==trustedAdminActorId)throw Error('auth_unavailable');
   // A verified Auth user is not sufficient: the trusted server must check
   // current administrator membership and the exact auth.sessions row. Its
   // response is bound to both identities to prevent another session's proof
   // being reused. Sensitive operations must repeat that check server-side.
   const proof=await verifyAdminSession({actorId:claims.sub,sessionId:claims.session_id,accessToken:access});
   const fields=['ok','actorId','sessionId','administratorActive','sessionActive'];
   if(!proof||typeof proof!=='object'||Array.isArray(proof)||Object.keys(proof).length!==fields.length||!fields.every(k=>Object.hasOwn(proof,k))||proof.ok!==true||proof.actorId!==claims.sub||proof.sessionId!==claims.session_id||proof.administratorActive!==true||proof.sessionActive!==true)throw Error('auth_unavailable');
   const checkedAt=now();if(!Number.isSafeInteger(checkedAt)||checkedAt<t||checkedAt>=claims.exp*1000)throw Error('auth_unavailable');
   return {actorId:claims.sub,sessionId:claims.session_id,token:access,expiresAtMs:claims.exp*1000,refresh};
  }catch{if(opaque(access))quarantine.add(access);else unknown=true;await revokeToken(access);throw Error('auth_unavailable')}
 }
 function confirmKnownRevocation(session,kind){
  const receipt=unconfirmedRevocation,ticket=epoch;
  const matchingQuarantine=()=>quarantine.size===1&&quarantine.has(receipt.token)||kind==='refresh'&&quarantine.size===0;
  if(!receipt||receipt.kind!==kind||receipt.epoch!==ticket||state||busy||confirming||typeof confirmKnownSessionRevoked!=='function'||!matchesSession(receipt,session)||!matchingQuarantine())return false;
  confirming=true;
  return (async()=>{try{
   if(await confirmKnownSessionRevoked({actorId:receipt.actorId,sessionId:receipt.sessionId})!==true||ticket!==epoch||state||busy||!matchingQuarantine())return false;
   quarantine.delete(receipt.token);unknown=false;unconfirmedRevocation=null;return true;
  }catch{return false}finally{confirming=false}})();
 }
 return Object.freeze({
  async signIn({signal}={}){
   if(signal?.aborted)return {status:'rejected'};
   if(busy||state||confirming||unknown||quarantine.size)throw Error('auth_unavailable');busy=true;const ticket=epoch;
   try{let emailValue,password;try{const c=await getCredentials({signal});emailValue=c?.email;password=c?.password}catch{return {status:'rejected'}}if(signal?.aborted)return {status:'rejected'};if(typeof emailValue!=='string'||!/^\S+@\S+\.\S+$/.test(emailValue)||emailValue.length>254||typeof password!=='string'||password.length<1||password.length>72)return {status:'rejected'};const email=emailValue.trim().toLowerCase();
    // No await between this check and dispatch; an earlier logout cannot send
    // a password after its asynchronous prompt eventually resolves.
    if(signal?.aborted)return {status:'rejected'};
    let response;try{response=await call('/auth/v1/token?grant_type=password',{body:{email,password}})}catch{unknown=true;throw Error('auth_unavailable')}
    if(response?.status===400){let denial;try{denial=await boundedJson(response)}catch{unknown=true;throw Error('auth_unavailable')}const keys=Object.keys(denial||{});const allowed=['code','error_code','message','msg','error_id'];if(denial&&typeof denial==='object'&&!Array.isArray(denial)&&keys.every(k=>allowed.includes(k)&&['string','number'].includes(typeof denial[k]))&&(denial.code===undefined||denial.code===400||denial.code==='invalid_credentials')&&(denial.error_code===undefined||denial.error_code==='invalid_credentials')&&(denial.code==='invalid_credentials'||denial.error_code==='invalid_credentials'))return {status:'rejected'};unknown=true;throw Error('auth_unavailable')}
    if(response?.status!==200){unknown=true;throw Error('auth_unavailable')}
    const next=await validate(response,null,email);
    if(ticket!==epoch){quarantine.add(next.token);await revokeToken(next.token);throw Error('auth_unavailable')}
    state=next;return {actorId:next.actorId,sessionId:next.sessionId,token:next.token,expiresAtMs:next.expiresAtMs};
   }catch{throw Error('auth_unavailable')}finally{busy=false}
  },
  async renew(previous){
   if(busy||confirming||unknown||quarantine.size||!state||previous?.actorId!==state.actorId||previous?.sessionId!==state.sessionId||previous?.token!==state.token)throw Error('auth_unavailable');busy=true;const ticket=epoch,old=state;failedRenewal=null;revokedRenewal=null;
   try{let response;try{response=await call('/auth/v1/token?grant_type=refresh_token',{body:{refresh_token:old.refresh}})}catch{unknown=true;throw Error('auth_unavailable')}if(response?.status!==200){
     unknown=true;
     if([400,401,403].includes(response?.status))try{const denial=await boundedJson(response),codes=['session_not_found','refresh_token_not_found','refresh_token_already_used','invalid_refresh_token'],allowed=['code','error_code','message','msg','error_id'];if(denial&&typeof denial==='object'&&!Array.isArray(denial)&&Object.keys(denial).every(k=>allowed.includes(k)&&['string','number'].includes(typeof denial[k]))&&(codes.includes(denial.code)&& (denial.error_code===undefined||denial.error_code===denial.code)||codes.includes(denial.error_code)&&(denial.code===undefined||denial.code===response.status)))failedRenewal={actorId:old.actorId,sessionId:old.sessionId,token:old.token,epoch:ticket};}catch{}
     throw Error('auth_unavailable');}const next=await validate(response,old.actorId);
    if(ticket!==epoch||next.sessionId!==old.sessionId){quarantine.add(next.token);await revokeToken(next.token);throw Error('auth_unavailable')}
    state=next;return {actorId:next.actorId,sessionId:next.sessionId,token:next.token,expiresAtMs:next.expiresAtMs};
   }catch{quarantine.add(old.token);if(ticket===epoch){state=null;unconfirmedRevocation={kind:'refresh',actorId:old.actorId,sessionId:old.sessionId,token:old.token,epoch:ticket};}throw Error('auth_unavailable')}finally{busy=false}
  },
  async revoke(session){
   if(!opaque(session?.token))return false;
   const receipt=failedRenewal,exact=receipt&&receipt.epoch===epoch&&['actorId','sessionId','token'].every(k=>receipt[k]===session[k]);
   const knownLogout=matchesSession(state,session)&&!busy&&!unknown&&quarantine.size===0;
   const previous=unconfirmedRevocation;
   const ticket=++epoch;failedRenewal=null;revokedRenewal=null;if(state&&session.actorId===state.actorId&&session.sessionId===state.sessionId)state=null;
   unconfirmedRevocation=null;
   const revoked=await revokeToken(session.token);
   if(ticket===epoch&&matchesSession(previous,session))unconfirmedRevocation={...previous,epoch:ticket};
   else if(!revoked&&ticket===epoch&&knownLogout)unconfirmedRevocation={kind:'logout',actorId:session.actorId,sessionId:session.sessionId,token:session.token,epoch:ticket};
   if(revoked&&exact&&ticket===epoch&&!busy&&quarantine.size===0){unknown=false;revokedRenewal={actorId:session.actorId,sessionId:session.sessionId,token:session.token,epoch:ticket};}
   return revoked;
  },
  confirmRenewalRevoked(session){
   if(revokedRenewal&&revokedRenewal.epoch===epoch&&!state&&!unknown&&!busy&&quarantine.size===0&&['actorId','sessionId','token'].every(k=>revokedRenewal[k]===session?.[k]))return true;
   return confirmKnownRevocation(session,'refresh');
  },
  confirmLogoutRevoked(session){return confirmKnownRevocation(session,'logout');},
  async confirmRevocation(session){
   if(busy||confirming||unknown||typeof confirmSessionRevoked!=='function')return false;
   const tokens=session===null?[...quarantine]:opaque(session?.token)&&quarantine.has(session.token)?[session.token]:[];
   if(!tokens.length)return false;confirming=true;const ticket=epoch;
   try{for(const token of tokens)if(await confirmSessionRevoked({accessToken:token})!==true)return false;if(ticket!==epoch)return false;for(const token of tokens)quarantine.delete(token);return session===null?quarantine.size===0:true}catch{return false}finally{confirming=false}
  },
 });
}
module.exports={createSupabaseAuthProvider};
