const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createStartTimingTransport,createStartTimingRecorder}=require('../start-timing.cjs');
test('request timings preserve the original response, record fixed actions and sanitized server timings only',async()=>{
 const rows=[];let now=100;const response=Response.json({ok:true},{headers:{'server-timing':'cross_db;dur=42.5;desc="calls=12",SECRET;dur=3;desc="calls=1"'}});
 const transport=createStartTimingTransport({record:x=>rows.push(x),now:()=>now,transport:async()=>{now+=73;return response;}});
 assert.equal(await transport('https://localhost/api/autobid-cross-exclusions',{method:'POST',headers:{authorization:'Bearer SECRET'},body:JSON.stringify({action:'apply',planId:'PRIVATE',keyword:'PRIVATE'})}),response);
 assert.equal(rows.length,2);assert.equal(rows[1].ms,73);assert.deepEqual(rows[1].server,[{stage:'cross_db',ms:42.5,calls:12}]);assert.doesNotMatch(JSON.stringify(rows),/SECRET|PRIVATE|authorization|keyword/);
 await transport('https://auth.invalid/auth/v1/token',{method:'POST',body:'SECRET'});assert.equal(rows.length,2);
});
test('request and recorder failures never replace operational results',async()=>{
 let now=0;const rows=[],failure=Error('PRIVATE failure');const transport=createStartTimingTransport({record:x=>rows.push(x),now:()=>++now,transport:async()=>{throw failure;}});
 await assert.rejects(transport('https://localhost/api/autobid-profile-execution',{method:'POST',body:'{"action":"start"}'}),x=>x===failure);assert.equal(rows[1].status,null);assert.doesNotMatch(JSON.stringify(rows),/PRIVATE/);
 const original=Response.json({ok:true}),good=createStartTimingTransport({record:()=>{throw Error('disk failure');},transport:async()=>original});assert.equal(await good('https://localhost/api/autobid-profile-preflight',{method:'POST',body:'{}'}),original);
});
test('local timing log is bounded and refuses symlink files and raw metadata',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kits-start-timing-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const record=createStartTimingRecorder(dir),event={route:'/api/autobid-cross-exclusions',action:'apply',request:1,phase:'end',at:new Date().toISOString(),ms:10,status:200,server:[{stage:'cross_db',ms:5,calls:2}],token:'SECRET'};
 for(let n=1;n<=150;n++)assert.equal(record({...event,request:n}),true);
 const file=path.join(dir,'start-timings.json'),rows=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(rows.length,128);assert.equal(rows[0].request,23);assert.doesNotMatch(JSON.stringify(rows),/SECRET|token/);assert.equal(record({...event,route:'/arbitrary'}),false);
 fs.unlinkSync(file);const target=path.join(dir,'private.json');fs.writeFileSync(target,'PRIVATE');try{fs.symlinkSync(target,file);}catch(e){if(e.code==='EPERM')return;throw e;}assert.equal(record(event),false);assert.equal(fs.readFileSync(target,'utf8'),'PRIVATE');
});
