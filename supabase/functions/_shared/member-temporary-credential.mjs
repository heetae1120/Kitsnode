// Inert until an atomic store, trusted mailer, master authorization, and
// password mutation adapter are deliberately wired. No normal auth sessions.
const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN=/^[a-f0-9]{32}$/;
const bytes=new TextEncoder();
const hex=buffer=>Array.from(new Uint8Array(buffer),b=>b.toString(16).padStart(2,'0')).join('');
const secret=()=>hex(crypto.getRandomValues(new Uint8Array(16)));
const CREDENTIAL_TTL=15*60_000, SESSION_TTL=5*60_000, MAX_TRIES=5, RESEND_WAIT=60_000;
const normalizeEmail=v=>typeof v==='string'&&v.length<=254&&EMAIL.test(v.trim())?v.trim().toLowerCase():null;
const validPassword=v=>typeof v==='string'&&Array.from(v).length>=12&&bytes.encode(v).length<=72&&!/[\p{Cc}\p{Cf}]/u.test(v)&&v.trim()===v;
const equal=(a,b)=>{
 if(typeof a!=='string'||a.length!==b.length)return false;
 let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;
};
export function createTemporaryCredentialService({store,eligibleMember,authorizeMaster,sendCredential,changePassword,pepper,now=Date.now}){
 if(typeof pepper!=='string'||!(/^[a-f0-9]{64}$/).test(pepper)||
   ![store?.transact,eligibleMember,authorizeMaster,sendCredential,changePassword,now].every(f=>typeof f==='function'))throw Error('misconfigured');
 const signingKey=crypto.subtle.importKey('raw',bytes.encode(pepper),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const digest=async (...parts)=>hex(await crypto.subtle.sign('HMAC',await signingKey,bytes.encode(JSON.stringify(parts))));
 const sameTarget=async (memberId,emailKey)=>{
  const current=await eligibleMember(memberId), email=normalizeEmail(current?.verifiedEmail);
  return current?.id===memberId&&current?.protected===false&&email&&await digest('member-email',email)===emailKey;
 };
 return {
  async issue({actorId,memberId}){
   if(!actorId||!memberId||actorId===memberId||await authorizeMaster(actorId)!==true)return {status:'denied'};
   const target=await eligibleMember(memberId), address=normalizeEmail(target?.verifiedEmail);
   if(!address||target?.id!==memberId||target?.protected!==false)return {status:'denied'};
   const emailKey=await digest('member-email',address), code=secret(), generation=secret();
   const codeHash=await digest('code',emailKey,code);
   if(await authorizeMaster(actorId)!==true)return {status:'denied'};
   const reserved=await store.transact(emailKey,current=>{
    const at=now();
    if(current&&(current.state==='finishing'||current.state==='review'||current.issuedAt+RESEND_WAIT>at||
      current.memberId!==memberId))return [current,false];
    return [{state:'sending',generation,memberId,codeHash,tries:0,issuedAt:at,expiresAt:at+CREDENTIAL_TTL},true];
   });
   if(!reserved)return {status:'unavailable'};
   let sent=false;
   try{sent=await authorizeMaster(actorId)===true&&await sameTarget(memberId,emailKey)&&await sendCredential({to:address,code})===true;}catch{}
   const activated=await store.transact(emailKey,current=>{
    if(current?.generation!==generation||current.state!=='sending')return [current,false];
    if(!sent||current.expiresAt<=now())return [{...current,state:'cancelled',codeHash:null},false];
    return [{...current,state:'active'},true];
   });
   return {status:activated?'sent':'unavailable'};
  },
  async exchange({email,code}){
   const address=normalizeEmail(email);
   if(!address||typeof code!=='string'||!TOKEN.test(code))return {status:'invalid'};
   const emailKey=await digest('member-email',address), typed=await digest('code',emailKey,code), ticket=secret(), ticketHash=await digest('reset-session',emailKey,ticket);
   const ok=await store.transact(emailKey,current=>{
    if(current?.state!=='active'||current.expiresAt<=now()||current.tries>=MAX_TRIES)return [current,false];
    if(!equal(current.codeHash,typed))return [{...current,tries:current.tries+1},false];
    return [{...current,state:'redeemed',codeHash:null,ticketHash,ticketExpiresAt:Math.min(current.expiresAt,now()+SESSION_TTL)},true];
   });
   return ok?{status:'password_change_only',ticket}:{status:'invalid'};
  },
  async finish({email,ticket,password}){
   const address=normalizeEmail(email);
   if(!address||typeof ticket!=='string'||!TOKEN.test(ticket)||!validPassword(password))return {status:'invalid'};
   const emailKey=await digest('member-email',address), typed=await digest('reset-session',emailKey,ticket);
   const claim=await store.transact(emailKey,current=>{
    if(current?.state!=='redeemed'||current.ticketExpiresAt<=now()||!equal(current.ticketHash,typed))return [current,null];
    return [{...current,state:'finishing',ticketHash:null},{generation:current.generation,memberId:current.memberId}];
   });
   if(!claim)return {status:'invalid'};
   let outcome='review';
   try{
    if(!await sameTarget(claim.memberId,emailKey))outcome='cancelled';
    else if(await changePassword({memberId:claim.memberId,verifiedEmail:address,password})===true)outcome='complete';
   }catch{/* An uncertain write must not be attempted again automatically. */}
   await store.transact(emailKey,current=>current?.generation===claim.generation&&current.state==='finishing'?[{...current,state:outcome},true]:[current,false]);
   return {status:outcome==='complete'?'changed':'unavailable'};
  }
 };
}
