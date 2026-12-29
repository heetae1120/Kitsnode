import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createNaverCrossExclusionProvider,crossExclusionPlanHash} from './autobid-cross-exclusion-provider.mjs';
const ids={actor:'00000000-0000-4000-8000-000000000001',session:'00000000-0000-4000-8000-000000000002',connection:'00000000-0000-4000-8000-000000000003',delegation:'00000000-0000-4000-8000-000000000004',authority:'00000000-0000-4000-8000-000000000005',plan:'00000000-0000-4000-8000-000000000006',operation:'00000000-0000-4000-8000-000000000007',profileA:'00000000-0000-4000-8000-000000000008',profileB:'00000000-0000-4000-8000-000000000009'};
const actor={id:ids.actor,sessionId:ids.session,expiresAtMs:1000000};
const input={actor,connectionId:ids.connection,campaignId:'cmp-test'};
const groups=['grp-a','grp-b'];
const makeTarget=g=>({nccTargetId:g==='grp-a'?'tgt-a':'tgt-b',ownerId:g,targetTp:'RESTRICT_KEYWORD_TARGET',editTm:'v1',target:[{keyword:'수동제외',type:2,date:123},{keyword:'옛대표',type:1,date:124}]});
function fixture(options={}){
 const targets=new Map(groups.map(g=>[g,makeTarget(g)])),calls=[],events=[];
 let plan=null,state=null,version=1,stopped=true,running=false,role='MASTER',writeAllowed=true;
 const binding={ownerId:null,connectionId:ids.connection,customerId:'456',adAccountId:'789',connectionRevision:1,delegationGeneration:ids.delegation,authorityGeneration:ids.authority,readAllowed:true};
 const credentials={apiKey:'test-key',secretKey:'test-secret',principalCustomerId:'123'};
 const journal={
  async reserve(q){events.push({event:'reserve',q});if(options.denyJournal)return {ok:false};if(state)return {ok:true,state,replayed:true};assert.equal(q.planHash,crossExclusionPlanHash(plan));state='reserved';return {ok:true,state,replayed:false};},
  async consume(q){events.push({event:'consume',q});state='sending';if(options.consumeThrows)throw Error('unknown commit');return {ok:true,consumed:true};},
  async finishStep(q){events.push({event:'finishStep',q});return {ok:true};},
  async finish(q){events.push({event:'finish',q});state=q.outcome;return {ok:true};}
 };
 const fetcher=async(url,request)=>{
  const u=new URL(url);calls.push({url:u.href,...request});
  if(u.pathname==='/ad-accounts')return Response.json({content:[{adAccountNo:'789',roleName:role,adAccount:{masterCustomerId:'456'}}],last:true});
  if(u.pathname==='/ncc/campaigns/cmp-test')return Response.json({customerId:'456',nccCampaignId:'cmp-test',campaignTp:'SHOPPING'});
  if(u.pathname.startsWith('/ncc/adgroups/'))return Response.json({customerId:'456',nccCampaignId:'cmp-test',nccAdgroupId:u.pathname.split('/').at(-1),adgroupType:'SHOPPING',userLock:stopped});
  if(u.pathname==='/ncc/targets'){
   assert.equal(u.searchParams.get('types'),'RESTRICT_KEYWORD_TARGET');
   const target=targets.get(u.searchParams.get('ownerId'));return Response.json(options.missingTarget?[]:[target]);
  }
  if(request.method==='PUT'){
   events.push({event:'PUT'});if(options.failPut)throw Error('credential-secret-error');
   assert.equal(request.headers['X-Signature'],createHmac('sha256',credentials.secretKey).update(`100000.PUT.${u.pathname}`).digest('base64'));
   const body=JSON.parse(request.body);assert.equal(u.pathname,'/ncc/targets/'+body.nccTargetId);assert.equal(body.targetTp,'RESTRICT_KEYWORD_TARGET');
   assert.ok(body.target.some(r=>r.keyword==='수동제외'&&r.type===2&&r.date===123),'manual row metadata preserved');
   const row={...body,editTm:`v${++version}`};targets.set(body.ownerId,row);return Response.json(row);
  }
  throw Error('unexpected endpoint');
 };
 const provider=createNaverCrossExclusionProvider({enabled:true,writeEnabled:options.writeEnabled!==false,resolveBinding:async()=>({...binding,automationRunning:running,writeAllowed}),resolvePlan:async()=>({ok:true,plan}),getOperatorCredentials:async()=>credentials,fetcher,journal,now:()=>100000,timeoutMs:1000});
 return {provider,calls,events,targets,getState:()=>state,setStopped:x=>{stopped=x;},setRunning:x=>{running=x;},setRole:x=>{role=x;},setWriteAllowed:x=>{writeAllowed=x;},setPlan:p=>{plan=p;},async prepare(){
  const reads=[];for(const groupId of groups){const read=await provider.readGroup({...input,groupId});assert.equal(read.ok,true);reads.push(read);}
  plan={id:ids.plan,version:1,connectionId:ids.connection,campaignId:'cmp-test',confirmed:true,productCohortVerified:true,shoppingProductId:'91403238429',groups:reads.map((r,i)=>({groupId:r.groupId,profileId:i?ids.profileB:ids.profileA,profileRevision:1,representativeKeyword:i?'미니보조배터리':'리큐엠',expectedTargetId:r.targetId,expectedSnapshotFingerprint:r.fingerprint,ownershipRevision:1,ownershipVerified:true,managedRows:[{keyword:'옛대표',matchType:'EXACT'}],desiredManaged:[{keyword:i?'리큐엠':'미니보조배터리',matchType:'EXACT'}]}))};
  return {request:{...input,operationId:ids.operation,planId:ids.plan,planVersion:1,planHash:crossExclusionPlanHash(plan)},plan};
 }};
}

test('read-only keyword inspection while automation runs performs GETs and cannot authorize applying',async()=>{
 const f=fixture();f.setRunning(true);f.setStopped(false);const result=await f.provider.readGroup({...input,groupId:'grp-a',readOnlySnapshot:true});assert.equal(result.ok,true);assert.equal(result.automationRunning,true);assert.ok(result.rows.some(r=>r.keyword==='수동제외'));assert.ok(f.calls.every(c=>c.method==='GET'));assert.equal(f.events.some(e=>e.event==='PUT'),false);
});
test('cross-exclusion transport and mutation require explicit enablement',async()=>{
 assert.equal((await createNaverCrossExclusionProvider().apply()).reason,'disabled');
 const f=fixture({writeEnabled:false}),{request}=await f.prepare();assert.equal((await f.provider.apply(request)).reason,'writes_disabled');assert.equal(f.calls.filter(c=>c.method==='PUT').length,0);
});
test('target read returns verified group data without exposing credential or ownership claims',async()=>{
 const f=fixture(),r=await f.provider.readGroup({...input,groupId:'grp-a'});assert.equal(r.status,'observed');assert.equal(r.groupStopped,true);assert.equal(r.rows[0].matchType,'PHRASE');assert.equal(JSON.stringify(r).includes('test-secret'),false);assert.match(r.fingerprint,/^[a-f0-9]{64}$/);
});
test('whole-list writes add to all groups before removing only managed obsolete rows',async()=>{
 const f=fixture(),{request}=await f.prepare(),r=await f.provider.apply(request);assert.equal(r.status,'observed_applied');assert.equal(r.writeCount,4);
 const puts=f.calls.filter(c=>c.method==='PUT').map(c=>JSON.parse(c.body));assert.deepEqual(puts.map(p=>p.ownerId),['grp-a','grp-b','grp-a','grp-b']);
 assert.equal(puts[0].target.some(r=>r.keyword==='옛대표'),true);assert.equal(puts[1].target.some(r=>r.keyword==='옛대표'),true);
 assert.deepEqual(f.targets.get('grp-a').target.map(r=>r.keyword),['수동제외','미니보조배터리']);
 assert.deepEqual(f.targets.get('grp-b').target.map(r=>r.keyword),['수동제외','리큐엠']);
 assert.equal(f.events.findIndex(e=>e.event==='consume')<f.events.findIndex(e=>e.event==='PUT'),true);assert.equal(f.getState(),'applied');
});
test('provider-running or automation-running groups cannot be changed',async()=>{
 for(const mode of ['provider','automation']){const f=fixture(),{request}=await f.prepare();if(mode==='provider')f.setStopped(false);else f.setRunning(true);assert.equal((await f.provider.apply(request)).reason,'group_running_or_unverified');assert.equal(f.calls.filter(c=>c.method==='PUT').length,0);}
});
test('READ_ONLY or lost delegated write permission cannot mutate exclusions',async()=>{
 for(const mode of ['role','permission']){const f=fixture(),{request}=await f.prepare();if(mode==='role')f.setRole('READ_ONLY');else f.setWriteAllowed(false);assert.equal((await f.provider.apply(request)).ok,false);assert.equal(f.calls.filter(c=>c.method==='PUT').length,0);}
});
test('changed snapshots or unconfirmed/changed approved plan are rejected',async()=>{
 const f=fixture(),{request}=await f.prepare();f.targets.get('grp-a').target.push({keyword:'새수동',type:1});assert.equal((await f.provider.apply(request)).reason,'snapshot_changed');
 const g=fixture(),p=await g.prepare();p.plan.confirmed=false;g.setPlan(p.plan);assert.equal((await g.provider.apply(p.request)).reason,'plan_unavailable');
 assert.equal([...f.calls,...g.calls].filter(c=>c.method==='PUT').length,0);
});
test('unproven ownership, incorrect cross assignment and manual representative exclusion block',async()=>{
 for(const mode of ['ownership','assignment','manual']){
  const f=fixture();if(mode==='manual')f.targets.get('grp-a').target.push({keyword:'리큐',type:2});
  const {request,plan}=await f.prepare();if(mode==='ownership')plan.groups[0].managedRows=[{keyword:'없는항목',matchType:'EXACT'}];if(mode==='assignment')plan.groups[0].desiredManaged=[{keyword:'임의키워드',matchType:'EXACT'}];
  request.planHash=crossExclusionPlanHash(plan);const r=await f.provider.apply(request);assert.equal(r.ok,false);assert.equal(f.calls.filter(c=>c.method==='PUT').length,0);
 }
});
test('missing Target is a blocker; no guessed create endpoint is called',async()=>{
 const f=fixture({missingTarget:true});const r=await f.provider.readGroup({...input,groupId:'grp-a'});assert.equal(r.ok,false);assert.equal(f.calls.some(c=>c.method==='POST'),false);
});
test('intermediate union cannot exceed provider limit even if final would fit',async()=>{
 const f=fixture();for(const groupId of groups)f.targets.get(groupId).target=[{keyword:'수동제외',type:2,date:123},...Array.from({length:69},(_,i)=>({keyword:`예전${i}`,type:1}))];
 const {request,plan}=await f.prepare();for(const g of plan.groups)g.managedRows=Array.from({length:69},(_,i)=>({keyword:`예전${i}`,matchType:'EXACT'}));request.planHash=crossExclusionPlanHash(plan);
 assert.equal((await f.provider.apply(request)).reason,'intermediate_exclusion_limit');assert.equal(f.calls.filter(c=>c.method==='PUT').length,0);
});
test('durable journal must approve plan before any external mutation',async()=>{
 const f=fixture({denyJournal:true}),{request}=await f.prepare();assert.equal((await f.provider.apply(request)).reason,'journal_unavailable');assert.equal(f.calls.filter(c=>c.method==='PUT').length,0);
});
test('unknown write result is never replayed and reports partial/unknown status',async()=>{
 const f=fixture({failPut:true}),{request}=await f.prepare();const first=await f.provider.apply(request);assert.equal(first.status,'unconfirmed');assert.equal(first.reason,'partial_or_unknown_result');assert.equal(f.getState(),'unknown');const again=await f.provider.apply(request);assert.equal(again.status,'recorded');assert.equal(f.calls.filter(c=>c.method==='PUT').length,1);assert.equal(JSON.stringify(first).includes('credential'),false);
});
test('uncertain consume is a durable unknown fence without PUT',async()=>{
 const f=fixture({consumeThrows:true}),{request}=await f.prepare();assert.equal((await f.provider.apply(request)).status,'unconfirmed');assert.equal(f.getState(),'unknown');assert.equal(f.calls.filter(c=>c.method==='PUT').length,0);
});

test('one direct exclusion preserves manual metadata and existing cross entries and verifies the remote list again',async()=>{
 const f=fixture();
 f.targets.get('grp-a').target=[{keyword:'수동제외',type:2,date:123},{keyword:'미니보조배터리',type:1,date:124}];
 f.targets.get('grp-b').target=[{keyword:'수동제외',type:2,date:123},{keyword:'리큐엠',type:1,date:125}];
 const {request,plan}=await f.prepare();
 plan.groups[0].managedRows=[{keyword:'미니보조배터리',matchType:'EXACT'}];
 plan.groups[1].managedRows=[{keyword:'리큐엠',matchType:'EXACT'}];
 plan.groups[0].directAdd={keyword:'새로 제외',matchType:'EXACT'};
 request.planHash=crossExclusionPlanHash(plan);
 const result=await f.provider.apply(request);
 assert.equal(result.status,'observed_applied',JSON.stringify(result));
 assert.equal(result.writeCount,1);
 const index=f.calls.findIndex(call=>call.method==='PUT');
 assert.deepEqual(JSON.parse(f.calls[index].body).target,[
  {keyword:'수동제외',type:2,date:123},{keyword:'미니보조배터리',type:1,date:124},{keyword:'새로 제외',type:1}
 ]);
 assert.ok(f.calls.slice(index+1).some(call=>new URL(call.url).pathname==='/ncc/targets'));
 assert.deepEqual(f.targets.get('grp-b').target,[{keyword:'수동제외',type:2,date:123},{keyword:'리큐엠',type:1,date:125}]);
 assert.equal(f.getState(),'applied');
});

test('direct exclusion refuses incidental cross changes and never writes them',async()=>{
 const f=fixture(),{request,plan}=await f.prepare();
 plan.groups[0].directAdd={keyword:'새로 제외',matchType:'EXACT'};
 request.planHash=crossExclusionPlanHash(plan);
 assert.equal((await f.provider.apply(request)).reason,'invalid_plan');
 assert.equal(f.calls.filter(call=>call.method==='PUT').length,0);
});
