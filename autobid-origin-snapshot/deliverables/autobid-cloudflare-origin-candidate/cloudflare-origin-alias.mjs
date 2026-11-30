// Review candidate. An isolated secret and a separate, mock-only Edge function.
// No live writer; aliases the pre-existing fixed-scope mock handler only.
import {createFormalSupabaseMockEdgeCandidate} from './cloudflare-origin-edge.mjs';
import {createCloudflareMockSourceClient} from './cloudflare-source-rpc.mjs';
const alias='/kitsnode-autobid-cloudflare-mock-candidate';
const formal='https://internal.invalid/functions/v1/kitsnode-autobid-formal-mock-cron-candidate';
const reject=()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
export function makeMockEdgeAlias({env={},factory=createFormalSupabaseMockEdgeCandidate,fetcher=fetch,newId}={}){
 if(env.KITS_AUTOBID_CF_MOCK_ENABLED!=='true'||env.KITS_AUTOBID_FORMAL_CRON_ENABLED!=='true'||env.KITS_AUTOBID_MOCK_CRON_ENABLED!=='true')return async()=>reject();
 if(typeof env.KITS_AUTOBID_CF_MOCK_SECRET!=='string'||!/^[A-Za-z0-9_-]{43,128}$/.test(env.KITS_AUTOBID_CF_MOCK_SECRET))return async()=>reject();
 const {KITS_AUTOBID_CF_MOCK_SECRET,...other}=env;
 const handler=factory({env:{...other,CRON_SECRET:KITS_AUTOBID_CF_MOCK_SECRET},fetcher,newId,sourceClientFactory:delegate=>createCloudflareMockSourceClient({enabled:true,delegate})});
 return async request=>{
  if(!(request instanceof Request))return reject();
  const u=new URL(request.url);
  if((u.pathname!==alias&&u.pathname!=='/functions/v1'+alias)||u.search||u.hash||request.method!=='POST')return reject();
  return handler(new Request(formal,{method:'POST',headers:{'content-type':request.headers.get('content-type')||'',authorization:request.headers.get('authorization')||''},body:request.body,duplex:'half'}));
 };
}
