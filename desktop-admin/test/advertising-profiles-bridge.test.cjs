'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {installAdvertisingProfilesBridge,validInput}=require('../advertising-profiles-bridge.cjs');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333',generation='44444444-4444-4444-8444-444444444444',profileId='55555555-5555-4555-8555-555555555555',operationId='66666666-6666-4666-8666-666666666666';
const scope={connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};
const settings={minBid:50,maxBid:1000,maxChange:50,dailyBudget:5000,windows:[{day:0,startMinute:540,endMinute:1080,pcRank:1,mobileRank:2,maxBid:1000}]};
const data={name:'평일 기본',settings,representativeKeyword:'보조배터리',searchSurface:'shopping',device:'both',schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'bid_only'}};
const item={id:profileId,revision:1,...data,selected:false,createdAt:'2026-12-04T01:00:00Z',updatedAt:'2026-12-04T01:00:00Z'};
function fixture(extra={}){
 const handlers=new Map(),listeners=new Set(),frame={url:'kitsadmin://ui/index.html'},webContents={mainFrame:frame,isDestroyed:()=>false},event={sender:webContents,senderFrame:frame},calls=[];let session={actorId,sessionId,token:'SYNTHETIC_TOKEN'};
 const transport=extra.transport??(async(url,init)=>{const body=JSON.parse(init.body);calls.push({url,init,body});return Response.json({ok:true,generation,mode:'saved_profiles',execution:'disabled',...(body.action==='list'?{items:[item],selectedProfileId:null}:{item,revision:1,draftRevision:null,replayed:false})});});
 const dispose=installAdvertisingProfilesBridge({enabled:true,ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents,getSession:()=>session,subscribeSession:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},...extra,transport});
 return {handlers,event,calls,dispose,call:input=>handlers.get('advertising-profiles:request')(event,input),replaceSession(){session={...session,sessionId:generation};for(const fn of listeners)fn();}};
}

test('fast snapshot reads current stored settings without provider refresh; mutations still require exact freshness',async()=>{
 const checks=[],sent=[];let fresh=false;
 const otherItem={...item,id:operationId,productId:'nad-other',campaignId:scope.campaignId,groupId:scope.groupId};
 const f=fixture({ensureTargetFresh:async x=>{checks.push(x);return {ok:fresh};},transport:async(_url,init)=>{sent.push(JSON.parse(init.body));return Response.json({ok:true,generation,mode:'saved_profiles',execution:'disabled',items:[{...item,...Object.fromEntries(['campaignId','groupId','productId'].map(k=>[k,scope[k]]))},otherItem]});}});
 const result=await f.call({action:'snapshot',...scope});assert.equal(result.status,'ready');assert.deepEqual(result.items,[item]);assert.equal(result.generation,undefined);assert.equal(checks.length,0);assert.deepEqual(sent,[{action:'overview',connectionId}]);
 assert.equal((await f.call({action:'save',...scope,profileId,expectedRevision:1,operationId,...data})).status,'unavailable');assert.equal(checks.length,1);assert.equal(sent.length,1);f.dispose();
});

test('snapshot composes the real authenticated HTTP overview and discards a changed session',async()=>{
 const {createAutobidAdvertisingProfilesHttp}=await import('../../keyword-api/src/autobid-advertising-profiles-http.mjs');const requests=[];
 const http=createAutobidAdvertisingProfilesHttp({enabled:true,origin:'https://review.invalid',verifySession:async()=>({id:actorId,sessionId,expiresAtMs:Date.now()+60000}),verifyOperator:async()=>true,allowRequest:async()=>true,store:{call:async({input})=>{requests.push(input);assert.deepEqual(input,{action:'overview',connectionId});return {ok:true,generation,items:[{...item,campaignId:scope.campaignId,groupId:scope.groupId,productId:scope.productId}]};}}});
 const f=fixture({transport:(url,init)=>http(new Request(url,init))});const result=await f.call({action:'snapshot',...scope});assert.equal(result.status,'ready');assert.deepEqual(result.items,[item]);assert.equal(requests.length,1);f.dispose();
 let entered,release;const begun=new Promise(r=>entered=r),gate=new Promise(r=>release=r);const g=fixture({transport:async(url,init)=>{entered();await gate;return http(new Request(url,init));}});const pending=g.call({action:'snapshot',...scope});await begun;g.replaceSession();release();assert.equal((await pending).status,'unavailable');g.dispose();
});
test('each profile pipeline phase obtains main-only freshness before server access; failed refresh cannot send mutation',async()=>{const checks=[];let fresh=true;const f=fixture({ensureTargetFresh:async x=>{checks.push(x);return {ok:fresh};}});assert.equal((await f.call({action:'list',...scope})).status,'ready');assert.deepEqual(checks[0].scope,scope);assert.deepEqual(checks[0].session,{actorId,sessionId});fresh=false;const count=f.calls.length;assert.equal((await f.call({action:'save',...scope,profileId,expectedRevision:0,operationId,...data})).status,'unavailable');assert.equal(f.calls.length,count,'failed refresh must not initiate save');assert.equal(checks.length,2);f.dispose();});
test('profiles bridge integrates with the actual HTTP contract, nests save data and never sends renderer generation',async()=>{
 const {createAutobidAdvertisingProfilesHttp}=await import('../../keyword-api/src/autobid-advertising-profiles-http.mjs');let stored=null;const requests=[];
 const http=createAutobidAdvertisingProfilesHttp({enabled:true,origin:'https://review.invalid',verifySession:async()=>({id:actorId,sessionId,expiresAtMs:Date.now()+60000}),verifyOperator:async()=>true,allowRequest:async()=>true,store:{call:async({input})=>{requests.push(input);if(input.action==='list')return {ok:true,generation,items:stored?[stored]:[],selectedProfileId:null};assert.deepEqual(input.data,data);stored={...item,...input.data};return {ok:true,generation,item:stored,revision:1,draftRevision:null,replayed:false};}}});
 const f=fixture({transport:(url,init)=>http(new Request(url,init))});
 assert.deepEqual(await f.call({action:'save',...scope,profileId,expectedRevision:0,operationId,...data}),{status:'unavailable'});assert.equal(requests.length,0);
 assert.equal((await f.call({action:'list',...scope})).status,'ready');const result=await f.call({action:'save',...scope,profileId,expectedRevision:0,operationId,...data});assert.equal(result.status,'ready');assert.deepEqual(result.item.settings,settings);assert.equal(requests.at(-1).generation,generation);assert.equal(requests.at(-1).name,undefined);assert.equal(result.generation,undefined);assert.equal(JSON.stringify(result).includes('SYNTHETIC_TOKEN'),false);f.dispose();
});
test('profiles bridge rejects input escalation, invalid settings and unknown or inconsistent nested response data',async()=>{
 const save={action:'save',...scope,profileId,expectedRevision:0,operationId,...data};assert.equal(validInput(save),true);
 for(const patch of [{generation},{actorId},{name:'x'.repeat(81)},{settings:{...settings,windows:[...settings.windows,...settings.windows]}},{schedule:{...data.schedule,startDate:'2026-12-04'}},{schedule:{mode:'dated',startDate:'2026-02-30',endDate:'2026-03-01',endAction:'bid_only'}}])assert.equal(validInput({...save,...patch}),false);
 const f=fixture();assert.deepEqual(await f.handlers.get('advertising-profiles:request')({...f.event,senderFrame:{url:'https://evil.invalid'}},{action:'list',...scope}),{status:'unavailable'});assert.equal(f.calls.length,0);f.dispose();
 for(const items of [[{...item,settings:{...settings,extra:'malicious'}}],[{...item,schedule:{...data.schedule,command:'start'}}],[{...item,secret:'token'}],[item,item],[{...item,selected:true}]]){const g=fixture({transport:async()=>Response.json({ok:true,generation,mode:'saved_profiles',execution:'disabled',items,selectedProfileId:null})});assert.deepEqual(await g.call({action:'list',...scope}),{status:'unavailable'});g.dispose();}
});
test('session replacement fences stale results and requires a new server generation proof',async()=>{
 let release,entered;const started=new Promise(resolve=>entered=resolve),hold=new Promise(resolve=>release=resolve);let wait=false;
 const f=fixture({transport:async()=>{if(wait){entered();await hold;}return Response.json({ok:true,generation,mode:'saved_profiles',execution:'disabled',items:[item],selectedProfileId:null});}});
 assert.equal((await f.call({action:'list',...scope})).status,'ready');wait=true;const result=f.call({action:'list',...scope});await started;f.replaceSession();release();assert.deepEqual(await result,{status:'unavailable'});assert.deepEqual(await f.call({action:'select',...scope,profileId,expectedRevision:1,operationId}),{status:'unavailable'});f.dispose();
});
test('a transport or response stream that never settles times out and releases the pending scope',async()=>{
 for(const stalled of [()=>new Promise(()=>{}),async()=>new Response(new ReadableStream({start(){}}))]){let hold=true;const f=fixture({timeoutMs:25,transport:(...args)=>hold?stalled(...args):Promise.resolve(Response.json({ok:true,generation,mode:'saved_profiles',execution:'disabled',items:[item],selectedProfileId:null}))});assert.deepEqual(await f.call({action:'list',...scope}),{status:'unavailable'});hold=false;assert.equal((await f.call({action:'list',...scope})).status,'ready');f.dispose();}
});
test('account overview accepts only bound augmented items and cannot bootstrap mutation authority',async()=>{
 const overviewItem={...item,campaignId:scope.campaignId,groupId:scope.groupId,productId:scope.productId};
 const f=fixture({transport:async(url,init)=>{assert.deepEqual(JSON.parse(init.body),{action:'overview',connectionId});return Response.json({ok:true,generation,mode:'saved_profiles',execution:'disabled',items:[overviewItem]});}});
 const result=await f.call({action:'overview',connectionId});assert.equal(result.status,'ready');assert.equal(result.connectionId,connectionId);assert.deepEqual(result.items,[overviewItem]);assert.equal(Object.hasOwn(result,'campaignId'),false);assert.deepEqual(await f.call({action:'select',...scope,profileId,expectedRevision:1,operationId}),{status:'unavailable'});f.dispose();
 assert.equal(validInput({action:'overview',connectionId,groupId:'grp-one'}),false);
 for(const poisoned of [{...overviewItem,groupId:'other'},{...overviewItem,settings:{...settings,windows:[{...settings.windows[0],command:'start'}]}}]){const g=fixture({transport:async()=>Response.json({ok:true,generation,mode:'saved_profiles',execution:'disabled',items:[poisoned]})});assert.deepEqual(await g.call({action:'overview',connectionId}),{status:'unavailable'});g.dispose();}
});

test('deletion consumes current stopped-state preparation before the server delete and does not expose the guard',async()=>{
 const sent=[];let prepared=0;const f=fixture({prepareDelete:async x=>{prepared++;assert.equal(x.input.profileId,profileId);assert.equal(await x.guard(),true);return {ok:true};},transport:async(_u,init)=>{const body=JSON.parse(init.body);sent.push(body);return Response.json({ok:true,generation,mode:'saved_profiles',execution:'disabled',...(body.action==='list'?{items:[item],selectedProfileId:null}:{item:null,revision:2,replayed:false})});}});
 try{await f.call({action:'list',...scope});assert.equal((await f.call({action:'delete',...scope,profileId,expectedRevision:1,operationId})).status,'ready');assert.equal(prepared,1);assert.deepEqual(sent.map(x=>x.action),['list','delete']);assert.equal(Object.hasOwn(sent[1],'guard'),false);}finally{f.dispose();}
});
test('running bids or a changed identity prevent deletion transport',async()=>{
 for(const change of [false,true]){let f,deleted=0;f=fixture({prepareDelete:async()=>{if(change)f.replaceSession();return change?{ok:true}:{ok:false,reason:'group_running'};},transport:async(_u,init)=>{const b=JSON.parse(init.body);if(b.action==='delete')deleted++;return Response.json({ok:true,generation,mode:'saved_profiles',execution:'disabled',items:[item],selectedProfileId:null});}});try{await f.call({action:'list',...scope});const result=await f.call({action:'delete',...scope,profileId,expectedRevision:1,operationId});assert.notEqual(result.status,'ready');assert.equal(deleted,0);}finally{f.dispose();}}
});
