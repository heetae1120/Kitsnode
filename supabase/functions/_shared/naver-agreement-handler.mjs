import {verifyNaverAgreements} from './naver-agreement.mjs';

// Inert until wired to an authenticated, session-aware service and a durable
// server-only evidence store. Never take the expected subject from the client.
/** @param {{origin:string,authenticate:Function,recordEvidence:Function,clientId:string,requiredTermCodes:string[],termsVersion:string,privacyVersion:string,signupTerms?:{age:string,contact:string}|null,fetchImpl?:typeof fetch,reportVerificationFailure?:(code:string)=>void}} options */
export function createNaverAgreementHandler({origin, authenticate, recordEvidence, clientId, requiredTermCodes, termsVersion, privacyVersion, signupTerms=null, fetchImpl=fetch,reportVerificationFailure=()=>{}}) {
  const site = new URL(origin);
  if(site.origin!==origin || site.protocol!=='https:' || !clientId || !termsVersion || !privacyVersion || !Array.isArray(requiredTermCodes) || !requiredTermCodes.length || typeof authenticate!=='function' || typeof recordEvidence!=='function') throw TypeError('invalid_config');
  return async request=>{
    const headers={'content-type':'application/json','cache-control':'no-store','vary':'Origin'};
    if(request.headers.get('origin')!==origin) return new Response(null,{status:403,headers});
    headers['access-control-allow-origin']=origin;
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'authorization, apikey, content-type'}});
    const fail=(status=400)=>Response.json({ok:false,code:'unavailable'},{status,headers});
    if(request.method!=='POST'||!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))return fail();
    const auth=/^Bearer ([^\s]{1,8192})$/.exec(request.headers.get('authorization')||'');
    if(!auth)return fail(401);
    try{
      const size=request.headers.get('content-length');if(size&&(!/^\d+$/.test(size)||Number(size)>12000))return fail();
      if(!request.body)return fail();const reader=request.body.getReader();let length=0;const chunks=[];
      try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>12000){await reader.cancel();return fail()}chunks.push(value)}}finally{reader.releaseLock()}
      const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
      const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
      if(!body || Object.keys(body).length!==1 || typeof body.providerToken!=='string')return fail();
      const session=await authenticate(auth[1]);
      if(!session?.userId||!session?.sessionId||!session?.naverSubject)return fail(401);
      const requested=signupTerms?[...requiredTermCodes,signupTerms.age]:requiredTermCodes;
      const verified=await verifyNaverAgreements({providerToken:body.providerToken,expectedSubject:session.naverSubject,expectedClientId:clientId,requiredTermCodes:requested,optionalTermCodes:signupTerms?[signupTerms.contact]:[],fetchImpl,reportAgreementFailure:reportVerificationFailure});
      if(!verified.ok){
        const allowed=new Set(['invalid_input','identity_mismatch','missing_agreement','invalid_agreement','unavailable']);
        try{reportVerificationFailure(allowed.has(verified.code)?verified.code:'other')}catch{}
        if(verified.code==='missing_agreement'&&verified.canReprompt===true)return Response.json({ok:false,code:'reconsent_required'},{status:409,headers});
        return fail(403);
      }
      if(signupTerms){
        const age=verified.agreements.find(x=>x.termCode===signupTerms.age);
        const contact=verified.optionalAgreements?.find(x=>x.termCode===signupTerms.contact);
        if(!age||!contact)return fail(403);
        let profile={name:'',phone:'',email:''};
        if(contact.agreed){
          const upstream=await fetchImpl('https://openapi.naver.com/v1/nid/me',{headers:{authorization:`Bearer ${body.providerToken}`},redirect:'error',signal:AbortSignal.timeout(5000)});
          if(!upstream.ok)return fail(502);
          const payload=await upstream.json(),data=payload?.response;
          if(payload?.resultcode!=='00'||data?.id!==session.naverSubject)return fail(403);
          const clean=(v,max)=>typeof v==='string'&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)?v.trim():'';
          const phone=clean(data.mobile,30).replace(/[ -]/g,''),email=clean(data.email,254);
          profile={name:clean(data.name,100),phone:/^01[016789][0-9]{7,8}$/.test(phone)?phone:'',email:/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)?email:''};
        }
        if(await recordEvidence({userId:session.userId,sessionId:session.sessionId,naverSubject:session.naverSubject,clientId,termsVersion,privacyVersion,agreements:verified.agreements.filter(x=>x.termCode!==signupTerms.age),ageDate:age.agreeDate,contactDate:contact.agreed?contact.agreeDate:null,profile})!==true)return fail(503);
        return Response.json({ok:true},{headers});
      }
      // recordEvidence must atomically recheck the same active session and bind
      // the configured terms, versions and verified evidence before storing.
      if(await recordEvidence({userId:session.userId,sessionId:session.sessionId,naverSubject:session.naverSubject,clientId,termsVersion,privacyVersion,agreements:verified.agreements})!==true)return fail(503);
      return Response.json({ok:true},{headers});
    }catch{return fail(503)}
  };
}
