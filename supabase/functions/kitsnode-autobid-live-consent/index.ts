// Default OFF: no live bid writer and no consent collection until separately enabled.
// @ts-ignore Supabase Edge resolves this pinned dependency.
import {createClient} from 'npm:@supabase/supabase-js@2.119.0';
// @ts-ignore Bundle dependencies before any deployment.
import {createLiveConsentCandidate} from '../../../keyword-api/src/autobid-live-consent-candidate.mjs';
// @ts-ignore Bundle dependencies before any deployment.
import {createSharedRateLimiter} from '../../../keyword-api/src/shared-rate-limit.mjs';
declare const Deno:{env:{get(name:string):string|undefined};serve(handler:(req:Request)=>Promise<Response>):void};
const get=(name:string)=>Deno.env.get(name)||'';
let handler:(req:Request)=>Promise<Response>=async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
if(get('KITS_AUTOBID_LIVE_CONSENT_ENABLED')==='true'){
 const url=get('SUPABASE_URL'),secret=get('SUPABASE_SERVICE_ROLE_KEY'),anon=get('SUPABASE_ANON_KEY'),origin=get('KITS_AUTOBID_CONSENT_ALLOWED_ORIGIN');
 if(url!=='https://bjpguxwqxlsteektkhwf.supabase.co'||!secret||!anon||secret===anon)throw Error('invalid_configuration');
 const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
 const serviceClient=createClient(url,secret,options),authClient=createClient(url,anon,options);
 // @ts-ignore The JavaScript candidate validates its injected dependencies at runtime.
 handler=createLiveConsentCandidate({enabled:true,origin,authClient,serviceClient,allowRequest:createSharedRateLimiter(serviceClient)});
}
Deno.serve((request:Request)=>handler(request));
