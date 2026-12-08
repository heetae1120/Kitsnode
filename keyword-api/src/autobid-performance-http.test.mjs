import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidPerformanceHttp} from './autobid-performance-http.mjs';
import {fingerprintPerformanceBinding} from './autobid-performance-report.mjs';
const origin='https://desktop.invalid',now=Date.parse('2026-12-02T03:00:00Z'),connectionId='11111111-1111-4111-8111-111111111111',actorId='22222222-2222-4222-8222-222222222222',generation='33333333-3333-4333-8333-333333333333';
const binding={ownerId:actorId,connectionId,productId:'nad-one',campaignId:'cmp-one',groupId:'grp-one',customerId:'101',adAccountId:'202',connectionRevision:1,delegationGeneration:generation,authorityGeneration:generation};
const body={action:'generate',connectionId,productId:'nad-one',since:'2026-12-01',until:'2026-12-01',format:'json'};
const request=(value=body,extra={})=>new Request('https://server.invalid/api/admin/performance-report',{method:'POST',headers:{origin,authorization:'Bearer e30.test.signature','content-type':'application/json',...extra},body:JSON.stringify(value)});
const make=(extra={})=>createAutobidPerformanceHttp({enabled:true,origin,verifySession:async()=>({id:actorId,sessionId:generation,expiresAtMs:now+60000}),allowRequest:async()=>true,resolveTarget:async()=>({...binding}),readerForTarget:async()=>({readHourly:async()=>({status:'no_data',source:'naver_searchad_stats',kind:'hourly',binding:{customerId:'101',targetId:'nad-one',date:'2026-12-01'},observedAtMs:now,currency:'KRW',vatIncluded:true,coverage:'unverified',dataThroughMs:null,budgetEligible:false,sourceTimes:{compTm:null,cycleBaseTm:null},hours:[]})}),now:()=>now,...extra});
test('performance route disabled by default and rejects wrong origin, unauthenticated, stale and extra authority',async()=>{
 assert.equal((await createAutobidPerformanceHttp()(request())).status,404);
 assert.equal((await make()(request(body,{origin:'https://other.invalid'}))).status,403);
 assert.equal((await make()(request(body,{authorization:''}))).status,401);
 assert.equal((await make({verifySession:async()=>null})(request())).status,401);
 assert.equal((await make()(request({...body,administrator:true}))).status,400);
 assert.equal((await make({allowRequest:async()=>false})(request())).status,429);
});

test('interactive opt-out removes both report deadlines but still cancels stalled target preparation',async()=>{
 const original=setTimeout;const deadlines=[];globalThis.setTimeout=(fn,ms,...args)=>{deadlines.push(ms);return original(fn,ms,...args)};
 try{const result=await make({timeoutMs:null,prepareTarget:async value=>{assert.equal(value.token,'e30.test.signature');assert.equal(value.actor.id,actorId);return true;}})(request());assert.equal(result.status,200);assert.equal(deadlines.includes(30000),false);assert.equal(deadlines.includes(35000),false);}finally{globalThis.setTimeout=original;}
 const controller=new AbortController();let entered;const started=new Promise(resolve=>entered=resolve);const req=new Request(request(),{signal:controller.signal});
 const pending=make({timeoutMs:null,prepareTarget:async()=>{entered();return new Promise(()=>{})}})(req);await started;controller.abort();assert.equal((await pending).status,408);
});
test('authorized JSON and offline HTML responses preserve unknown hours and never include tokens or private actor fields',async()=>{
 for(const format of ['json','html']){
  const response=await make()(request({...body,format}));assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  const result=await response.json();assert.equal(result.status,'no_data');assert.equal(result.report.metrics.total.cost,null);assert.equal(result.report.metrics.total.roas,null);assert.equal(JSON.stringify(result).includes(actorId),false);assert.equal(JSON.stringify(result).includes('signature'),false);
  if(format==='html')assert.match(result.html,/管理|관리자 검토/);
 }
});

test('late session revocation, expiry and scope changes during final verification prevent report disclosure',async()=>{
 for(const mode of ['session','scope','expiry']){
  let verifications=0,current={...binding},clock=now;
  const handler=make({now:()=>clock,resolveTarget:async()=>current,verifySession:async()=>{
   verifications++;
   if(verifications===2){if(mode==='session')return null;if(mode==='scope')current={...binding,connectionRevision:2};if(mode==='expiry')clock=now+60000;}
   return {id:actorId,sessionId:generation,expiresAtMs:now+60000};
  }});
  const response=await handler(request());assert.equal(response.status,mode==='scope'?403:401);assert.equal('report' in await response.json(),false);
 }
});

test('the entire HTTP deadline also bounds a stalled final session verification',async()=>{
 let calls=0;
 const handler=make({timeoutMs:25,verifySession:async()=>++calls===1?{id:actorId,sessionId:generation,expiresAtMs:now+60000}:new Promise(()=>{})});
 const response=await handler(request());assert.equal(response.status,504);assert.equal('report' in await response.json(),false);assert.equal(calls,2);
});

test('export scope verification checks current authority without another statistics query',async()=>{
 let reads=0;const handler=make({mode:'verify',readerForTarget:async()=>{reads++;throw Error('must not fetch')}});
 const verify={action:'verify',connectionId,productId:'nad-one',bindingFingerprint:fingerprintPerformanceBinding(binding),reportId:'a'.repeat(64)};
 const response=await handler(request(verify));assert.equal(response.status,200);assert.deepEqual(await response.json(),{ok:true,scopeValid:true,bindingFingerprint:verify.bindingFingerprint});assert.equal(reads,0);
 assert.equal((await handler(request({...verify,bindingFingerprint:'b'.repeat(64)}))).status,403);
 assert.equal((await handler(request(body))).status,400);
});
test('generated report remains verifiable after dialog target-proof expiry only after fresh preparation; changed bindings still fail',async()=>{
 let expired=false,current={...binding},prepares=0,statistics=0;
 const resolveTarget=async()=>expired?null:current;
 const source={readHourly:async()=>{statistics++;return {status:'no_data',source:'naver_searchad_stats',kind:'hourly',binding:{customerId:'101',targetId:'nad-one',date:'2026-12-01'},observedAtMs:now,currency:'KRW',vatIncluded:true,coverage:'unverified',dataThroughMs:null,budgetEligible:false,sourceTimes:{compTm:null,cycleBaseTm:null},hours:[]};}};
 const generated=await (await make({resolveTarget,readerForTarget:async()=>source})(request())).json();assert.equal(generated.ok,true);const readCount=statistics;
 const verify={action:'verify',connectionId,productId:'nad-one',bindingFingerprint:generated.report.scope.bindingFingerprint,reportId:'a'.repeat(64)};
 expired=true;const handler=make({mode:'verify',resolveTarget,readerForTarget:async()=>{statistics++;throw Error('no statistics during verification');},prepareTarget:async()=>{prepares++;expired=false;return true;}});
 assert.equal((await handler(request(verify))).status,200);assert.equal(prepares,1);assert.equal(statistics,readCount);
 for(const changed of [{connectionRevision:2},{authorityGeneration:connectionId},{groupId:'grp-different'}]){expired=true;current={...binding,...changed};assert.equal((await handler(request(verify))).status,403);assert.equal(statistics,readCount);}
 expired=true;const denied=make({mode:'verify',resolveTarget,prepareTarget:async()=>false});assert.equal((await denied(request(verify))).status,403);
});

test('history remains behind authenticated HTTP and final scope validation while old reports do not touch the provider',async()=>{
 const old='2026-06-01',oldBody={...body,since:old,until:old},calls=[];
 const history={readDays:async value=>{calls.push(value);return {ok:true,days:[]}},saveDay:async()=>{throw Error('must not save')}};
 const handler=make({history,readerForTarget:async()=>({readHourly:async()=>{throw Error('must not request old hours')}})});
 const response=await handler(request(oldBody));assert.equal(response.status,200);const result=await response.json();assert.equal(result.status,'partial');assert.equal(result.report.sources[0].reason,'history_not_collected');assert.equal(calls.length,1);assert.equal(calls[0].actor.id,actorId);
 const denied=make({history,verifySession:async()=>null});assert.equal((await denied(request(oldBody))).status,401);assert.equal(calls.length,1);
 let verification=0;const revoked=make({history,verifySession:async()=>++verification===1?{id:actorId,sessionId:generation,expiresAtMs:now+60000}:null});assert.equal((await revoked(request(oldBody))).status,401);
 const unavailable=make({history:{...history,readDays:async()=>null}});const failure=await unavailable(request(oldBody));assert.equal(failure.status,409);assert.equal('report'in await failure.json(),false);
});
