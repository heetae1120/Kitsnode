import {randomUUID} from 'node:crypto';
import {createFormalMockCronAssemblyReview} from '../../keyword-api/src/autobid-formal-mock-cron-assembly-review.mjs';
import {createFormalMockObserver} from '../../keyword-api/src/autobid-formal-monitor-reader-candidate.mjs';
import {createFormalDiagnosticService} from '../../keyword-api/src/autobid-formal-discovery-diagnostic-review.mjs';
import {createShoppingCatalogService} from '../../keyword-api/src/shopping-catalog-service.mjs';
import {createShoppingReadOnlyNaverFetch} from '../../keyword-api/src/shopping-timed-provider-read-candidate.mjs';
import {createNaverAdReader} from '../../keyword-api/src/naver-ad-read.mjs';
import {createNaverRankEstimate} from '../../keyword-api/src/naver-rank-estimate.mjs';
import {readLimitedJson} from '../../keyword-api/src/limited-json.mjs';

// Unmounted mock-only host. No provider bid writer, no cron registration,
// no member token. DB still enforces stop, claim, version and the window cap.
const project='https://bjpguxwqxlsteektkhwf.supabase.co';
const allowed=new Set(['kits_formal_mock_discovery_diagnostic','kits_formal_mock_claim','kits_formal_mock_load','kits_formal_mock_append','kits_formal_mock_observe','kits_formal_cf_mock_observe']);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const ascii=x=>typeof x==='string'&&/^[\x21-\x7e]{1,2048}$/.test(x);
const notFound=()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
export function createFormalMockHostCandidate({env={},fetcher=fetch,newId=randomUUID,sourceClientFactory=null}={}){
 if(env.KITS_AUTOBID_FORMAL_CRON_ENABLED!=='true'||env.KITS_AUTOBID_MOCK_CRON_ENABLED!=='true')return async()=>notFound();
 const {CRON_SECRET:secret,KITS_AUTOBID_FORMAL_SCOPE_ID:scopeId,SUPABASE_SERVICE_ROLE_KEY:serviceKey,NAVER_SEARCHAD_API_KEY:apiKey,NAVER_SEARCHAD_SECRET_KEY:secretKey}=env;
 if(!uuid(scopeId)||!ascii(serviceKey)||!ascii(apiKey)||!ascii(secretKey)||typeof fetcher!=='function'||typeof newId!=='function')throw Error('invalid_configuration');
 const baseServiceClient=Object.freeze({async rpc(name,args){
  if(!allowed.has(name))throw Error('rpc_forbidden');
  let response;try{response=await fetcher(`${project}/rest/v1/rpc/${name}`,{method:'POST',headers:{'content-type':'application/json',apikey:serviceKey,authorization:`Bearer ${serviceKey}`},body:JSON.stringify(args),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)})}catch{return {data:null,error:true}}
  if(!response.ok)return {data:null,error:true};
  try{const data=await readLimitedJson(response,200000);if(name==='kits_formal_mock_load'&&data!==null&&(!Number.isSafeInteger(data.maxBid)||data.maxBid>(scopeId==='93e1b8dc-3a45-4bd9-8092-26981bcd0aa5'?5000:1000)))return {data:null,error:true};return {data,error:null}}catch{return {data:null,error:true}}
 }});
 const serviceClient=sourceClientFactory===null?baseServiceClient:sourceClientFactory(baseServiceClient);
 if(typeof serviceClient?.rpc!=='function')throw Error('invalid_source_client');
 const network=createShoppingReadOnlyNaverFetch(fetcher);
 const catalogForScope=s=>{
  const getBinding=async(user,id)=>user===s.ownerId&&id===s.connectionId?{userId:s.ownerId,customerId:s.customerId,status:'read_connected',revision:s.connectionRevision}:null;
  const catalog=createShoppingCatalogService({verifySession:async()=>({id:s.ownerId}),memberAllowed:async()=>true,listOwned:async()=>[],getBinding,readerForCustomer:customerId=>createNaverAdReader({apiKey,secretKey,customerId,fetcher:network})});
  return input=>catalog(null,input);
 };
 const estimateForScope=s=>createNaverRankEstimate({apiKey,secretKey,customerId:s.customerId,fetcher:network});
 return async request=>{
  const invocationId=newId();if(!uuid(invocationId))return new Response(null,{status:503});
  const observe=createFormalMockObserver({serviceClient,invocationId});
  // Diagnostic errors and blocked connections record a blocked heartbeat;
  // stopped and outside-window are idle. DB claim remains authoritative.
  const diagnosed=createFormalDiagnosticService({enabled:true,serviceClient,onDiagnostic:async()=>{}});
  return createFormalMockCronAssemblyReview({enabled:true,secret,serviceClient:diagnosed,scopeId,catalogForScope,estimateForScope,observe})(request);
 };
}
