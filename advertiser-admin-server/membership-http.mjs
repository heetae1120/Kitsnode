// Request/Response adapter. Caller must place this behind HTTPS and provide a
// shared, fail-closed rate limiter. No logs or persistent credentials here.
export function createMembershipHttp({service, allowedOrigins, allowRequest}) {
  if (!service || !Array.isArray(allowedOrigins) || allowedOrigins.length===0 || typeof allowRequest!=='function') throw new TypeError('invalid_dependencies');
  const origins = new Set(allowedOrigins.map(value => new URL(value).origin));
  const answer=(origin,status,body)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Origin',...(origins.has(origin)?{'Access-Control-Allow-Origin':origin}:{}),'Access-Control-Allow-Methods':'GET,POST,PATCH,OPTIONS','Access-Control-Allow-Headers':'Authorization,Content-Type'}});
  return async function handle(request) {
    const origin=request.headers.get('origin');
    if (!origin || !origins.has(origin)) return answer('',403,{ok:false,code:'forbidden_origin'});
    if (request.method==='OPTIONS') return answer(origin,200,{ok:true});
    const auth=request.headers.get('authorization') ?? '';
    const match=/^Bearer ([^\s]{1,8192})$/.exec(auth);
    if (!match) return answer(origin,401,{ok:false,code:'unauthenticated'});
    let url; try {url=new URL(request.url);} catch {return answer(origin,400,{ok:false,code:'invalid_input'});}
    try { if (await allowRequest(request)!==true) return answer(origin,429,{ok:false,code:'rate_limited'}); }
    catch { return answer(origin,503,{ok:false,code:'unavailable'}); }
    let data={};
    if (['POST','PATCH'].includes(request.method)) {
      if (!(request.headers.get('content-type')??'').toLowerCase().startsWith('application/json')) return answer(origin,415,{ok:false,code:'unsupported_media_type'});
      const length=request.headers.get('content-length');
      if(length && (!/^\d+$/.test(length)||Number(length)>4096)) return answer(origin,413,{ok:false,code:'invalid_input'});
      const reader=request.body?.getReader(), chunks=[]; let size=0;
      if(reader) {while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();return answer(origin,413,{ok:false,code:'invalid_input'});}chunks.push(value);}}
      const raw=Buffer.concat(chunks.map(chunk=>Buffer.from(chunk))).toString('utf8');
      try {data=JSON.parse(raw); if(!data||typeof data!=='object'||Array.isArray(data)) throw Error();} catch {return answer(origin,400,{ok:false,code:'invalid_input'});}
    }
    const token=match[1], path=url.pathname.replace(/\/$/,'');
    let result;
    try {
      if(path==='/companies'&&request.method==='GET') result=await service.listCompanies(token);
      else if(path==='/companies'&&request.method==='POST') result=await service.createCompany(token,data.name);
      else if(path==='/invitations/accept'&&request.method==='POST') result=await service.acceptInvite(token,data.inviteToken);
      else {
        const members=/^\/companies\/([0-9a-f-]+)\/members$/i.exec(path);
        const invite=/^\/companies\/([0-9a-f-]+)\/invitations$/i.exec(path);
        const adRequests=/^\/companies\/([0-9a-f-]+)\/ad-requests$/i.exec(path);
        const member=/^\/companies\/([0-9a-f-]+)\/members\/([0-9a-f-]+)$/i.exec(path);
        if(adRequests&&request.method==='GET') result=await service.listAdRequests(token,adRequests[1]);
        else if(adRequests&&request.method==='POST') result=await service.createAdRequest(token,adRequests[1],data.customerId);
        else if(members&&request.method==='GET') result=await service.listMembers(token,members[1]);
        else if(invite&&request.method==='POST') result=await service.createInvite(token,invite[1],data.email,data.role);
        else if(member&&request.method==='PATCH') result=await service.setMember(token,member[1],member[2],data);
        else return answer(origin,404,{ok:false,code:'not_found'});
      }
    } catch {return answer(origin,503,{ok:false,code:'unavailable'});}
    const status=result.ok?200:({unauthenticated:401,forbidden:403,not_found:404,membership_exists:409,last_owner:409,conflict:409,invalid_invitation:400,invalid_input:400,unavailable:503}[result.code]??400);
    return answer(origin,status,result);
  };
}
