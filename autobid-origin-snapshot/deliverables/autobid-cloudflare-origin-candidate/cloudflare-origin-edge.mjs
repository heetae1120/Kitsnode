import {createFormalMockHostCandidate} from './cloudflare-origin-host.mjs';
import {createSupabaseMockCronAdapter} from '../../keyword-api/src/autobid-supabase-cron-adapter-candidate.mjs';

// Two explicit switches are required; the handler has no live bid writer.
// Neither deployment nor cron registration is performed by this module.
export function createFormalSupabaseMockEdgeCandidate({env={},fetcher=fetch,newId,sourceClientFactory=null}={}){
 if(env.KITS_AUTOBID_FORMAL_CRON_ENABLED!=='true'||env.KITS_AUTOBID_MOCK_CRON_ENABLED!=='true')return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 return createSupabaseMockCronAdapter({enabled:true,path:'/functions/v1/kitsnode-autobid-formal-mock-cron-candidate',host:createFormalMockHostCandidate({env,fetcher,newId,sourceClientFactory})});
}
