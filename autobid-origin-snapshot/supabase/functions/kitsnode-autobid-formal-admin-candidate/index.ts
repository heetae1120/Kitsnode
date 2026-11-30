// Default-OFF mock admin endpoint. No Naver credentials or provider writer.
// @ts-ignore Supabase Edge resolves this pinned dependency.
import {createClient} from 'npm:@supabase/supabase-js@2.119.0';
// @ts-ignore Bundle candidate dependencies before deployment.
import {createFormalMockAdminEdgeCandidate} from '../../../keyword-api/src/autobid-formal-mock-admin-edge-candidate.mjs';
import {createActiveSessionVerifier} from '../kitsnode-ad-api/src/invite-active-session.mjs';
// @ts-ignore Bundle candidate dependencies before deployment.
import {createSharedRateLimiter} from '../../../keyword-api/src/shared-rate-limit.mjs';
declare const Deno:{env:{get(name:string):string|undefined};serve(handler:(req:Request)=>Promise<Response>):void};
const get=(name:string)=>Deno.env.get(name)||'';
let handler:(req:Request)=>Promise<Response>=async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
if(get('KITS_AUTOBID_FORMAL_ADMIN_ENABLED')==='true'&&get('KITS_AUTOBID_ADMIN_MOCK_ENABLED')==='true'){
 const url=get('SUPABASE_URL'),secret=get('SUPABASE_SERVICE_ROLE_KEY'),anon=get('SUPABASE_ANON_KEY');
 if(url!=='https://bjpguxwqxlsteektkhwf.supabase.co'||!secret||!anon||secret===anon)throw Error('invalid_configuration');
 const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
 const serviceClient=createClient(url,secret,options),authClient=createClient(url,anon,options);
 const verifySession=createActiveSessionVerifier({authClient,isActive:async({userId,sessionId}:{userId:string;sessionId:string})=>{const {data,error}=await serviceClient.rpc('kits_invite_active_session',{p_user:userId,p_session:sessionId});return !error&&data===true}});
 handler=createFormalMockAdminEdgeCandidate({env:{KITS_AUTOBID_FORMAL_ADMIN_ENABLED:'true',KITS_AUTOBID_ADMIN_MOCK_ENABLED:'true',KITS_AUTOBID_ALLOWED_ORIGIN:get('KITS_AUTOBID_ALLOWED_ORIGIN'),KITS_AUTOBID_FORMAL_SCOPE_ID:get('KITS_AUTOBID_FORMAL_SCOPE_ID')},verifySession,readOperators:()=>get('KITS_AD_OPERATOR_IDS'),allowRequest:createSharedRateLimiter(serviceClient),serviceClient});
}
Deno.serve((request:Request)=>handler(request));
