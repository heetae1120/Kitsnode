// Fetch only consented profile fields. The provider token and response are never logged.
export function createNaverProfileHandler({authenticate,fetchImpl=fetch,origin='https://heetae1120.github.io'}={}) {
 if(typeof authenticate!=='function')throw TypeError('invalid_auth');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','vary':'Origin'};
  if(request.headers.get('origin')!==origin)return new Response(null,{status:403,headers});
  headers['access-control-allow-origin']=origin;
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'authorization, apikey, content-type'}});
  const fail=(status=400)=>Response.json({ok:false},{status,headers});
  if(request.method!=='POST'||!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))return fail();
  const bearer=/^Bearer ([^\s]{1,8192})$/.exec(request.headers.get('authorization')||'');if(!bearer)return fail(401);
  try{
   const size=request.headers.get('content-length');if(size&&(!/^\d+$/.test(size)||Number(size)>12000))return fail();
   if(!request.body)return fail();const reader=request.body.getReader();let length=0;const chunks=[];
   try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>12000){await reader.cancel();return fail()}chunks.push(value)}}finally{reader.releaseLock()}
   const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
   const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
   if(!body||Object.keys(body).length!==1||typeof body.providerToken!=='string'||!body.providerToken||body.providerToken.length>8192||/\s/.test(body.providerToken))return fail();
   const session=await authenticate(bearer[1]);if(!session?.naverSubject)return fail(401);
   const response=await fetchImpl('https://openapi.naver.com/v1/nid/me',{headers:{authorization:`Bearer ${body.providerToken}`},redirect:'error',signal:AbortSignal.timeout(8000)});
   if(!response.ok)return fail(502);const payload=await response.json();const data=payload?.response;
   if(payload?.resultcode!=='00'||!data||data.id!==session.naverSubject)return fail(403);
   const clean=(v,max)=>typeof v==='string'&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)?v.trim():'';
   const name=clean(data.name,100),rawPhone=clean(data.mobile,30),phone=rawPhone.replace(/[ -]/g,''),email=clean(data.email,254);
   return Response.json({ok:true,profile:{name,phone:/^01[016789][0-9]{7,8}$/.test(phone)?phone:'',email:/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)?email:''}},{headers});
  }catch{return fail(503)}
 };
}
