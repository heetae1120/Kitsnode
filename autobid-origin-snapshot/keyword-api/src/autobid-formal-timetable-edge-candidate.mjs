import {createFormalTimetableAdapter} from './autobid-formal-timetable-adapter.mjs';
import {createOperatorTimedHttp} from './autobid-operator-timed-http-candidate.mjs';
// Mock-only; the two server-side flags and fixed target must be provisioned
// independently. No scheduler, live writer, target provisioning or provider.
export function createFormalTimetableEdge({env={},verifySession,readOperators,allowRequest,serviceClient}={}){
 if(env.KITS_AUTOBID_FORMAL_TIMETABLE_ENABLED!=='true'||env.KITS_AUTOBID_ADMIN_MOCK_ENABLED!=='true')return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 const ruleId=env.KITS_AUTOBID_FORMAL_SCOPE_ID;
 const adapter=createFormalTimetableAdapter({enabled:true,ruleId,verifySession,readOperators,serviceClient,testMaxBid:ruleId==='93e1b8dc-3a45-4bd9-8092-26981bcd0aa5'?5000:1000});
 return createOperatorTimedHttp({enabled:true,origin:env.KITS_AUTOBID_ALLOWED_ORIGIN,ruleId,verifySession,allowRequest,readStrategy:adapter.read,saveStrategy:adapter.save});
}
