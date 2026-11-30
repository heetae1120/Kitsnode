import {createFormalMockAdminCandidate} from './autobid-formal-mock-admin-candidate.mjs';
import {createMockAdminHttp} from './autobid-mock-admin-http-candidate.mjs';

// Default OFF and mock-only: no user IDs, scope or external credentials from
// the browser. The DB revalidates the operator, session and registry.
export function createFormalMockAdminEdgeCandidate({env={},verifySession,readOperators,allowRequest,serviceClient,clock=Date.now}={}){
 if(env.KITS_AUTOBID_FORMAL_ADMIN_ENABLED!=='true'||env.KITS_AUTOBID_ADMIN_MOCK_ENABLED!=='true')return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 const admin=createFormalMockAdminCandidate({enabled:true,verifySession,readOperators,serviceClient,scopeId:env.KITS_AUTOBID_FORMAL_SCOPE_ID,clock,staleAfterSeconds:900,maxSnapshotAgeMs:120000,tickDeadlineMs:900000});
 return createMockAdminHttp({enabled:true,origin:env.KITS_AUTOBID_ALLOWED_ORIGIN,verifySession,allowRequest,readStatus:admin.status,setControl:admin.control,readLatest:admin.latest});
}
