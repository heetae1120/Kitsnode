import {createActiveSessionVerifier} from '../../supabase/functions/kitsnode-ad-api/src/invite-active-session.mjs';
import {createOperatorAllowlist} from '../../supabase/functions/kitsnode-ad-api/src/operator-evidence.mjs';
import {createAdvertiserRequestStore} from './advertiser-request-store.mjs';
import {createAdvertiserRequestHttp} from './advertiser-request-http.mjs';

/**
 * Unmounted, default-OFF server assembly, not a migration or production route.
 * `authClient.auth.getUser` must use Supabase Auth, `serviceClient` must stay on
 * the trusted server, `allowRequest` must enforce a shared server-side quota.
 * These fixed candidate RPCs do not exist in production in this branch. Their
 * production equivalents must be independently reviewed, service-only and lock
 * active auth session, protected operator registry and advertiser connection/
 * delegation in the SAME transaction as the read/write. All KITSNODE admins
 * may access all delegated advertisers; individual assignment is not required. The allowlist and an earlier
 * session RPC are necessary but not a substitute for those transactional checks.
 */
export function createAdvertiserRequestSupabaseCandidate({enabled=false,origin,authClient,serviceClient,operatorIds,allowRequest}={}){
 if(enabled!==true)return createAdvertiserRequestHttp();
 if(typeof authClient?.auth?.getUser!=='function'||typeof serviceClient?.rpc!=='function'||typeof operatorIds!=='string'||!operatorIds.trim()||typeof allowRequest!=='function')throw TypeError('invalid_configuration');
 const verifyOperator=createOperatorAllowlist(operatorIds);
 const operators=Object.freeze(operatorIds.split(',').map(x=>x.trim().toLowerCase()));
 const rpc=async(name,params)=>{const result=await serviceClient.rpc(name,params);if(!result||result.error)throw Error('rpc_unavailable');return result.data;};
 const isActive=async({userId,sessionId})=>(await rpc('kits_invite_active_session',{p_user:userId,p_session:sessionId}))===true;
 const verifySession=createActiveSessionVerifier({authClient,isActive});
 const store=createAdvertiserRequestStore({enabled:true,
  readTransaction:({actorId,sessionId,scopeId})=>rpc('kits_advertiser_request_read_generation_candidate',{p_actor:actorId,p_session:sessionId,p_operators:[...operators],p_scope:scopeId}),
  saveTransaction:({actorId,sessionId,scopeId,generation,operationId,expectedRevision,preferences})=>rpc('kits_advertiser_request_save_generation_candidate',{p_actor:actorId,p_session:sessionId,p_operators:[...operators],p_scope:scopeId,p_generation:generation,p_operation:operationId,p_revision:expectedRevision,p_preferences:preferences})
 });
 return createAdvertiserRequestHttp({enabled:true,origin,verifySession,verifyOperator,allowRequest,store});
}
