const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{randomUUID}=require('node:crypto');
const {createSupervisionCloud,documentKey}=require('../supervision-cloud.cjs');
test('cloud sharing defaults off, imports no PC history, persists fresh retries across restart and rejects changed sessions',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'kits-cloud-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 let session={actorId:randomUUID(),sessionId:randomUUID(),token:'synthetic.token',expiresAtMs:Date.now()+3600000},generation=randomUUID(),offline=false,change=false;const writes=[];
 await fs.writeFile(path.join(root,'old-report.json'),'DO_NOT_IMPORT');
 const options={getSession:()=>session,serverOrigin:'https://test.invalid',requestOrigin:'https://ui.invalid',producerFilename:path.join(root,'source'),transport:async(_url,init)=>{
  if(offline)throw Error('offline');const input=JSON.parse(init.body);if(input.action==='push')writes.push(input);if(change)session={...session,sessionId:randomUUID()};return new Response(JSON.stringify({ok:true,generation,...(input.action==='list'?{items:[]}:{saved:input.documents.length})}));
 }};
 const connectionId=randomUUID(),document={key:'보고서/2026-12-08.json',content:'{"schemaVersion":1,"sample":true}'};let cloud=createSupervisionCloud(options);
 assert.equal(await cloud.sync({session,connectionId,documents:[document]}),true);assert.equal(writes.length,0);assert.equal(cloud.status().state,'verification');
 await cloud.enable();offline=true;assert.equal(await cloud.sync({session,connectionId,documents:[document]}),false);
 // Failed uploads must survive a process restart. No scan of the old report root.
 cloud=createSupervisionCloud(options);offline=false;assert.equal(await cloud.sync({session,connectionId,documents:[]}),true);assert.equal(writes.length,1);assert.deepEqual(writes[0].documents,[document]);
 assert.equal(await cloud.sync({session,connectionId,documents:[document]}),true);assert.equal(writes.length,1,'unchanged data is not uploaded repeatedly');
 change=true;await assert.rejects(()=>cloud.request({action:'list',connectionId}));
 assert.equal(documentKey('../secret'),false);assert.equal(documentKey('운영일정/예약.json'),false);
});
