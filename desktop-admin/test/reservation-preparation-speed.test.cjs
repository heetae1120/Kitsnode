const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),Module=require('node:module');
const built=require('esbuild').buildSync({stdin:{contents:"export * from './group-start-flow';export * from './operation-start-flow';",resolveDir:path.join(__dirname,'../renderer'),loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs'}),loaded=new Module(__filename);loaded._compile(built.outputFiles[0].text,__filename);
const {preflightReviewedGroups,previewStartPlan,readGroupStartTargets,executeReviewedPreparation}=loaded.exports;
const turn=()=>new Promise(r=>setImmediate(r)),gate=()=>{let release;const wait=new Promise(r=>release=r);return {wait,release};};
function fixture(){
 const identity={actorId:'actor',sessionId:'session'},scope={connectionId:'connection',campaignId:'cmp-one',groupId:'grp-1',productId:'nad-1'};
 const targets=[1,2,3].map(i=>({scope:{...scope,groupId:'grp-'+i,productId:'nad-'+i},profile:{id:'profile-'+i,revision:2,selected:true,name:'synthetic',device:'pc',searchSurface:'shopping',representativeKeyword:'keyword-'+i,settings:{windows:[]},schedule:{mode:'weekly',endAction:'bid_only'}}}));
 let lists=0;const profiles={request:async()=>{lists++;return {status:'ready',...identity,connectionId:scope.connectionId,items:targets.map(t=>({...t.profile,...t.scope}))};}};
 const groups=targets.map(t=>({...t.scope,profileId:t.profile.id,profileRevision:2,representativeKeyword:t.profile.representativeKeyword,profileName:'synthetic',groupEnabled:false,add:[],remove:[],preserve:[]}));
 const api={request:async()=>({status:'ready',...identity,connectionId:scope.connectionId,campaignId:scope.campaignId,preview:{expiresAtMs:Date.now()+60000,groups}})};
 return {identity,scope,targets,profiles,api,profile:targets[0].profile,current:()=>true,lists:()=>lists};
}
test('group preflights overlap in pairs and all finish before preparation can proceed',async()=>{
 const f=fixture(),gates=f.targets.map(gate),calls=[];let finished=false;
 const api={preflight:async input=>{const i=f.targets.findIndex(t=>t.scope.groupId===input.groupId);calls.push(i);await gates[i].wait;return {status:'ready',...f.identity,...input,profileRevision:2,mode:'read_only',checkedAtMs:Date.now()};}};
 const work=preflightReviewedGroups({...f,api}).then(()=>finished=true);await turn();assert.deepEqual(calls,[0,1]);assert.equal(finished,false);
 gates[0].release();await turn();assert.deepEqual(calls,[0,1]);gates[1].release();await turn();assert.deepEqual(calls,[0,1,2]);assert.equal(finished,false);gates[2].release();await work;
});
test('failed or cancelled pair drains pending reads and never launches the next group',async()=>{
 for(const cancel of [false,true]){const f=fixture(),late=gate(),calls=[];let current=true,settled=false;
  const api={preflight:async input=>{calls.push(input.groupId);if(input.groupId==='grp-1'){if(cancel)current=false;return {status:'unavailable',reason:'budget_reached'};}await late.wait;return {status:'unavailable'};}};
  const work=preflightReviewedGroups({...f,api,current:()=>current}).catch(()=>{settled=true;});await turn();assert.equal(settled,cancel,'cancellation prevents the second read from starting');
  late.release();await work;assert.ok(!calls.includes('grp-3'));assert.equal(settled,true);
 }
});
test('preview target list consumes one immediate overview; final or unrelated reads stay fresh',async()=>{
 const f=fixture(),preview=await previewStartPlan(f);assert.equal(f.lists(),1);
 const targets=await readGroupStartTargets({...f,api:f.profiles,preview});assert.equal(targets.length,3);assert.equal(f.lists(),1);
 await readGroupStartTargets({...f,api:f.profiles,preview});assert.equal(f.lists(),2,'one-use snapshot');
 const next=await previewStartPlan(f);await assert.rejects(readGroupStartTargets({...f,api:f.profiles,preview:next,identity:{...f.identity,sessionId:'other'}}));assert.equal(f.lists(),4,'different session must query and validate again');
});
test('slow preview, expired preview and navigation cannot supply reusable settings',async()=>{
 const realNow=Date.now;let time=realNow();Date.now=()=>time;
 try{for(const mode of ['slow','expired','navigation']){const f=fixture(),read=f.api.request;f.api.request=async()=>{const x=await read();if(mode==='slow')time+=30001;return x;};
   const preview=await previewStartPlan(f);if(mode==='expired')time+=60001;if(mode==='navigation'){await assert.rejects(readGroupStartTargets({...f,api:f.profiles,preview,current:()=>false}));}else await readGroupStartTargets({...f,api:f.profiles,preview});
   assert.equal(f.lists(),mode==='navigation'?1:2);
  }}finally{Date.now=realNow;}
});
test('parallel group-state validation prevents every write when one peer is running',async()=>{
 const f=fixture(),late=gate(),calls=[];let settled=false;
 const groupApi={request:async input=>{calls.push(input.action+':'+input.groupId);assert.equal(input.action,'read');if(input.groupId==='grp-2')await late.wait;return {status:'ready',...f.identity,...input,groupEnabled:false,automationRunning:input.groupId==='grp-1',inFlight:false,writeEnabled:true};}};
 const work=executeReviewedPreparation({...f,api:{request:async()=>{throw Error('no preparation allowed');}},preview:{expiresAtMs:Date.now()+60000,groups:f.targets.map(t=>({...t.scope,profileId:t.profile.id,profileRevision:2,groupEnabled:false}))},groupApi,progress:()=>{}}).catch(()=>settled=true);
 await turn();assert.deepEqual(calls,['read:grp-1','read:grp-2']);assert.equal(settled,false);late.release();await work;assert.equal(settled,true);assert.equal(calls.length,2);
});
