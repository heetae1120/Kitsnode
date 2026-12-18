// Fetch-compatible server handlers. Unmounted until shared Kitsnode Auth, separate
// company permissions, trusted adapters, a canonical binding resolver and deployment-level
// rate limits are configured. No wildcard origins or shared-cache responses.
const routeKeys={performance:['companyId','connectionId','since','until'],connections:['companyId']};
function makeHandler(read,{allowedOrigins,allowRequest,route}) {
 if (typeof read!=='function' || !Array.isArray(allowedOrigins) || !allowedOrigins.every(o=>typeof o==='string' && /^https?:\/\/[^/]+$/.test(o)) || typeof allowRequest!=='function' || !(route in routeKeys)) throw TypeError('invalid_dependencies');
 const origins=new Set(allowedOrigins);
 return async request=>{
  const origin=request.headers.get('origin');
  const headers={'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','vary':'Origin'};
  if (origin && !origins.has(origin)) return new Response(JSON.stringify({status:'unavailable',reason:'origin_denied'}),{status:403,headers});
  if (origin) headers['access-control-allow-origin']=origin;
  if (request.method==='OPTIONS') {
   if (!origin || request.headers.get('access-control-request-method')!=='GET') return new Response(null,{status:403,headers});
   const requested=(request.headers.get('access-control-request-headers')||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
   if (requested.some(h=>!['authorization','content-type'].includes(h))) return new Response(null,{status:403,headers});
   headers['access-control-allow-methods']='GET, OPTIONS';headers['access-control-allow-headers']='Authorization, Content-Type';headers['access-control-max-age']='600';headers.vary='Origin, Access-Control-Request-Method, Access-Control-Request-Headers';
   return new Response(null,{status:204,headers});
  }
  const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
  if(request.method!=='GET')return reply(405,{status:'unavailable',reason:'method_not_allowed'});
  const token=request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if(!token || token.length>8192)return reply(401,{status:'unavailable',reason:'access_denied'});
  try { if(await allowRequest({request,token})!==true) return reply(429,{status:'unavailable',reason:'rate_limited'}); } catch { return reply(503,{status:'unavailable',reason:'unavailable'}); }
  const q=new URL(request.url).searchParams,keys=routeKeys[route];
  if([...q.keys()].some(k=>!keys.includes(k)) || keys.some(k=>q.getAll(k).length!==1))return reply(400,{status:'unavailable',reason:'invalid_request'});
  let result;try{result=await read({accessToken:token,...Object.fromEntries(keys.map(k=>[k,q.get(k)]))});}catch{return reply(503,{status:'unavailable',reason:'unavailable'});}
  return reply(result.status==='ok'?200:result.reason==='invalid_request'?400:result.reason==='access_denied'?403:503,result);
 };
}
export function createAdsGetHandler(read,options={}){return makeHandler(read,{...options,route:'performance'});}
export function createAdsConnectionsHandler(read,options={}){return makeHandler(read,{...options,route:'connections'});}
