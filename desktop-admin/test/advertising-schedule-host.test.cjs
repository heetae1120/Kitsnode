'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAdvertisingScheduleHost,validAdvertisingScheduleRecord}=require('../advertising-schedule-host.cjs');
const {randomUUID}=require('node:crypto');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333',profileId='44444444-4444-4444-8444-444444444444',ruleId='55555555-5555-4555-8555-555555555555';
const scope={connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'},at=x=>Date.parse('2026-12-'+x+'+09:00');
function fixture(extra={}){
 let t=at('04T18:00:00'),listener,seq=0,groupEnabled=extra.initialGroupEnabled??true,controlVersion=3,running=true,profileRevision=2,token='SYNTHETIC_ONLY',sid=sessionId,saveFail=false,inFlight=false;
 const calls=[],saved=new Map(),timers=new Map();
 const session=()=>({actorId,sessionId:sid,token,expiresAtMs:at('08T00:00:00')});
 const windows=()=>extra.windows??Array.from({length:7},(_,day)=>({day,startMinute:1080,endMinute:1380,pcRank:1,mobileRank:1,maxBid:5000}));
 const profile=()=>({id:profileId,revision:profileRevision,selected:true,representativeKeyword:'합성 키워드',device:'pc',searchSurface:'shopping',settings:{minBid:50,maxBid:5000,maxChange:100,dailyBudget:10000,windows:windows()},schedule:extra.schedule??{mode:'weekly',startDate:null,endDate:null,endAction:'stop_ad'}});
 const state=()=>({ruleId,ruleVersion:8,controlVersion,running,stopReason:running?null:'admin_stopped',startAllowed:false,blockReason:running?'already_running':'approval_required',settingsFingerprint:'a'.repeat(64),date:new Date(t+32400000).toISOString().slice(0,10),spendWon:0,observedAtMs:t,dailyBudgetWon:10000,inFlight,settings:{minBid:50,maxBid:5000,maxChange:100,singleWriterAgreement:true,windows:windows()}});
 const group=()=>({status:'ready',actorId,sessionId:sid,...scope,groupEnabled,writeEnabled:true,automationRunning:running,inFlight});
 const ready=()=>({status:'ready',actorId,sessionId:sid,connectionId,productId:scope.productId,profileId,profileRevision,state:state(),automationState:'awaiting_observations',advertisingChanged:false});
 const options={readCampaign:async()=>({status:'ready',actorId,sessionId:sid,connectionId,campaignId:scope.campaignId,campaignEnabled:true,writeEnabled:true,automationRunning:running,inFlight}),updateCampaign:async()=>{throw Error('unexpected campaign write');},enabled:true,getSession:async()=>session(),subscribeSession:fn=>(listener=fn,()=>listener=null),readProfile:async()=>{calls.push('profile');return {status:'ready',actorId,sessionId:sid,...scope,item:profile()};},readControl:async()=>{calls.push('control');return state();},stopBid:async input=>{calls.push('STOP');assert.equal(saved.values().next().value.phase,'stop_sending');assert.equal(input.expectedRuleVersion,8);assert.equal(input.expectedControlVersion,controlVersion);assert.equal(input.ruleId,ruleId);running=false;controlVersion++;return state();},readGroup:async()=>{calls.push('group');return group();},updateGroup:async input=>{calls.push(input.enabled?'ON':'OFF');assert.equal(saved.values().next().value.phase,input.enabled?'on_sending':'off_sending');assert.equal(running,false);groupEnabled=input.enabled;return {...group(),applied:true};},resumeProfile:async input=>{calls.push('RESUME');assert.equal(saved.values().next().value.phase,'resume_sending');assert.equal(input.expectedRuleVersion,8);assert.equal(input.expectedControlVersion,controlVersion);assert.equal(input.expectedRuleId,ruleId);assert.equal(groupEnabled,true);running=true;controlVersion++;return ready();},journal:{load:async a=>{assert.equal(a,actorId);return [...saved.values()].map(x=>structuredClone(x));},save:async r=>{calls.push('save:'+r.phase);if(saveFail)return {ok:false};assert.equal(validAdvertisingScheduleRecord(r),true);saved.set(r.armId,structuredClone(r));return {ok:true};}},now:()=>t,timers:{setTimer:(fn,delay)=>{timers.set(++seq,{fn,delay});return seq;},clearTimer:id=>timers.delete(id)},...extra};
 const host=createAdvertisingScheduleHost(options);
 return {host,options,calls,saved,timers,session,profile,state,ready,group,clock:v=>t=v,now:()=>t,version:()=>controlVersion,running:()=>running,enabled:()=>groupEnabled,saveFailure:()=>saveFail=true,setInFlight:value=>inFlight=value,manualStop:()=>{running=false;controlVersion++;},changeProfile:()=>profileRevision++,renew:()=>{token='SYNTHETIC_RENEWED';listener?.({kind:'refresh_succeeded',actorId,sessionId:sid});},newSession:()=>{sid=randomUUID();listener?.();},arm:async(patch={})=>host.armAfterVerifiedUserStart({session:session(),input:{...scope,profileId,expectedProfileRevision:profileRevision,operationId:randomUUID()},response:ready(),profile:profile(),...patch})};
}

test('future stopped registration needs no budget or bootstrap START/STOP; due budget failure prevents every ON',async()=>{
 for(const reason of ['budget_unavailable','budget_reached',null]){
  let reads=0;const f=fixture({checkStartBudget:async()=>{reads++;return {ok:reason===null,reason};}});
  f.clock(at('04T17:00:00'));f.manualStop();f.host.start();
  assert.equal((await f.arm({response:{...f.ready(),automationState:'reserved'}})).ok,true);
  await f.host.runNow();assert.equal(reads,0);assert.equal(f.calls.includes('STOP'),false);assert.equal(f.host.status().records[0].phase,'off_confirmed');
  f.calls.length=0;f.clock(at('04T18:00:00'));await f.host.runNow();assert.equal(reads,1);
  const row=f.host.status().records[0];
  if(reason){assert.equal(row.phase,'hold');assert.equal(row.reason,reason);assert.equal(f.calls.some(x=>['ON','RESUME'].includes(x)),false);}
  else{assert.equal(row.phase,'running');assert.equal(f.calls.filter(x=>x==='ON').length,1);assert.equal(f.calls.filter(x=>x==='RESUME').length,1);}
  f.host.stop();
 }
});

test('a dated reservation more than eight days away retains a real future boundary',()=>{
 const {schedulePosition}=require('../advertising-schedule-host.cjs');
 const r={windows:[{day:4,startMinute:1080,endMinute:1380}],schedule:{mode:'dated',startDate:'2026-12-18',endDate:'2026-12-18',endAction:'stop_ad'}};
 assert.deepEqual(schedulePosition(r,at('04T17:00:00')),{inside:false,nextBoundaryAtMs:at('18T18:00:00')});
});
test('disabled by default; profile save alone never arms or sends any operation',async()=>{
 const h=createAdvertisingScheduleHost();assert.equal(h.start(),false);assert.equal((await h.armAfterVerifiedUserStart({})).ok,false);const f=fixture();f.host.start();await f.host.runNow();assert.equal(f.saved.size,0);assert.equal(f.calls.length,0);f.host.stop();
});
test('explicit verified ON arms durably; end stops bidding then switches OFF and next start switches ON then resumes using CAS',async()=>{
 const f=fixture();f.host.start();assert.equal((await f.arm()).ok,true);assert.equal(f.saved.size,1);const armed=[...f.saved.values()][0];assert.equal(validAdvertisingScheduleRecord(armed),true);assert.doesNotMatch(JSON.stringify(armed),/SYNTHETIC|token|expiresAt/);await f.host.runNow();assert.equal(f.host.status().records[0].phase,'running');assert.ok(f.calls.includes('group'));assert.deepEqual(f.calls.filter(x=>['STOP','OFF','ON','RESUME'].includes(x)),[]);
 f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal(f.running(),false);assert.equal(f.enabled(),false);assert.equal([...f.saved.values()][0].phase,'off_confirmed');assert.equal(f.version(),4);assert.deepEqual(f.calls.filter(x=>['STOP','OFF','ON','RESUME'].includes(x)),['STOP','OFF']);
 f.clock(at('05T17:59:59'));await f.host.runNow();assert.equal(f.running(),false);f.clock(at('05T18:00:00'));await f.host.runNow();assert.equal(f.running(),true);assert.equal(f.enabled(),true);assert.equal(f.version(),5);assert.equal([...f.saved.values()][0].phase,'running');assert.deepEqual(f.calls.filter(x=>['STOP','OFF','ON','RESUME'].includes(x)),['STOP','OFF','ON','RESUME']);f.host.stop();
});
test('manual control change or profile change disarms without turning ads back on',async()=>{
 for(const change of ['control','profile','callback']){const f=fixture();f.host.start();await f.arm();f.clock(at('04T23:00:00'));await f.host.runNow();f.calls.length=0;if(change==='control')f.manualStop();else if(change==='profile')f.changeProfile();else await f.host.disarm({actorId,connectionId,productId:scope.productId});f.clock(at('05T18:00:00'));await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'disarmed');assert.equal(f.calls.includes('ON'),false);assert.equal(f.calls.includes('RESUME'),false);f.host.stop();}
});
test('manual control change during fresh group read is rejected before provider ON',async()=>{
 let change=false;const g=fixture({readGroup:async()=>{const value=g.group();if(change)g.manualStop();return value;}});g.host.start();await g.arm();g.clock(at('04T23:00:00'));await g.host.runNow();change=true;g.calls.length=0;g.clock(at('05T18:00:00'));await g.host.runNow();assert.equal(g.calls.includes('ON'),false);assert.equal([...g.saved.values()][0].reason,'control_changed');g.host.stop();
});
test('a failed durable write prevents the corresponding mutation',async()=>{
 const f=fixture();f.host.start();await f.arm();f.saveFailure();f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal(f.calls.includes('STOP'),false);assert.equal(f.calls.includes('OFF'),false);f.host.stop();
});
test('unknown OFF result remains held and no later cycle retries the PUT',async()=>{
 let updates=0;const f=fixture({updateGroup:async()=>{updates++;return {status:'unavailable',reason:'write_result_unknown'};}});f.host.start();await f.arm();f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'hold');assert.equal([...f.saved.values()][0].reason,'write_result_unknown');await f.host.runNow();f.clock(at('05T18:00:00'));await f.host.runNow();assert.equal(updates,1);assert.equal(f.calls.includes('RESUME'),false);f.host.stop();
});
test('all recovered sending phases and unfinished ON confirmations are held without replay',async()=>{
 const f=fixture();await f.arm();const base=[...f.saved.values()][0];for(const phase of ['initializing','bootstrap_stopped','stop_sending','off_sending','on_sending','resume_sending','on_confirmed']){let writes=0;const g=fixture({journal:{load:async()=>[{...base,phase,pendingOperationId:phase.endsWith('_sending')?randomUUID():null}],save:async r=>{assert.equal(r.phase,'hold');writes++;return {ok:true};}}});g.host.start();await g.host.runNow();assert.equal(g.host.status().records[0].reason,'write_result_unknown');assert.equal(g.calls.length,0);assert.equal(writes,1);g.host.stop();}
});
test('same session token renewal preserves ownership while another session holds the arm',async()=>{
 for(const renewal of [true,false]){const f=fixture();f.host.start();await f.arm();if(renewal)f.renew();else f.newSession();f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal(f.calls.includes('OFF'),renewal);assert.equal([...f.saved.values()][0].phase,renewal?'off_confirmed':'hold');f.host.stop();}
});
test('clock reversal, invalid profile and non-stop-ad consent cannot silently arm',async()=>{
 for(const patch of [{schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'bid_only'}},{selected:false},{device:'mobile'}]){const f=fixture();assert.equal((await f.arm({profile:{...f.profile(),...patch}})).ok,false);assert.equal(f.saved.size,0);}
 const f=fixture();f.host.start();await f.arm();f.clock(at('04T17:59:59'));await f.host.runNow();assert.equal(f.calls.includes('STOP'),false);assert.equal(f.calls.includes('OFF'),false);f.host.stop();
});

test('adjacent windows and split midnight form one interval without an OFF/ON gap',async()=>{
 const w=(day,startMinute,endMinute)=>({day,startMinute,endMinute,pcRank:1,mobileRank:1,maxBid:5000});
 for(const [windows,before,boundary,end] of [[[w(4,1080,1140),w(4,1140,1380)],'04T18:59:00','04T19:00:00','04T23:00:00'],[[w(4,1380,1440),w(5,0,60)],'04T23:59:00','05T00:00:00','05T01:00:00']]){const f=fixture({windows});f.clock(at(before));f.host.start();assert.equal((await f.arm()).ok,true);f.clock(at(boundary));await f.host.runNow();assert.equal(f.calls.includes('STOP'),false);assert.equal(f.calls.includes('OFF'),false);f.clock(at(end));await f.host.runNow();assert.equal(f.enabled(),false);assert.equal(f.calls.filter(x=>x==='STOP').length,1);f.host.stop();}
});

test('dated last day ends OFF and never automatically starts on an expired day',async()=>{
 const f=fixture({schedule:{mode:'dated',startDate:'2026-12-04',endDate:'2026-12-04',endAction:'stop_ad'}});f.host.start();await f.arm();f.clock(at('04T23:00:00'));await f.host.runNow();f.clock(at('05T18:00:00'));await f.host.runNow();assert.equal(f.calls.includes('ON'),false);assert.equal(f.running(),false);f.host.stop();
});

test('the next timer lands on an exact closer boundary and outside-hours explicit arm turns OFF',async()=>{
 const f=fixture();f.clock(at('04T22:59:59')+900);f.host.start();await f.arm();await f.host.runNow();assert.equal([...f.timers.values()][0].delay,100);f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal(f.enabled(),false);f.host.stop();
 const g=fixture();g.clock(at('05T00:00:00'));g.host.start();await g.arm();await g.host.runNow();assert.equal(g.running(),false);assert.equal(g.enabled(),false);g.host.stop();
});

test('record validation rejects secrets, extra scope, malformed windows and a forged sending operation',async()=>{
 const f=fixture();await f.arm();const r=[...f.saved.values()][0];for(const patch of [{token:'PRIVATE'},{scope:{...r.scope,customerId:'PRIVATE'}},{windows:[{day:9,startMinute:0,endMinute:1440}]},{phase:'on_sending',pendingOperationId:null},{sessionId:'PRIVATE'},{profileFingerprint:'PRIVATE'}])assert.equal(validAdvertisingScheduleRecord({...r,...patch}),false);
});

test('identical verified arm replay is idempotent and cannot supersede itself',async()=>{
 const f=fixture(),operationId=randomUUID(),payload={session:f.session(),input:{...scope,profileId,expectedProfileRevision:2,operationId},response:f.ready(),profile:f.profile()};assert.equal((await f.host.armAfterVerifiedUserStart(payload)).ok,true);assert.equal((await f.host.armAfterVerifiedUserStart(payload)).ok,true);assert.equal(f.saved.size,1);assert.deepEqual(f.calls,['save:initializing']);
});

test('profile, session and schedule are rechecked after durable ON intent before any provider write',async()=>{
 for(const change of ['profile','session','boundary']){let armed=false,f;f=fixture({journal:{load:async()=>[],save:async r=>{f.saved.set(r.armId,structuredClone(r));if(r.phase==='on_sending'&&armed){if(change==='profile')f.changeProfile();else if(change==='session')f.newSession();else f.clock(at('05T23:00:00'));}return {ok:true};}}});f.host.start();await f.arm();f.clock(at('04T23:00:00'));await f.host.runNow();armed=true;f.calls.length=0;f.clock(at('05T18:00:00'));await f.host.runNow();assert.equal(f.calls.includes('ON'),false,change);assert.equal(f.calls.includes('RESUME'),false);assert.equal([...f.saved.values()][0].phase,'hold');f.host.stop();}
});

test('a stop or resume unknown result does not issue another mutation on later cycles',async()=>{
 for(const target of ['stopBid','resumeProfile']){let attempts=0;const f=fixture({[target]:async()=>{attempts++;throw Error('PRIVATE failure');}});f.host.start();await f.arm();f.clock(at('04T23:00:00'));await f.host.runNow();if(target==='resumeProfile'){f.clock(at('05T18:00:00'));await f.host.runNow();}await f.host.runNow();assert.equal(attempts,1);const row=[...f.saved.values()][0];assert.equal(row.phase,'hold');assert.equal(row.reason,'write_result_unknown');assert.doesNotMatch(JSON.stringify(row),/PRIVATE/);f.host.stop();}
});

test('end boundary CAS-stops once while a bid is in flight, then reads until drained before exactly one OFF',async()=>{
 const f=fixture();f.host.start();await f.arm();f.setInFlight(true);f.clock(at('04T23:00:00'));await f.host.runNow();let row=[...f.saved.values()][0];assert.equal(f.running(),false);assert.equal(row.phase,'stopped');assert.equal(row.controlVersion,4);assert.equal(f.calls.filter(x=>x==='STOP').length,1);assert.equal(f.calls.includes('OFF'),false);
 f.clock(at('04T23:00:30'));await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'stopped');assert.equal(f.calls.filter(x=>x==='STOP').length,1);assert.equal(f.calls.includes('OFF'),false);
 f.setInFlight(false);f.clock(at('04T23:00:45'));await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'off_confirmed');assert.equal(f.calls.filter(x=>x==='OFF').length,1);assert.equal(f.enabled(),false);await f.host.runNow();assert.equal(f.calls.filter(x=>x==='OFF').length,1);assert.equal(f.calls.filter(x=>x==='STOP').length,1);f.host.stop();
});

test('a bid that never drains holds at sixty seconds; manual control changes during drain still disarm without any extra STOP or PUT',async()=>{
 for(const mode of ['timeout','manual']){const f=fixture();f.host.start();await f.arm();f.setInFlight(true);f.clock(at('04T23:00:00'));await f.host.runNow();if(mode==='manual')f.manualStop();f.clock(at('04T23:00:59')+999);await f.host.runNow();assert.equal([...f.saved.values()][0].phase,mode==='manual'?'disarmed':'stopped');f.clock(at('04T23:01:00'));await f.host.runNow();const r=[...f.saved.values()][0];assert.equal(r.phase,mode==='manual'?'disarmed':'hold');assert.equal(r.reason,mode==='manual'?'control_changed':'in_flight_timeout');f.setInFlight(false);await f.host.runNow();assert.equal(f.calls.filter(x=>x==='STOP').length,1);assert.equal(f.calls.some(x=>['OFF','ON','RESUME'].includes(x)),false);f.host.stop();}
});

test('same-session renewal during a read defers after confirmed STOP, then completes OFF without repeating STOP',async()=>{
 let f,renewed=false;f=fixture({readProfile:async()=>{if(!renewed&&[...f.saved.values()][0]?.phase==='stopped'){renewed=true;f.renew();}return {status:'ready',actorId,sessionId,...scope,item:f.profile()};}});
 f.host.start();await f.arm();f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'stopped');assert.equal(f.host.status().state,'waiting_auth');assert.equal(f.running(),false);assert.equal(f.enabled(),true);await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'off_confirmed');assert.deepEqual(f.calls.filter(x=>['STOP','OFF'].includes(x)),['STOP','OFF']);f.host.stop();
});

test('real lifecycle refresh_started pauses with no credentials, then verified same-session success recovers read-only work',async()=>{
 const {createSessionLifecycle}=require('../session-lifecycle.cjs');let lifecycle,f,refreshTask,release,trigger=false;
 const gate=new Promise(resolve=>release=resolve);f=fixture({getSession:()=>lifecycle.getSession(),subscribeSession:fn=>lifecycle.subscribe(fn),readProfile:async()=>{if(trigger){trigger=false;refreshTask=lifecycle.refresh();return {status:'unavailable'};}return {status:'ready',actorId,sessionId,...scope,item:f.profile()};}});
 lifecycle=createSessionLifecycle({enabled:true,now:f.now,provider:{signIn:async()=>f.session(),renew:async old=>{await gate;return {...old,token:'SYNTHETIC_NEW',expiresAtMs:at('08T00:00:00')};},revoke:async()=>true}});
 await lifecycle.login();f.host.start();await f.arm();trigger=true;f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal(lifecycle.status().status,'refreshing');assert.equal([...f.saved.values()][0].phase,'stopped');assert.equal(f.calls.filter(x=>x==='STOP').length,1);await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'stopped');release();await refreshTask;await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'off_confirmed');assert.equal(f.calls.filter(x=>x==='STOP').length,1);assert.equal(f.calls.filter(x=>x==='OFF').length,1);f.host.stop();await lifecycle.shutdown();
});

test('same-session renewal after a prepared intent can roll back only an unsent local intent',async()=>{
 for(const sending of ['stop_sending','on_sending','resume_sending']){let f,notify,pendingRefresh=false,completedRefresh=false,trigger=false,renewed=false;f=fixture({getSession:async()=>pendingRefresh?null:{...f.session(),...(completedRefresh?{token:'SYNTHETIC_RENEWED'}:{})},subscribeSession:fn=>(notify=fn,()=>{}),journal:{load:async()=>[],save:async r=>{f.saved.set(r.armId,structuredClone(r));if(trigger&&!renewed&&r.phase===sending){renewed=true;pendingRefresh=true;notify({kind:'refresh_started',actorId,sessionId});}return {ok:true};}}});f.host.start();await f.arm();if(sending==='stop_sending')trigger=true;f.clock(at('04T23:00:00'));await f.host.runNow();if(sending!=='stop_sending'){trigger=true;f.clock(at('05T18:00:00'));await f.host.runNow();}
  const expected={stop_sending:'initializing',on_sending:'off_confirmed',resume_sending:'on_confirmed'}[sending];assert.equal([...f.saved.values()][0].phase,expected,sending);assert.equal([...f.saved.values()][0].pendingOperationId,null);pendingRefresh=false;completedRefresh=true;notify({kind:'refresh_succeeded',actorId,sessionId});await f.host.runNow();assert.equal([...f.saved.values()][0].phase,sending==='stop_sending'?'off_confirmed':'running');assert.equal(f.calls.filter(x=>x==='STOP').length,1);assert.equal(f.calls.filter(x=>x==='OFF').length,1);if(sending!=='stop_sending'){assert.equal(f.calls.filter(x=>x==='ON').length,1);assert.equal(f.calls.filter(x=>x==='RESUME').length,1);}f.host.stop();
 }
});

test('credential changes during an issued mutation never cause automatic resend',async()=>{
 for(const method of ['stopBid','updateGroup','resumeProfile']){let attempts=0,f;f=fixture({[method]:async()=>{attempts++;f.renew();throw Error('SYNTHETIC_UNCERTAIN');}});f.host.start();await f.arm();f.clock(at('04T23:00:00'));await f.host.runNow();if(method==='resumeProfile'){f.clock(at('05T18:00:00'));await f.host.runNow();}assert.equal([...f.saved.values()][0].phase,'hold');assert.equal([...f.saved.values()][0].reason,'write_result_unknown');await f.host.runNow();assert.equal(attempts,1,method);f.host.stop();}
});

test('true session replacement and logout during a read still hold without sending a mutation',async()=>{
 for(const mode of ['replacement','logout']){let f,notify,loggedOut=false;const extra={};if(mode==='logout'){extra.getSession=async()=>loggedOut?null:f.session();extra.subscribeSession=fn=>(notify=fn,()=>{});}extra.readControl=async()=>{const value=f.state();if(mode==='logout'){loggedOut=true;notify();}else f.newSession();return value;};f=fixture(extra);f.host.start();await f.arm();f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'hold');assert.equal([...f.saved.values()][0].reason,'session_changed');assert.equal(f.calls.some(x=>['STOP','OFF','ON','RESUME'].includes(x)),false);f.host.stop();}
});

test('exact-target freshness hook refreshes expired evidence at end, future start and after drain',async()=>{
 for(const scenario of ['end','future','drain']){let f,freshUntil=at('04T18:05:00'),refreshes=0;f=fixture({ensureTargetFresh:async q=>{assert.deepEqual(q.scope,scope);assert.deepEqual(q.session,{actorId,sessionId});assert.equal(q.profileId,profileId);assert.equal(q.profileRevision,2);freshUntil=f.now()+300000;refreshes++;return {ok:true};},readProfile:async()=>f.now()>=freshUntil?{status:'unavailable'}:{status:'ready',actorId,sessionId,...scope,item:f.profile()}});
  if(scenario==='future')f.clock(at('04T17:50:00'));f.host.start();await f.arm();if(scenario==='future'){await f.host.runNow();assert.equal(f.enabled(),false);f.clock(at('04T18:00:00'));await f.host.runNow();assert.equal(f.running(),true);assert.equal(f.enabled(),true);assert.equal([...f.saved.values()][0].phase,'running');}else{if(scenario==='drain')f.setInFlight(true);f.clock(at('04T23:00:00'));await f.host.runNow();if(scenario==='drain'){assert.equal([...f.saved.values()][0].phase,'stopped');f.setInFlight(false);f.clock(at('04T23:06:00'));await f.host.runNow();}assert.equal(f.running(),false);assert.equal(f.enabled(),false);assert.equal([...f.saved.values()][0].phase,'off_confirmed');}assert.ok(refreshes>0);assert.equal(f.calls.filter(x=>x==='STOP').length,1);assert.equal(f.calls.filter(x=>x==='OFF').length,1);f.host.stop();
 }
});

test('proof expiry after confirmed ON is freshly verified before exactly one RESUME',async()=>{
 let f,providerEnabled=true,freshUntil=at('04T18:05:00'),advance=false;f=fixture({ensureTargetFresh:async()=>{freshUntil=f.now()+300000;return {ok:true};},readProfile:async()=>f.now()>=freshUntil?{status:'unavailable'}:{status:'ready',actorId,sessionId,...scope,item:f.profile()},readGroup:async()=>({...f.group(),groupEnabled:providerEnabled}),updateGroup:async input=>{f.calls.push(input.enabled?'ON':'OFF');providerEnabled=input.enabled;if(input.enabled&&advance)f.clock(f.now()+300001);return {...f.group(),groupEnabled:providerEnabled,applied:true};}});f.host.start();await f.arm();f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal(providerEnabled,false);advance=true;f.clock(at('05T18:00:00'));await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'running');assert.equal(providerEnabled,true);assert.equal(f.running(),true);assert.equal(f.calls.filter(x=>x==='ON').length,1);assert.equal(f.calls.filter(x=>x==='RESUME').length,1);f.host.stop();
});

test('failed freshness or identity change during refresh remains fail closed, without exposing helper errors',async()=>{
 for(const result of ['deny','throw','session']){let f;f=fixture({ensureTargetFresh:async()=>{if(result==='session'){f.newSession();return {ok:true};}if(result==='throw')throw Error('PRIVATE_PROVIDER_BODY');return {ok:false};}});f.host.start();await f.arm();f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'hold');assert.equal(f.calls.filter(x=>x==='STOP').length,1);assert.equal(f.running(),false);assert.equal(f.enabled(),true);assert.equal(f.calls.some(x=>['OFF','ON','RESUME'].includes(x)),false);assert.doesNotMatch(JSON.stringify([...f.saved.values()]),/PRIVATE/);f.host.stop();}
});

test('a confirmed ON deferred before RESUME rechecks the actual group and current schedule before continuing',async()=>{
 for(const scenario of ['group_changed','window_ended']){let f,notify,pending=false,trigger=false,blocked=false;f=fixture({getSession:async()=>pending?null:f.session(),subscribeSession:fn=>(notify=fn,()=>{}),readGroup:async()=>({...f.group(),...(blocked?{groupEnabled:false}:{})}),journal:{load:async()=>[],save:async r=>{f.saved.set(r.armId,structuredClone(r));if(trigger&&r.phase==='resume_sending'){trigger=false;pending=true;notify({kind:'refresh_started',actorId,sessionId});}return {ok:true};}}});f.host.start();await f.arm();f.clock(at('04T23:00:00'));await f.host.runNow();trigger=true;f.clock(at('05T18:00:00'));await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'on_confirmed');pending=false;notify({kind:'refresh_succeeded',actorId,sessionId});if(scenario==='group_changed')blocked=true;else f.clock(at('05T23:00:00'));await f.host.runNow();assert.equal(f.calls.filter(x=>x==='ON').length,1);assert.equal(f.calls.includes('RESUME'),false);if(scenario==='group_changed'){assert.equal([...f.saved.values()][0].phase,'disarmed');assert.equal([...f.saved.values()][0].reason,'group_changed');}else{assert.equal([...f.saved.values()][0].phase,'off_confirmed');assert.equal(f.enabled(),false);assert.equal(f.calls.filter(x=>x==='OFF').length,2);}f.host.stop();}
});

test('expired or changed profile at an end boundary cannot block the already-owned CAS STOP and cannot authorize provider OFF',async()=>{
 for(const mode of ['expired','changed']){let f;f=fixture({readProfile:async()=>mode==='expired'?{status:'unavailable'}:{status:'ready',actorId,sessionId,...scope,item:{...f.profile(),revision:3}}});f.host.start();await f.arm();f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal(f.calls.filter(x=>x==='STOP').length,1);assert.equal(f.running(),false);assert.equal(f.enabled(),true);assert.equal(f.calls.some(x=>['OFF','ON','RESUME'].includes(x)),false);const row=[...f.saved.values()][0];assert.equal(row.phase,mode==='expired'?'hold':'disarmed');assert.equal(row.reason,mode==='expired'?'profile_unavailable':'profile_changed');f.host.stop();}
});

test('new managed ON inside a window with group OFF durably stops, turns ON and resumes exactly once, then ends OFF',async()=>{
 const f=fixture({initialGroupEnabled:false});f.host.start();assert.equal((await f.arm()).ok,true);assert.equal([...f.saved.values()][0].phase,'initializing');assert.equal(f.enabled(),false);await f.host.runNow();assert.equal(f.enabled(),true);assert.equal(f.running(),true);assert.equal([...f.saved.values()][0].phase,'running');assert.deepEqual(f.calls.filter(x=>['STOP','OFF','ON','RESUME'].includes(x)),['STOP','ON','RESUME']);assert.ok(f.calls.indexOf('save:bootstrap_stopped')>f.calls.indexOf('STOP'));assert.ok(f.calls.indexOf('save:on_sending')<f.calls.indexOf('ON'));assert.ok(f.calls.indexOf('save:resume_sending')<f.calls.indexOf('RESUME'));await f.host.runNow();assert.deepEqual(f.calls.filter(x=>['STOP','OFF','ON','RESUME'].includes(x)),['STOP','ON','RESUME']);f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal(f.enabled(),false);assert.equal(f.running(),false);assert.deepEqual(f.calls.filter(x=>['STOP','OFF','ON','RESUME'].includes(x)),['STOP','ON','RESUME','STOP','OFF']);f.host.stop();
});

test('new managed ON already ON inside does not cycle ads, while initially OFF outside waits for its start',async()=>{
 const f=fixture();f.host.start();await f.arm();await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'running');assert.deepEqual(f.calls.filter(x=>['STOP','OFF','ON','RESUME'].includes(x)),[]);f.host.stop();
 const g=fixture({initialGroupEnabled:false});g.clock(at('04T17:50:00'));g.host.start();await g.arm();await g.host.runNow();assert.equal([...g.saved.values()][0].phase,'off_confirmed');assert.deepEqual(g.calls.filter(x=>['STOP','OFF','ON','RESUME'].includes(x)),['STOP']);g.clock(at('04T18:00:00'));await g.host.runNow();assert.equal(g.enabled(),true);assert.equal(g.running(),true);assert.deepEqual(g.calls.filter(x=>['STOP','OFF','ON','RESUME'].includes(x)),['STOP','ON','RESUME']);g.host.stop();
});

test('initial OFF bootstrap drains after one STOP and never turns ON while a prior bid remains unresolved',async()=>{
 for(const mode of ['drained','timeout']){const f=fixture({initialGroupEnabled:false});f.host.start();await f.arm();f.setInFlight(true);await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'bootstrap_stopped');assert.deepEqual(f.calls.filter(x=>['STOP','OFF','ON','RESUME'].includes(x)),['STOP']);if(mode==='drained'){f.setInFlight(false);f.clock(at('04T18:00:30'));await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'running');assert.equal(f.enabled(),true);assert.deepEqual(f.calls.filter(x=>['STOP','OFF','ON','RESUME'].includes(x)),['STOP','ON','RESUME']);}else{f.clock(at('04T18:01:00'));await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'hold');assert.equal([...f.saved.values()][0].reason,'in_flight_timeout');f.setInFlight(false);await f.host.runNow();assert.equal(f.enabled(),false);assert.deepEqual(f.calls.filter(x=>['STOP','OFF','ON','RESUME'].includes(x)),['STOP']);}f.host.stop();}
});

test('bootstrap STOP, ON or RESUME unknown results are held without mutation retries',async()=>{
 for(const method of ['stopBid','updateGroup','resumeProfile']){let attempts=0;const f=fixture({initialGroupEnabled:false,[method]:async()=>{attempts++;throw Error('SYNTHETIC_UNKNOWN');}});f.host.start();await f.arm();await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'hold');assert.equal([...f.saved.values()][0].reason,'write_result_unknown');await f.host.runNow();assert.equal(attempts,1,method);f.host.stop();}
});

test('bootstrap initialization rejects foreign group scope, profile revision and control generation before any ON',async()=>{
 for(const mode of ['scope','profile','control']){let f;const extra={initialGroupEnabled:false};if(mode==='scope')extra.readGroup=async()=>({...f.group(),groupId:'grp-foreign'});if(mode==='profile')extra.readProfile=async()=>({status:'ready',actorId,sessionId,...scope,item:{...f.profile(),revision:3}});if(mode==='control')extra.readControl=async()=>({...f.state(),controlVersion:999});f=fixture(extra);f.host.start();await f.arm();await f.host.runNow();assert.equal(f.enabled(),false);assert.equal(f.calls.some(x=>['ON','RESUME'].includes(x)),false);assert.ok(['hold','disarmed'].includes([...f.saved.values()][0].phase));f.host.stop();}
});

test('same-session read defer preserves bootstrap stopped state and resumes without a second STOP',async()=>{
 let f,renewed=false;f=fixture({initialGroupEnabled:false,readProfile:async()=>{if(!renewed&&[...f.saved.values()][0]?.phase==='bootstrap_stopped'){renewed=true;f.renew();}return {status:'ready',actorId,sessionId,...scope,item:f.profile()};}});f.host.start();await f.arm();await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'bootstrap_stopped');assert.equal(f.running(),false);assert.equal(f.enabled(),false);await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'running');assert.deepEqual(f.calls.filter(x=>['STOP','OFF','ON','RESUME'].includes(x)),['STOP','ON','RESUME']);f.host.stop();
});

test('identical original arm replay while bootstrap is stopped does not reset or repeat any initialization step',async()=>{
 const f=fixture({initialGroupEnabled:false}),operationId=randomUUID(),payload={session:f.session(),input:{...scope,profileId,expectedProfileRevision:2,operationId},response:f.ready(),profile:f.profile()};f.host.start();assert.equal((await f.host.armAfterVerifiedUserStart(payload)).ok,true);f.setInFlight(true);await f.host.runNow();assert.equal([...f.saved.values()][0].phase,'bootstrap_stopped');const before=f.calls.length;assert.equal((await f.host.armAfterVerifiedUserStart(payload)).ok,true);assert.equal(f.calls.length,before);assert.equal([...f.saved.values()][0].phase,'bootstrap_stopped');f.setInFlight(false);await f.host.runNow();assert.deepEqual(f.calls.filter(x=>['STOP','ON','RESUME'].includes(x)),['STOP','ON','RESUME']);f.host.stop();
});


test('campaign OFF starts campaign before group and bid resume, including a group that was already ON',async()=>{
 for(const groupOn of [false,true]){let campaignEnabled=false,f;f=fixture({initialGroupEnabled:groupOn,readCampaign:async()=>({status:'ready',actorId,sessionId,connectionId,campaignId:scope.campaignId,campaignEnabled,writeEnabled:true,automationRunning:f.running(),inFlight:false}),updateCampaign:async input=>{f.calls.push('CAMPAIGN_ON');assert.equal(f.saved.values().next().value.phase,'campaign_on_sending');assert.equal(f.running(),false);assert.equal(input.enabled,true);campaignEnabled=true;return {status:'ready',actorId,sessionId,connectionId,campaignId:scope.campaignId,campaignEnabled:true,automationRunning:false,inFlight:false,applied:true};}});f.host.start();await f.arm();await f.host.runNow();assert.equal(f.host.status().records[0].phase,'running');assert.deepEqual(f.calls.filter(x=>['STOP','CAMPAIGN_ON','ON','RESUME'].includes(x)),groupOn?['STOP','CAMPAIGN_ON','RESUME']:['STOP','CAMPAIGN_ON','ON','RESUME']);f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal(f.enabled(),false);assert.equal(campaignEnabled,true,'ending a group never turns the shared campaign OFF');f.host.stop();}
});
test('future registration leaves campaign unchanged; actual boundary enables it once and subsequent days retain it',async()=>{
 let campaignEnabled=false,puts=0,f;f=fixture({readCampaign:async()=>({status:'ready',actorId,sessionId,connectionId,campaignId:scope.campaignId,campaignEnabled,writeEnabled:true,automationRunning:f.running(),inFlight:false}),updateCampaign:async()=>{puts++;campaignEnabled=true;return {status:'ready',actorId,sessionId,connectionId,campaignId:scope.campaignId,campaignEnabled:true,automationRunning:false,inFlight:false,applied:true};}});f.clock(at('04T17:00:00'));f.host.start();await f.arm();await f.host.runNow();assert.equal(puts,0);f.clock(at('04T18:00:00'));await f.host.runNow();assert.equal(puts,1);assert.equal(f.running(),true);f.clock(at('04T23:00:00'));await f.host.runNow();f.clock(at('05T18:00:00'));await f.host.runNow();assert.equal(puts,1);assert.equal(f.running(),true);f.host.stop();
});
test('unknown campaign ON, a foreign response and parent lookup failure never start group/bids or retry PUT',async()=>{
 for(const failure of ['unknown','foreign','read']){let writes=0,f;f=fixture({initialGroupEnabled:false,readCampaign:async()=>failure==='read'?{status:'unavailable'}:{status:'ready',actorId,sessionId,connectionId,campaignId:scope.campaignId,campaignEnabled:false,writeEnabled:true,automationRunning:f.running(),inFlight:false},updateCampaign:async()=>{writes++;return failure==='unknown'?{status:'unavailable'}:{status:'ready',actorId:randomUUID(),sessionId,connectionId,campaignId:scope.campaignId,campaignEnabled:true,automationRunning:false,inFlight:false,applied:true};}});f.host.start();await f.arm();await f.host.runNow();assert.equal(f.host.status().records[0].phase,'hold');assert.equal(f.calls.includes('ON'),false);assert.equal(f.calls.includes('RESUME'),false);await f.host.runNow();assert.equal(writes,failure==='read'?0:1);f.host.stop();}
});
test('recovered campaign ON sending is held without replay',async()=>{
 const f=fixture();await f.arm();const base=[...f.saved.values()][0];const g=fixture({journal:{load:async()=>[{...base,phase:'campaign_on_sending',pendingOperationId:randomUUID()}],save:async r=>({ok:true})}});g.host.start();await g.host.runNow();assert.equal(g.host.status().records[0].reason,'write_result_unknown');assert.equal(g.calls.length,0);g.host.stop();
});

test('opt-in recovery rebinds the same saved operation after login and still executes its original end',async()=>{
 const events=[],f=fixture({autoRecover:true});f.options.journal.recovery=async(_r,step)=>events.push(step);
 f.host.start();await f.arm();await f.host.runNow();const id=f.host.status().records[0].armId;f.newSession();await f.host.runNow();
 assert.equal(f.host.status().records[0].phase,'running');assert.equal(f.host.status().records[0].armId,id);assert.equal(f.host.status().records[0].sessionId,f.session().sessionId);assert.deepEqual(events,['progress','resolved']);assert.equal(f.calls.includes('RESUME'),false);
 f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal(f.host.status().records[0].phase,'off_confirmed');assert.equal(f.enabled(),false);assert.equal(f.running(),false);f.host.stop();
});

test('recovery rejects manual control changes, edited profiles and unresolved provider writes',async()=>{
 for(const mode of ['control','profile','unknown']){
  const f=fixture({autoRecover:true});f.host.start();await f.arm();await f.host.runNow();
  if(mode==='control')f.manualStop();else if(mode==='profile')f.changeProfile();else {const row=f.host.status().records[0];await f.options.journal.save({...row,phase:'hold',reason:'write_result_unknown'});f.host.stop();}
  if(mode==='unknown'){const base=[...f.saved.values()][0],g=fixture({autoRecover:true,journal:{load:async()=>[base],save:async()=>({ok:true})}});g.host.start();await g.host.runNow();assert.equal(g.host.status().records[0].reason,'write_result_unknown');assert.equal(g.calls.length,0);g.host.stop();continue;}
  f.newSession();await f.host.runNow();assert.equal(f.host.status().records[0].phase,'disarmed');assert.equal(f.calls.includes('ON'),false);assert.equal(f.calls.includes('RESUME'),false);f.host.stop();
 }
});

test('transient read failure recovers at the next bounded check without creating a new reservation',async()=>{
 let unavailable=true;const f=fixture({autoRecover:true});const read=f.options.readProfile;f.options.readProfile=async input=>unavailable?{status:'unavailable'}:read(input);
 // Dependencies are captured at construction; a mutable synthetic provider below supplies the outage.
 const g=fixture({autoRecover:true,readProfile:async input=>unavailable?{status:'unavailable'}:{status:'ready',actorId,sessionId:g.session().sessionId,...scope,item:g.profile()}});
 g.host.start();await g.arm();await g.host.runNow();assert.equal(g.host.status().records[0].phase,'hold');unavailable=false;await g.host.runNow();assert.equal(g.host.status().records[0].phase,'running');assert.equal(g.saved.size,1);g.host.stop();
});

test('a fresh process restores the original confirmed registration after a new authenticated session',async()=>{
 const f=fixture();f.host.start();await f.arm();await f.host.runNow();const record=structuredClone(f.host.status().records[0]);f.host.stop();
 const g=fixture({autoRecover:true,journal:{load:async()=>[{...record,phase:'hold',reason:'session_changed'}],save:async r=>{g.saved.set(r.armId,structuredClone(r));return {ok:true};}}});
 g.newSession();g.host.start();await g.host.runNow();const restored=g.host.status().records[0];assert.equal(restored.phase,'running');assert.equal(restored.armId,record.armId);assert.equal(restored.profileRevision,record.profileRevision);assert.equal(restored.sessionId,g.session().sessionId);assert.equal(g.calls.includes('ON'),false);assert.equal(g.calls.includes('RESUME'),false);g.host.stop();
});

test('running provider refresh deferral preserves the reservation and emits no false unknown observation, then retries after refresh',async()=>{
 let deferRead=false;const observations=[];
 const f=fixture({readGroup:async()=>{if(deferRead){const error=Error('refresh_pending');error.readOnlyDefer=true;throw error;}return f.group();}});
 const host=createAdvertisingScheduleHost({...f.options,journal:{...f.options.journal,provider:async(r,g)=>observations.push(g)}});
 host.start();await host.armAfterVerifiedUserStart({session:f.session(),input:{...scope,profileId,expectedProfileRevision:2,operationId:randomUUID()},response:f.ready(),profile:f.profile()});
 await host.runNow();const initial=structuredClone(host.status().records[0]),before=observations.length;
 f.clock(f.now()+61000);deferRead=true;await host.runNow();
 assert.equal(host.status().state,'waiting_auth');assert.deepEqual(host.status().records[0],initial);assert.equal(observations.length,before);
 assert.deepEqual(f.calls.filter(x=>['STOP','OFF','ON','RESUME'].includes(x)),[]);
 deferRead=false;f.clock(f.now()+5000);await host.runNow();assert.equal(host.status().records[0].phase,'running');assert.equal(observations.length,before+1);assert.notEqual(observations.at(-1),null);host.stop();
});

test('a real running provider read failure still records an unknown observation once per interval',async()=>{
 let unavailable=false;const observations=[];
 const f=fixture({readGroup:async()=>{if(unavailable)throw Error('network_unavailable');return f.group();}});
 const host=createAdvertisingScheduleHost({...f.options,journal:{...f.options.journal,provider:async(r,g)=>observations.push(g)}});
 host.start();await host.armAfterVerifiedUserStart({session:f.session(),input:{...scope,profileId,expectedProfileRevision:2,operationId:randomUUID()},response:f.ready(),profile:f.profile()});
 await host.runNow();const before=observations.length;f.clock(f.now()+61000);unavailable=true;await host.runNow();assert.equal(observations.length,before+1);assert.equal(observations.at(-1),null);await host.runNow();assert.equal(observations.length,before+1);assert.equal(host.status().records[0].phase,'running');host.stop();
});

test('quarantined bid auto-stop retains the approved end obligation across relogin without replaying any write',async()=>{
 let blocked=false;const f=fixture({autoRecover:true,readControl:async()=>{const s=f.state();return blocked?{...s,controlVersion:s.controlVersion+1,running:false,inFlight:true,blockReason:'unresolved_attempt',stopReason:'other'}:s;}});
 f.host.start();await f.arm();await f.host.runNow();const original=structuredClone(f.host.status().records[0]);blocked=true;f.calls.length=0;f.newSession();await f.host.runNow();
 const held=f.host.status().records[0];assert.equal(held.phase,'hold');assert.equal(held.reason,'control_unavailable');assert.equal(held.armId,original.armId);assert.equal(held.controlVersion,original.controlVersion);assert.deepEqual(held.windows,original.windows);assert.deepEqual(held.schedule,original.schedule);assert.equal(f.calls.some(x=>['ON','OFF','STOP','RESUME'].includes(x)),false);
 f.clock(at('04T23:00:00'));await f.host.runNow();assert.equal(f.host.status().records[0].phase,'hold');assert.equal(f.calls.some(x=>['ON','OFF','STOP','RESUME'].includes(x)),false);f.host.stop();
});

test('quarantined bid auto-stop at the end boundary is held, while manual or unrelated version drift still cancels',async()=>{
 for(const mode of ['quarantine','manual','extra_version','different_settings']){
  let changed=false;const f=fixture({readControl:async()=>{const s=f.state();if(!changed)return s;return {...s,controlVersion:s.controlVersion+(mode==='extra_version'?2:1),settingsFingerprint:mode==='different_settings'?'b'.repeat(64):s.settingsFingerprint,running:false,inFlight:true,blockReason:'unresolved_attempt',stopReason:mode==='manual'?'admin_stopped':'other'};}});
  f.host.start();await f.arm();await f.host.runNow();changed=true;f.calls.length=0;f.clock(at('04T23:00:00'));await f.host.runNow();
  const r=f.host.status().records[0];assert.equal(r.phase,mode==='quarantine'?'hold':'disarmed');assert.equal(r.reason,mode==='quarantine'?'control_unavailable':'control_changed');assert.equal(f.calls.some(x=>['ON','OFF','STOP','RESUME'].includes(x)),false);f.host.stop();
 }
});

test('host-only end confirmation records exact original OFF after independent recovery while bid remains quarantined',async()=>{
 let changed=false,off=false;const observed=[];
 const f=fixture({autoRecover:true,windows:[{day:4,startMinute:1080,endMinute:1380,pcRank:1,mobileRank:1,maxBid:5000}],schedule:{mode:'dated',startDate:'2026-12-04',endDate:'2026-12-04',endAction:'stop_ad'},readControl:async()=>{const s=f.state();return changed?{...s,running:false,inFlight:true,blockReason:'unresolved_attempt',stopReason:'other',controlVersion:s.controlVersion+1}:s;},readCampaign:async()=>({status:'ready',actorId,sessionId:f.session().sessionId,connectionId,campaignId:scope.campaignId,campaignEnabled:!off,automationRunning:!changed,inFlight:changed}),readGroup:async()=>({...f.group(),automationRunning:!changed,inFlight:changed,campaignEnabled:!off,groupEnabled:!off,adEnabled:!off})});
 f.options.journal.observe=async rows=>observed.push(structuredClone(rows));f.host.start();await f.arm();await f.host.runNow();const before=structuredClone(f.host.status().records[0]);changed=true;f.newSession();await f.host.runNow();f.calls.length=0;
 assert.equal((await f.host.confirmRecoveredEnd({armId:before.armId})).ok,false,'before boundary cannot confirm');f.clock(at('04T23:00:01'));
 assert.equal((await f.host.confirmRecoveredEnd({armId:before.armId})).ok,false,'provider still ON cannot confirm');off=true;
 const value=await f.host.confirmRecoveredEnd({armId:before.armId});assert.equal(value.ok,true,JSON.stringify(value));assert.equal(value.bidReconciled,false);const after=f.host.status().records[0];assert.equal(after.phase,'off_confirmed');assert.equal(after.armId,before.armId);assert.equal(after.controlVersion,before.controlVersion);assert.equal(after.sessionId,f.session().sessionId);assert.equal(observed.at(-1)[0].phase,'off_confirmed');assert.equal(f.calls.some(x=>['ON','OFF','STOP','RESUME'].includes(x)),false);f.host.stop();
});

test('external OFF confirmation rejects manual cancellation, partial OFF, foreign identity and profile drift',async()=>{
 for(const mode of ['manual','partial','foreign','profile']){
  let changed=false;const f=fixture({autoRecover:true,windows:[{day:4,startMinute:1080,endMinute:1380,pcRank:1,mobileRank:1,maxBid:5000}],schedule:{mode:'dated',startDate:'2026-12-04',endDate:'2026-12-04',endAction:'stop_ad'},readControl:async()=>{const s=f.state();return changed?{...s,running:false,inFlight:true,blockReason:'unresolved_attempt',stopReason:'other',controlVersion:s.controlVersion+1}:s;},readCampaign:async()=>({status:'ready',actorId:mode==='foreign'?randomUUID():actorId,sessionId:f.session().sessionId,connectionId,campaignId:scope.campaignId,campaignEnabled:false,automationRunning:false,inFlight:true}),readGroup:async()=>({...f.group(),automationRunning:false,inFlight:true,campaignEnabled:false,groupEnabled:false,adEnabled:mode==='partial'})});
  f.host.start();await f.arm();await f.host.runNow();const id=f.host.status().records[0].armId;changed=true;f.newSession();await f.host.runNow();if(mode==='manual')await f.host.disarmCampaign({actorId,connectionId,campaignId:scope.campaignId});if(mode==='profile')f.changeProfile();f.clock(at('04T23:00:01'));assert.equal((await f.host.confirmRecoveredEnd({armId:id})).ok,false);assert.notEqual(f.host.status().records[0].phase,'off_confirmed');f.host.stop();
 }
});
