import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAutobidProfileStart} from './autobid-profile-execution.mjs';
import {createAutobidProfileExecutionHttp} from './autobid-profile-execution-http.mjs';
function fixture(){
 const now=Date.parse('2026-12-04T01:00:00Z'),actor={id:randomUUID(),sessionId:randomUUID(),expiresAtMs:now+60000},scope={connectionId:randomUUID(),campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'},settings={minBid:50,maxBid:500,maxChange:50,dailyBudget:10000,windows:[{day:4,startMinute:540,endMinute:1080,pcRank:2,mobileRank:3,maxBid:500}]},p={id:randomUUID(),revision:1,selected:true,name:'기본',settings,representativeKeyword:'리큐엠',device:'pc',searchSurface:'shopping',schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'bid_only'}};
 const state={ruleId:randomUUID(),ruleVersion:1,controlVersion:1,running:false,stopReason:null,startAllowed:true,blockReason:'none',settingsFingerprint:'a'.repeat(64),date:'2026-12-04',spendWon:100,observedAtMs:now,dailyBudgetWon:10000,inFlight:false,settings:{minBid:50,maxBid:500,maxChange:50,windows:settings.windows,singleWriterAgreement:true}};
 let running=false,starts=0,prepares=0,source=true,cross=true,mutate=false;const stops=[];
 const deps={enabled:true,now:()=>now,profiles:{call:async()=>({ok:true,item:structuredClone(p)})},drafts:{read:async()=>({ok:true,revision:2,settings:structuredClone(settings)})},prepareTarget:async()=>{prepares++;return true;},resolveTarget:async()=>scope,rankSourceReady:async()=>source,verifyCrossProfile:async()=>({ok:cross}),startSaved:async input=>{starts++;assert.equal(input.expectedRevision,2);assert.deepEqual(input.settings,settings);assert.equal(input.profileContext.profileId,p.id);running=true;if(mutate)p.revision++;return {...state,running:true,startAllowed:false,blockReason:'already_running',controlVersion:2};},control:{control:async input=>{if(input.action==='stop'){stops.push(input);running=false;}return {...state,running,startAllowed:!running,blockReason:running?'already_running':'none',controlVersion:running?2:1};}}};
 const input={action:'start',...scope,profileId:p.id,expectedProfileRevision:1,operationId:randomUUID()};return {deps,actor,input,p,stops,get starts(){return starts;},get prepares(){return prepares;},setSource:x=>source=x,setCross:x=>cross=x,setMutate:()=>mutate=true,run:()=>createAutobidProfileStart(deps)({actor,input,token:'synthetic'})};
}
test('profile ON uses server saved settings and guarded start, reports observation wait without changing ad switches',async()=>{
 const f=fixture(),result=await f.run();assert.equal(result.ok,true);assert.equal(result.state.running,true);assert.equal(result.automationState,'awaiting_observations');assert.equal(result.advertisingChanged,false);assert.equal(f.starts,1);assert.equal(f.stops.length,0);
});
test('missing source, unapplied cross exclusions, unselected/unsupported profile and draft mismatch prevent start',async()=>{
 for(const change of [f=>f.setSource(false),f=>f.setCross(false),f=>{f.p.selected=false;},f=>{f.p.device='both';},f=>{f.deps.drafts.read=async()=>({ok:true,revision:2,settings:{...f.p.settings,maxBid:1000}});}]){const f=fixture();change(f);assert.equal((await f.run()).ok,false);assert.equal(f.starts,0);}
});
test('profile changed during guarded start triggers an exact-rule stop and never reports success',async()=>{
 const f=fixture();f.setMutate();const result=await f.run();assert.equal(result.ok,false);assert.equal(result.reason,'start_unconfirmed');assert.equal(f.starts,1);assert.equal(f.stops.length,1);assert.ok(f.stops[0].ruleId);assert.equal(f.stops[0].productId,f.input.productId);
});
test('profile HTTP rejects unauthenticated and client-supplied settings before start',async()=>{
 const f=fixture(),origin='https://admin.example.invalid';let calls=0;
 const handle=createAutobidProfileExecutionHttp({enabled:true,origin,verifySession:async()=>f.actor,verifyOperator:async()=>true,allowRequest:async()=>true,now:f.deps.now,start:async x=>{calls++;return createAutobidProfileStart(f.deps)(x);}});
 const send=(body,authenticated=true)=>handle(new Request(origin+'/api/autobid-profile-execution',{method:'POST',headers:{origin,'content-type':'application/json',...(authenticated?{authorization:'Bearer synthetic'}:{})},body:JSON.stringify(body)}));
 assert.equal((await send(f.input,false)).status,401);assert.equal((await send({...f.input,settings:f.p.settings})).status,400);assert.equal(calls,0);
 const response=await send(f.input);assert.equal(response.status,200);assert.equal((await response.json()).advertisingChanged,false);
});
test('disabled profile start is inert',async()=>{assert.deepEqual(await createAutobidProfileStart()({}),{ok:false,reason:'disabled'});});

test('future managed registration returns a stopped approved rule without starting it, including HTTP',async()=>{
 const f=fixture();f.p.schedule.endAction='stop_ad';f.p.settings.windows[0].startMinute=660;
 const stopped=await f.deps.control.control({action:'status'});
 f.deps.startSaved=async input=>{assert.equal(input.registerOnly,true);return stopped;};
 const result=await f.run();assert.equal(result.ok,true);assert.equal(result.automationState,'reserved');assert.equal(result.state.running,false);assert.equal(f.stops.length,0);
 const origin='https://admin.example.invalid',handle=createAutobidProfileExecutionHttp({enabled:true,origin,verifySession:async()=>f.actor,verifyOperator:async()=>true,allowRequest:async()=>true,now:f.deps.now,start:x=>createAutobidProfileStart(f.deps)(x)});
 const response=await handle(new Request(origin+'/api/autobid-profile-execution',{method:'POST',headers:{origin,'content-type':'application/json',authorization:'Bearer synthetic'},body:JSON.stringify(f.input)}));
 assert.equal(response.status,200);assert.equal((await response.json()).automationState,'reserved');
 f.p.settings.windows[0].startMinute=540;
 f.deps.startSaved=async input=>{assert.equal(input.registerOnly,false);return stopped;};
 assert.equal((await f.run()).ok,false,'a due start cannot accept a stopped reservation response');
});

test('a reservation-only request never starts a due profile or one that crosses the boundary during preparation',async()=>{
 const due=fixture();due.input.reservationOnly=true;due.p.schedule.endAction='stop_ad';
 assert.equal((await due.run()).reason,'reservation_time_passed');assert.equal(due.starts,0);
 const crossing=fixture();crossing.input.reservationOnly=true;crossing.p.schedule.endAction='stop_ad';crossing.p.settings.windows[0].startMinute=605;
 const initial=crossing.deps.now();let clock=initial;
 crossing.deps.now=()=>clock;crossing.actor.expiresAtMs=initial+600000;
 crossing.deps.verifyCrossProfile=async()=>{clock=initial+5*60000;return {ok:true};};
 assert.equal((await crossing.run()).reason,'reservation_time_passed');assert.equal(crossing.starts,0);
});

async function resumeFixture(){
 const f=fixture(),initial=await f.deps.control.control({action:'status'});let state=structuredClone(initial),starts=0,budget=0,mutateBudget=false,mutateCross=false;
 const originalCross=f.deps.verifyCrossProfile;
 f.input={...f.input,action:'resume',expectedRuleId:initial.ruleId,expectedRuleVersion:initial.ruleVersion,expectedControlVersion:initial.controlVersion};
 f.deps.refreshBudget=async()=>{budget++;if(mutateBudget)state.controlVersion++;};
 f.deps.verifyCrossProfile=async x=>{if(mutateCross)state.controlVersion++;return originalCross(x);};
 f.deps.control.control=async x=>{if(x.action==='start'){starts++;if(x.review.controlVersion!==state.controlVersion)return null;state={...state,running:true,startAllowed:false,blockReason:'already_running',controlVersion:state.controlVersion+1};}if(x.action==='stop'){f.stops.push(x);if(x.expectedControlVersion===state.controlVersion)state={...state,running:false};}return structuredClone(state);};
 return {...f,initial,get starts(){return starts;},get budget(){return budget;},setState:x=>Object.assign(state,x),changeDuringBudget:()=>mutateBudget=true,changeDuringCross:()=>mutateCross=true,run:()=>createAutobidProfileStart(f.deps)({actor:f.actor,input:f.input,token:'synthetic'})};
}
test('resume uses fresh budget and existing exact control review, never prepares or reapproves a rule',async()=>{
 const f=await resumeFixture();f.deps.startSaved=()=>{throw Error('must not reprepare');};const result=await f.run();assert.equal(result.ok,true);assert.equal(f.budget,1);assert.equal(f.starts,1);assert.equal(result.state.ruleVersion,f.initial.ruleVersion);assert.equal(result.state.controlVersion,f.initial.controlVersion+1);
});
test('resume holds on stale controls, concurrent manual stops, unavailable budget or profile changes',async()=>{
 for(const change of [f=>f.input.expectedControlVersion++,f=>f.input.expectedRuleVersion++,f=>f.changeDuringBudget(),f=>f.changeDuringCross(),f=>f.setState({startAllowed:false,blockReason:'budget_unavailable'}),f=>f.p.revision++]){const f=await resumeFixture();change(f);assert.equal((await f.run()).ok,false);assert.equal(f.stops.length,0);}
});
test('resume rejects partial expected versions and retains authenticated HTTP contract',async()=>{
 const f=await resumeFixture(),origin='https://admin.example.invalid',handle=createAutobidProfileExecutionHttp({enabled:true,origin,verifySession:async()=>f.actor,verifyOperator:async()=>true,allowRequest:async()=>true,now:f.deps.now,start:x=>createAutobidProfileStart(f.deps)(x)}),send=x=>handle(new Request(origin+'/api/autobid-profile-execution',{method:'POST',headers:{origin,'content-type':'application/json',authorization:'Bearer synthetic'},body:JSON.stringify(x)}));
 const incomplete={...f.input};delete incomplete.expectedRuleVersion;assert.equal((await send(incomplete)).status,400);assert.equal((await send(f.input)).status,200);
});


test('independent profile, draft and control reads overlap after target validation and drain before failure returns',async()=>{
 const f=fixture();let release;const wait=new Promise(r=>release=r),entered=[];
 for(const [owner,key] of [[f.deps.profiles,'call'],[f.deps.drafts,'read'],[f.deps.control,'control']]){const original=owner[key];owner[key]=async(...args)=>{entered.push(key);await wait;return original(...args);};}
 const work=f.run();await new Promise(r=>setImmediate(r));assert.deepEqual(entered,['call','read','control']);assert.equal(f.starts,0);f.p.revision++;release();assert.equal((await work).reason,'profile_changed');assert.equal(f.starts,0);
 const failed=fixture();let finish;const pending=new Promise(r=>finish=r);failed.deps.profiles.call=async()=>{throw Error('synthetic');};failed.deps.drafts.read=async()=>{await pending;return {ok:false};};let done=false;
 const failure=failed.run().then(x=>{done=true;return x;});await new Promise(r=>setImmediate(r));assert.equal(done,false);assert.equal(failed.starts,0);finish();assert.equal((await failure).ok,false);
});
