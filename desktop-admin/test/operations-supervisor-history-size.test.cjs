'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createOperationsSupervisor}=require('../operations-supervisor.cjs');
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'kits-history-size-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const actorId=randomUUID(),sessionId=randomUUID(),connectionId=randomUUID(),at=Date.UTC(2026,11,17,10),session={actorId,sessionId,token:'synthetic',expiresAtMs:at+3600000};
 const bound=()=>({status:'ready',actorId,sessionId,connectionId});
 const host=createOperationsSupervisor({enabled:true,getSession:()=>session,subscribeSession:()=>()=>{},listAccounts:async()=>({...bound(),items:[{scopeId:connectionId,name:'synthetic'}]}),readProfiles:async()=>({...bound(),items:[]}),readPortfolio:async()=>({...bound(),items:[],unavailableProducts:[],coverage:'unverified',observedAtMs:at}),reportRoot:root,now:()=>at,timers:{setTimer:()=>null,clearTimer(){}}});
 const folder=path.join(root,actorId,'업체-'+connectionId,'실행기록');await fs.mkdir(folder,{recursive:true});const file=path.join(folder,'2026-12-17.json');
 const history={schemaVersion:1,actorId,connectionId,events:[]};host.start();t.after(()=>host.stop());return {host,folder,file,history,root,actorId,connectionId};
}
const body=v=>JSON.stringify(v,null,2)+'\n';
test('legacy pretty history over old 4 MB ceiling recovers, preserves every event and remains readable on following cycles',async t=>{
 const f=await fixture(t);
 f.history.events=Array.from({length:100},(_,i)=>({observedAtMs:i,digest:String(i),products:[],pad:Array.from({length:1000},()=>({x:'한글'}))}));
 const bytes=body(f.history);assert.ok(Buffer.byteLength(bytes)>4000000);assert.ok(Buffer.byteLength(JSON.stringify(f.history))<3000000);
 await fs.writeFile(f.file,bytes);assert.equal((await f.host.runNow()).state,'ready');
 const names=(await fs.readdir(f.folder)).filter(n=>n.endsWith('.json')).sort(),events=[];
 for(const n of names){const bytes=await fs.readFile(path.join(f.folder,n));assert.ok(bytes.length<=3000000,n);events.push(...JSON.parse(bytes).events);}
 assert.equal(events.length,101);for(const original of f.history.events)assert.deepEqual(events.find(e=>e.digest===original.digest),original);
 const segments=names.filter(n=>n!=='2026-12-17.json');assert.ok(segments.length>1);const snapshots=await Promise.all(segments.map(n=>fs.readFile(path.join(f.folder,n),'utf8')));
 assert.equal((await f.host.runNow()).state,'ready');assert.deepEqual((await fs.readdir(f.folder)).filter(n=>n.endsWith('.json')).sort(),names);
 assert.deepEqual(await Promise.all(segments.map(n=>fs.readFile(path.join(f.folder,n),'utf8'))),snapshots);
});
test('an over-recovery-bound history remains untouched and produces a diagnostic',async t=>{
 const f=await fixture(t),bytes=body({...f.history,pad:'x'.repeat(16000000)});await fs.writeFile(f.file,bytes);
 assert.equal((await f.host.runNow()).state,'attention');assert.equal(await fs.readFile(f.file,'utf8'),bytes);
 assert.ok(f.host.status().diagnostics.some(d=>d.stage==='report_history'));assert.deepEqual(await fs.readdir(f.folder),['2026-12-17.json']);
});
test('invalid history JSON is preserved without replacing it with empty successful history',async t=>{
 const f=await fixture(t);await fs.writeFile(f.file,'{not valid');assert.equal((await f.host.runNow()).state,'attention');assert.equal(await fs.readFile(f.file,'utf8'),'{not valid');
});
const {repairOperationsHistory}=require('../operations-history-repair.cjs');
test('standalone recovery preserves exact backup bytes, ordered events, stable segments and is idempotent',async t=>{
 const f=await fixture(t),options={root:f.root,actorId:f.actorId,connectionId:f.connectionId,date:'2026-12-17'};
 f.history.events=Array.from({length:8},(_,i)=>({observedAtMs:i,digest:String(i),products:[],pad:'x'.repeat(600000)}));const bytes=body(f.history);await fs.writeFile(f.file,bytes);
 const dry=await repairOperationsHistory(options);assert.equal(dry.changed,true);assert.equal(dry.applied,false);assert.equal(await fs.readFile(f.file,'utf8'),bytes);
 const r=await repairOperationsHistory({...options,apply:true,expectedSha256:dry.originalSha256});assert.equal(r.applied,true);
 assert.equal(await fs.readFile(path.join(f.folder,'복구백업','2026-12-17-'+r.originalSha256+'.json'),'utf8'),bytes);
 const names=(await fs.readdir(f.folder)).filter(n=>/^2026-12-17-[a-f0-9]{64}\.json$/.test(n)),chunks=await Promise.all(names.map(async n=>JSON.parse(await fs.readFile(path.join(f.folder,n),'utf8'))));
 chunks.sort((a,b)=>a.events[0].observedAtMs-b.events[0].observedAtMs);const tail=JSON.parse(await fs.readFile(f.file,'utf8'));
 assert.deepEqual([...chunks.flatMap(c=>c.events),...tail.events],f.history.events);assert.equal(tail.events.length,1);
 assert.equal((await repairOperationsHistory({...options,apply:true})).changed,false);assert.equal((await f.host.runNow()).state,'ready');
});
test('standalone recovery rejects stale CAS and foreign identity without overwriting the live file',async t=>{
 const f=await fixture(t),options={root:f.root,actorId:f.actorId,connectionId:f.connectionId,date:'2026-12-17',apply:true};
 f.history.events=Array.from({length:8},(_,i)=>({observedAtMs:i,pad:'x'.repeat(600000)}));await fs.writeFile(f.file,body(f.history));
 await assert.rejects(repairOperationsHistory({...options,expectedSha256:'a'.repeat(64)}),/history_changed/);
 const changed=body({...f.history,events:f.history.events.slice(-1)});await assert.rejects(repairOperationsHistory({...options,beforeCommit:()=>fs.writeFile(f.file,changed)}),/history_changed/);assert.equal(await fs.readFile(f.file,'utf8'),changed);
 await fs.writeFile(f.file,body({...f.history,actorId:randomUUID()}));const foreign=await fs.readFile(f.file,'utf8');await assert.rejects(repairOperationsHistory(options),/history_identity_invalid/);assert.equal(await fs.readFile(f.file,'utf8'),foreign);
});
