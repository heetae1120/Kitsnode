const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),Module=require('node:module');
const built=require('esbuild').buildSync({entryPoints:[path.join(__dirname,'../renderer/operation-start-flow.ts')],bundle:true,write:false,platform:'node',format:'cjs'});
const loaded=new Module(__filename);loaded._compile(built.outputFiles[0].text,__filename);
const {executeReviewedPreparation,previewStartPlan}=loaded.exports;
function fixture(options={}){
 const events=[],identity={actorId:'actor',sessionId:'session'},scope={connectionId:'connection',campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};
 const group={groupId:'grp-one',productId:'nad-one',profileId:'profile',profileRevision:2,profileName:'기본 운영',representativeKeyword:'대표',groupEnabled:options.enabled!==false,add:[],remove:[],preserve:[{keyword:'수동',matchType:'PHRASE'}]};
 const groups=options.peer?[group,{...group,groupId:'grp-two',productId:'nad-two',profileId:'peer'}]:[group];
 const enabled=new Map(groups.map(g=>[g.groupId,g.groupEnabled]));
 const profile={id:'profile',revision:2,settings:{windows:[{day:0,startMinute:0,endMinute:1440}]},schedule:{mode:'weekly',startDate:null,endDate:null,endAction:options.bidOnly?'bid_only':'stop_ad'}};
 const common={status:'ready',...identity,...scope};
 const api={request:async x=>{events.push(x.action);if(x.action==='prepare')return {...common,plan:{id:'plan',version:1,expiresAtMs:Date.now()+60000,groups:groups.map(g=>{const {productId,groupEnabled,...review}=g;return options.changed?{...review,add:[{keyword:'변경',matchType:'EXACT'}]}:review;})}};if(x.action==='confirm')return {...common,plan:{id:'plan',version:1,status:'confirmed'}};return {...common,applied:true};}};
 const profiles={request:async()=>({...common,items:groups.map(g=>({...profile,...scope,id:g.profileId,revision:options.profileChanged?3:2,groupId:g.groupId,productId:g.productId,selected:true}))})};
 const groupApi={request:async x=>{events.push(x.action+':'+x.groupId+(x.action==='update'?':'+x.enabled:''));if(x.action==='update'){if(options.unknown)return {status:'unavailable',reason:'write_result_unknown'};enabled.set(x.groupId,x.enabled);}return {...common,groupId:x.groupId,productId:x.productId,groupEnabled:enabled.get(x.groupId),automationRunning:options.runningPeer&&x.groupId==='grp-two'||false,inFlight:false,writeEnabled:true,applied:x.action==='update'};}};
 const campaignApi=options.campaign?{request:async x=>{events.push('campaign:'+x.action);return {...common,campaignEnabled:x.action==='read',applied:x.action==='update'};}}:undefined;
 const run=()=>executeReviewedPreparation({campaignApi,api,profiles,groupApi,identity,scope,profile,preview:{expiresAtMs:options.expired?0:Date.now()+60000,groups},current:()=>options.current!==false,progress:()=>{}});
 return {events,enabled,run};
}
test('enabled anchor pauses once, applies the reviewed plan and leaves managed start to scheduler',async()=>{const f=fixture();await f.run();assert.deepEqual(f.events,['read:grp-one','read:grp-one','update:grp-one:false','prepare','confirm','apply']);assert.equal(f.enabled.get('grp-one'),false);});
test('already OFF anchor requires no switch write',async()=>{const f=fixture({enabled:false});await f.run();assert.equal(f.events.some(e=>e.startsWith('update')),false);});
test('unknown OFF result stops without preparing, applying or retrying',async()=>{const f=fixture({unknown:true});await assert.rejects(f.run(),/불확실/);assert.equal(f.events.filter(e=>e.startsWith('update')).length,1);assert.equal(f.events.includes('prepare'),false);});
test('changed reviewed exclusions stop after pause and require a fresh review',async()=>{const f=fixture({changed:true});await assert.rejects(f.run(),/변경/);assert.equal(f.events.includes('confirm'),false);assert.equal(f.enabled.get('grp-one'),false);});
test('all peers checked before first pause; running peer blocks without any writes',async()=>{const f=fixture({peer:true,runningPeer:true});await assert.rejects(f.run(),/그룹/);assert.equal(f.events.some(e=>e.startsWith('update')),false);});
test('temporarily paused peer returns to its original ON switch',async()=>{const f=fixture({peer:true});await f.run();assert.equal(f.enabled.get('grp-two'),true);assert.ok(f.events.indexOf('apply')<f.events.indexOf('update:grp-two:true'));});
test('bid-only profile preserves its original ON switch after preparation',async()=>{const f=fixture({bidOnly:true});await f.run();assert.equal(f.enabled.get('grp-one'),true);});
test('expired review and changed session or view never send writes',async()=>{for(const options of [{expired:true},{current:false}]){const f=fixture(options);await assert.rejects(f.run());assert.deepEqual(f.events,[]);}});

test('changed profile blocks before any group is paused',async()=>{const f=fixture({profileChanged:true});await assert.rejects(f.run(),/변경/);assert.deepEqual(f.events,[]);});

test('campaign gate closes parent before preparations and restores internal ON switches under OFF parent',async()=>{const f=fixture({campaign:true,peer:true});await f.run();assert.ok(f.events.indexOf('campaign:update')<f.events.indexOf('update:grp-one:false'));assert.equal(f.enabled.get('grp-one'),true);assert.equal(f.enabled.get('grp-two'),true);assert.ok(f.events.indexOf('apply')<f.events.indexOf('update:grp-one:true'));});

test('different campaign timetables are rejected before any provider preparation or ad write',async()=>{const identity={actorId:'actor',sessionId:'session'},scope={connectionId:'connection',campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'},profile={id:'one',revision:1,selected:true,...scope,schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'stop_ad'},settings:{windows:[{day:0,startMinute:540,endMinute:1080}]}},other={...profile,id:'two',groupId:'grp-two',settings:{windows:[{day:0,startMinute:600,endMinute:1080}]}},api={request:async()=>{throw Error('must not call provider');}},profiles={request:async()=>({status:'ready',...identity,connectionId:scope.connectionId,items:[profile,other]})};await assert.rejects(previewStartPlan({api,profiles,identity,scope,profile,current:()=>true}),/시간표를 동일/);});
