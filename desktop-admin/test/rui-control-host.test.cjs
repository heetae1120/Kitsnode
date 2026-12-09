'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createRuiControlHost,packet,sign}=require('../rui-control-host.cjs');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333',profileId='44444444-4444-4444-8444-444444444444',id='55555555-5555-4555-8555-555555555555';
async function fixture(t,extra={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'kits-rui-control-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const queue=path.join(root,'queue');await fs.mkdir(queue);
 const config={version:1,enabled:true,actorId,key:'a'.repeat(64),queueRoot:queue},configPath=path.join(root,'config.json');await fs.writeFile(configPath,JSON.stringify(config));
 const now=1796796000000,target={connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',profileId,expectedProfileRevision:2};
 let session={actorId,sessionId,token:'SYNTHETIC_PRIVATE_TOKEN',expiresAtMs:now+3600000},profile={id:profileId,revision:2,selected:true,campaignId:target.campaignId,groupId:target.groupId,productId:target.productId,name:'saved schedule'},writes=0,confirms=0;
 const q={version:1,id,actorId,sessionId,createdAtMs:now,expiresAtMs:now+600000,action:'start',target};
 const host=createRuiControlHost({configPath,now:()=>now,getSession:()=>session,readTarget:async()=>structuredClone(profile),readState:async()=>({groupEnabled:true,automationRunning:true,inFlight:false,observedAtMs:now}),confirm:async()=>{confirms++;return true;},execute:async()=>{writes++;return {status:'ready',actorId,sessionId,connectionId,productId:target.productId,profileId,profileRevision:2,advertisingScheduleArmed:true};},...extra});t.after(()=>host.stop());
 const submit=async(patch={},key=config.key)=>fs.writeFile(path.join(queue,id+'.request.json'),packet(key,{...q,...patch}));
 const result=async()=>{const value=JSON.parse(await fs.readFile(path.join(queue,id+'.response.json'),'utf8'));assert.equal(value.mac,sign(config.key,value.payload));assert.doesNotMatch(value.payload,/SYNTHETIC_PRIVATE_TOKEN/);return JSON.parse(value.payload);};
 return {host,configPath,config,queue,q,submit,result,session:s=>session=s,profile:p=>profile=p,writes:()=>writes,confirms:()=>confirms};
}
test('a signed current request executes the exact saved target after native confirmation and is not replayed',async t=>{
 const f=await fixture(t);await f.submit();await f.host.runOnce();assert.equal((await f.result()).state,'confirmed');assert.equal((await f.result()).outcome,'schedule_armed');assert.equal(f.writes(),1);await f.host.runOnce();assert.equal(f.writes(),1);assert.equal(f.confirms(),1);
});
test('status reads never prompt or write; stop confirms actual group OFF',async t=>{
 const f=await fixture(t);await f.submit({action:'status'});await f.host.runOnce();assert.equal((await f.result()).observed.groupEnabled,true);assert.equal(f.writes(),0);assert.equal(f.confirms(),0);
 const stop=await fixture(t,{execute:async()=>({status:'ready',actorId,sessionId,connectionId,productId:'nad-one',profileId,profileRevision:2,groupOffConfirmed:true})});await stop.submit({action:'stop'});await stop.host.runOnce();assert.equal((await stop.result()).outcome,'off_confirmed');
});
test('bad signatures, extra fields, malformed IDs and long validity are rejected before confirmation',async t=>{
 for(const patch of [{extra:'shell'},{target:{...((await fixture(t)).q.target),profileId:'arbitrary'}},{expiresAtMs:1796796000000+600001}]){const f=await fixture(t);await f.submit(patch);await f.host.runOnce();assert.equal(f.writes(),0);assert.equal(f.confirms(),0);await assert.rejects(f.result(),{code:'ENOENT'});}
 const f=await fixture(t);await f.submit({},'b'.repeat(64));await f.host.runOnce();assert.equal(f.writes(),0);await assert.rejects(f.result(),{code:'ENOENT'});
});
test('expired or prior-session requests are consumed without execution and cannot activate after later login',async t=>{
 for(const patch of [{expiresAtMs:1796796000000-1,createdAtMs:1796796000000-60000},{sessionId:profileId}]){const f=await fixture(t);await f.submit(patch);await f.host.runOnce();assert.equal((await f.result()).reason,'session_or_request_expired');assert.equal(f.writes(),0);await f.host.runOnce();assert.equal(f.writes(),0);}
});
test('declined confirmation, changed profile and disabled configuration prevent all writes',async t=>{
 const declined=await fixture(t,{confirm:async()=>false});await declined.submit();await declined.host.runOnce();assert.equal((await declined.result()).reason,'operator_declined');assert.equal(declined.writes(),0);
 let count=0;const changed=await fixture(t,{readTarget:async()=>({id:profileId,revision:2,selected:true,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',name:String(count++)})});await changed.submit();await changed.host.runOnce();assert.equal((await changed.result()).reason,'profile_changed');assert.equal(changed.writes(),0);
 let disable;const disabled=await fixture(t,{confirm:async()=>{await disable();return true;}});disable=()=>fs.writeFile(disabled.configPath,JSON.stringify({...disabled.config,enabled:false}));await disabled.submit();await disabled.host.runOnce();assert.equal((await disabled.result()).reason,'control_disabled');assert.equal(disabled.writes(),0);
});
test('an uncertain provider result or interrupted response is never retried',async t=>{
 let writes=0;const f=await fixture(t,{execute:async()=>{writes++;throw Error('provider_timeout');}});await f.submit();await f.host.runOnce();assert.equal((await f.result()).state,'uncertain');await f.host.runOnce();assert.equal(writes,1);
 const interrupted=await fixture(t);await interrupted.submit();await fs.writeFile(path.join(interrupted.queue,id+'.response.json'),packet(interrupted.config.key,{version:1,id,state:'uncertain'}));await interrupted.host.runOnce();assert.equal(interrupted.writes(),0);
});

test('session changes during approval and foreign success receipts cannot confirm execution',async t=>{
 let f;f=await fixture(t,{confirm:async()=>{f.session({actorId,sessionId:profileId,token:'different',expiresAtMs:1796796000000+3600000});return true;}});await f.submit();await f.host.runOnce();assert.equal(f.writes(),0);assert.equal((await f.result()).reason,'session_or_request_expired');
 const foreign=await fixture(t,{execute:async()=>({status:'ready',actorId:profileId,advertisingScheduleArmed:true})});await foreign.submit();await foreign.host.runOnce();assert.equal((await foreign.result()).state,'uncertain');
});
