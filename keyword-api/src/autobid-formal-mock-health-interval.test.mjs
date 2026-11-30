import test from 'node:test';
import assert from 'node:assert/strict';
import {createFormalMockAdminEdgeCandidate} from './autobid-formal-mock-admin-edge-candidate.mjs';
const actor='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222',scope='33333333-3333-4333-8333-333333333333';
const origin='https://heetae1120.github.io',now=1800000000000;
async function status(ageMs){
 let staleAfter;
 const serviceClient={rpc:async(name,args)=>{staleAfter=args.p_stale_after_seconds;return {data:{control:'enabled',health:{observedAt:new Date(now).toISOString(),lastStartedAt:new Date(now-ageMs).toISOString(),stale:ageMs>args.p_stale_after_seconds*1000,unfinished:0,failures24h:0}},error:null}}};
 const app=createFormalMockAdminEdgeCandidate({env:{KITS_AUTOBID_FORMAL_ADMIN_ENABLED:'true',KITS_AUTOBID_ADMIN_MOCK_ENABLED:'true',KITS_AUTOBID_ALLOWED_ORIGIN:origin,KITS_AUTOBID_FORMAL_SCOPE_ID:scope},clock:()=>now,serviceClient,verifySession:async()=>({id:actor,sessionId:session}),readOperators:()=>actor,allowRequest:async()=>true});
 const response=await app(new Request('https://fixture.invalid/',{method:'POST',headers:{origin,authorization:'Bearer valid','content-type':'application/json'},body:JSON.stringify({action:'status'})}));
 return {staleAfter,body:await response.json()};
}
test('five minute schedule stays healthy within 15 minutes and reports overdue after',async()=>{
 const within=await status(14*60000);assert.equal(within.staleAfter,900);assert.equal(within.body.status,'healthy');
 const late=await status(16*60000);assert.equal(late.body.status,'attention');assert.deepEqual(late.body.reasons,['missing_ticks']);
});
