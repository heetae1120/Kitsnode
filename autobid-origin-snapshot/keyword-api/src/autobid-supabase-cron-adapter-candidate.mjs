import {readLimitedJson} from './limited-json.mjs';

// Mock-only candidate for pg_net POST -> existing GET-only mock host. It does
// not install pg_net, create a schedule, hold secrets, or implement bid writes.
// The injected host MUST independently authenticate the bearer token and use
// DB-enforced mock-only authority, global stop, and duplicate fencing.
const paths=new Set(['/functions/v1/kitsnode-autobid-mock-cron-candidate','/functions/v1/kitsnode-autobid-formal-mock-cron-candidate']);
const empty=()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
export function createSupabaseMockCronAdapter({enabled=false,host,path='/functions/v1/kitsnode-autobid-mock-cron-candidate'}={}){
 if(enabled!==true)return async()=>empty();
 if(typeof host!=='function'||!paths.has(path))throw TypeError('invalid_configuration');
 return async request=>{
  if(!(request instanceof Request))return empty();
  const url=new URL(request.url);
  // Hosted Supabase gateway removes /functions/v1 before forwarding to the
  // function; direct local Edge Runtime receives the original full path.
  const forwardedPath=path.replace(/^\/functions\/v1/,'');
  if((url.pathname!==path&&url.pathname!==forwardedPath)||url.search||url.hash||request.method!=='POST'||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return empty();
  let body;try{body=await readLimitedJson(request,32)}catch{return empty()}
  if(!body||Array.isArray(body)||typeof body!=='object'||Object.keys(body).length!==0)return empty();
  // Only bearer authentication is forwarded. The original path, query,
  // headers, body, caller-controlled clock and account IDs are not forwarded.
  const authorization=request.headers.get('authorization')||'';
  return host(new Request('https://internal.invalid/mock-tick',{method:'GET',headers:{authorization}}));
 };
}
