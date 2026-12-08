'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{randomUUID}=require('node:crypto');
const {createAdvertisingScheduleRuntime}=require('../advertising-schedule-runtime.cjs');
const at=s=>Date.parse('2026-12-08T'+s+'+09:00');
async function fixture(t,{campaignOn=false,groupOn=false,future=false,unknown=false,foreign=false}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'kits-campaign-first-')),actorId=randomUUID(),sessionId=randomUUID(),connectionId=randomUUID(),profileId=randomUUID(),generation=randomUUID();
 const scope={connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'},calls=[],now=at(future?'15:50:00':'16:10:00');
 let campaignEnabled=campaignOn,groupEnabled=groupOn;
 const session={actorId,sessionId,token:'SYNTHETIC_ONLY',expiresAtMs:at('23:00:00')},frame={url:'kitsadmin://ui/index.html'},webContents={mainFrame:frame,isDestroyed:()=>false};
 const profile={id:profileId,revision:2,name:'합성 QPD330',createdAt:'2026-12-08T00:00:00Z',updatedAt:'2026-12-08T00:00:00Z',selected:true,representativeKeyword:'합성 충전기',device:'pc',searchSurface:'shopping',settings:{minBid:50,maxBid:2000,maxChange:100,dailyBudget:10000,windows:[{day:1,startMinute:960,endMinute:1080,pcRank:1,mobileRank:1,maxBid:2000}]},schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'stop_ad'}};
 const transport=async(url,init)=>{
  const b=JSON.parse(init.body),route=new URL(url).pathname;calls.push({route,action:b.action,enabled:b.enabled});
  if(route==='/api/autobid-advertising-profiles')return Response.json({ok:true,mode:'saved_profiles',execution:'disabled',generation,item:{...profile,...(foreign?{id:randomUUID()}:{})},revision:2});
  if(route==='/api/autobid-campaign-advertising'){
   if(b.action==='update'){assert.equal(b.enabled,true);assert.equal(b.expectedEnabled,false);assert.equal(b.expectedFingerprint,'a'.repeat(64));campaignEnabled=true;if(unknown)throw Error('lost response');}
   return Response.json({ok:true,status:b.action==='update'?'observed_applied':'observed',connectionId,campaignId:scope.campaignId,campaignEnabled,campaignStatus:campaignEnabled?'ELIGIBLE':'PAUSED',automationRunning:false,inFlight:false,writeEnabled:true,fetchedAtMs:now,fingerprint:'a'.repeat(64),groupsFingerprint:'b'.repeat(64),groupCount:2,enabledGroupCount:groupEnabled?1:0,enabledGroups:groupEnabled?[{groupId:scope.groupId,name:'합성 그룹'}]:[],...(b.action==='update'?{operationId:b.operationId,changed:true}:{})});
  }
  if(route==='/api/autobid-group-advertising'){
   assert.equal(campaignEnabled,true,'campaign must already be ON before touching the group');if(b.action==='update'){assert.equal(b.enabled,true);assert.equal(b.expectedEnabled,false);groupEnabled=true;}
   return Response.json({ok:true,status:b.action==='update'?'observed_applied':'observed',...scope,groupEnabled,groupStatus:groupEnabled?'ELIGIBLE':'PAUSED',campaignEnabled,campaignStatus:'ELIGIBLE',adEnabled:true,adStatus:'ELIGIBLE',servingEligible:groupEnabled,automationRunning:false,inFlight:false,writeEnabled:true,fetchedAtMs:now,fingerprint:'c'.repeat(64),...(b.action==='update'?{operationId:b.operationId,changed:true}:{})});
  }
  throw Error('unexpected route '+route);
 };
 const runtime=createAdvertisingScheduleRuntime({bridgeOptions:{enabled:true,webContents,getSession:async()=>session,subscribeSession:()=>()=>{},transport},reportRoot:root,now:()=>now});
 t.after(async()=>{runtime.dispose();await new Promise(r=>setImmediate(r));await fs.rm(root,{recursive:true,force:true});});
 return {runtime,calls,session,input:{...scope,profileId,expectedProfileRevision:2,operationId:randomUUID(),manageAdvertising:true}};
}
test('real main bridge path enables campaign then group; ON parents are preserved without PUT',async t=>{
 for(const [campaignOn,groupOn] of [[false,false],[true,false],[true,true]]){
  const f=await fixture(t,{campaignOn,groupOn});assert.equal((await f.runtime.prepareStart({session:f.session,input:f.input})).ok,true);
  assert.deepEqual(f.calls.filter(c=>c.action==='update').map(c=>c.route),campaignOn?(groupOn?[]:['/api/autobid-group-advertising']):['/api/autobid-campaign-advertising','/api/autobid-group-advertising']);
  assert.equal(f.calls.some(c=>c.enabled===false),false,'no shared campaign or peer group is switched OFF');
 }
});
test('future registration only verifies saved profile and leaves campaign and group untouched',async t=>{
 const f=await fixture(t,{future:true});assert.equal((await f.runtime.prepareStart({session:f.session,input:f.input})).ok,true);assert.equal(f.calls.every(c=>c.route==='/api/autobid-advertising-profiles'),true);
});
test('unconfirmed campaign ON blocks group ON; wrong profile or canceled request cannot write',async t=>{
 const f=await fixture(t,{unknown:true});assert.equal((await f.runtime.prepareStart({session:f.session,input:f.input})).reason,'campaign_on_unconfirmed');assert.equal(f.calls.some(c=>c.route==='/api/autobid-group-advertising'),false);assert.equal(f.calls.filter(c=>c.action==='update').length,1);
 const g=await fixture(t,{foreign:true});assert.equal((await g.runtime.prepareStart({session:g.session,input:g.input})).ok,false);assert.equal(g.calls.some(c=>c.action==='update'),false);
 const h=await fixture(t),abort=new AbortController();abort.abort();assert.equal((await h.runtime.prepareStart({session:h.session,input:h.input,signal:abort.signal})).ok,false);assert.equal(h.calls.length,0);
});
