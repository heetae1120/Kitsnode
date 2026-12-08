import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
import {validAdvertisingProfileRequest,createAutobidAdvertisingProfilesStore} from './autobid-advertising-profiles.mjs';
import {createAutobidAdvertisingProfilesHttp} from './autobid-advertising-profiles-http.mjs';
const actor={id:randomUUID(),sessionId:randomUUID(),expiresAtMs:Date.now()+60000},scope={connectionId:randomUUID(),campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};
const data={name:'평일 기본',settings:{minBid:50,maxBid:500,maxChange:50,dailyBudget:10000,windows:fullWeekWindows({pcRank:2,mobileRank:3,maxBid:500})},representativeKeyword:'리큐엠',searchSurface:'shopping',device:'both',schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'bid_only'}};
test('profile commands validate scopes, exact schema, date ranges and revision fences',()=>{
 const input={...scope,action:'save',profileId:randomUUID(),generation:randomUUID(),operationId:randomUUID(),expectedRevision:0,data};
 assert.equal(validAdvertisingProfileRequest(input),true);
 for(const changed of [{...input,customerId:'999'},{...input,groupId:'grp-other',data:{...data,name:''}},{...input,expectedRevision:-1},{...input,data:{...data,schedule:{...data.schedule,mode:'dated',startDate:'2026-02-30',endDate:'2026-03-01'}}},{...input,data:{...data,schedule:{...data.schedule,mode:'dated',startDate:'2026-12-05',endDate:'2026-12-04'}}}])assert.equal(validAdvertisingProfileRequest(changed),false);
 assert.equal(validAdvertisingProfileRequest({...input,data:{...data,schedule:{...data.schedule,mode:'dated',startDate:'2026-12-04',endDate:'2026-12-05'}}}),true);
});
test('HTTP authenticates before store, rejects identity injection, and never claims execution',async()=>{
 const origin='https://admin.example.invalid',id=randomUUID(),generation=randomUUID();let calls=0,checks=0,changed=false;
 const item={id,revision:1,...data,selected:false,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
 const handle=createAutobidAdvertisingProfilesHttp({enabled:true,origin,verifySession:async()=>{checks++;return changed&&checks%2===0?{...actor,sessionId:randomUUID()}:actor;},verifyOperator:async()=>true,allowRequest:async()=>true,store:{call:async input=>{calls++;assert.deepEqual(input.actor,actor);return {ok:true,generation,items:[item],selectedProfileId:null};}}});
 const send=body=>handle(new Request(origin+'/api/autobid-advertising-profiles',{method:'POST',headers:{origin,authorization:'Bearer synthetic','content-type':'application/json'},body:JSON.stringify(body)}));
 let response=await send({action:'list',...scope});assert.equal(response.status,200);assert.equal((await response.json()).execution,'disabled');
 assert.equal((await send({action:'list',...scope,actor})).status,400);assert.equal(calls,1);
 checks=0;changed=true;assert.equal((await send({action:'list',...scope})).status,401);
});
test('disabled store never connects and untrusted actors are rejected before database access',async()=>{
 const pool={connect:()=>{throw Error('unexpected DB');}};
 assert.equal(await createAutobidAdvertisingProfilesStore({pool}).call({}),null);
 const store=createAutobidAdvertisingProfilesStore({enabled:true,pool,trustedAdminActorId:actor.id});
 assert.equal(await store.call({actor:{...actor,id:randomUUID()},input:{action:'list',...scope}}),null);
});
