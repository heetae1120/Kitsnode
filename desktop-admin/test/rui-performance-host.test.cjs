'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {createRuiPerformanceHost,sign}=require('../rui-performance-host.cjs');
const fixture=require('./performance-report-fixture.cjs');
async function setup(t,options={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rui-host-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const config={version:1,actorId:fixture.actorId,key:'a'.repeat(64),queueRoot:root};const configPath=path.join(root,'config.json');await fs.writeFile(configPath,JSON.stringify(config));
 const mainFrame={url:'kitsadmin://ui/index.html'},webContents={mainFrame,isDestroyed:()=>false};let current={actorId:fixture.actorId,sessionId:fixture.sessionId,token:'MAIN-SECRET',expiresAtMs:Date.now()+3600000},calls=[];
 const host=createRuiPerformanceHost({configPath,ownerWindow:{},webContents,getSession:()=>current,subscribeSession:()=>()=>{},serverOrigin:'https://api.example.invalid',requestOrigin:'https://admin.example.invalid',now:()=>fixture.now,transport:async url=>{calls.push(url);return url.endsWith('-verify')?Response.json({ok:true,scopeValid:true,bindingFingerprint:'a'.repeat(64)}):fixture.response();},...options});t.after(()=>host.stop());
 const id=crypto.randomUUID(),request={id,actorId:fixture.actorId,connectionId:fixture.connectionId,productId:'nad-product',since:'2026-12-01',until:'2026-12-01',createdAt:Date.now(),expiresAt:Date.now()+600000};
 async function write(change={},bad=false){const payload=JSON.stringify({...request,...change});await fs.writeFile(path.join(root,id+'.request.json'),JSON.stringify({payload,mac:bad?'0'.repeat(64):sign(config.key,payload)}));}
 return {root,id,host,calls,write,setSession:v=>{current=v}};
}
test('native host exports same validated HTML, verifies scope twice, and does not replay consumed request',async t=>{
 const f=await setup(t);await f.write();await f.host.runOnce();const envelope=JSON.parse(await fs.readFile(path.join(f.root,f.id+'.response.json'),'utf8')),r=JSON.parse(envelope.payload);assert.equal(r.state,'ready');assert.equal(r.actorId,fixture.actorId);assert.equal(f.calls.length,3);assert.equal(envelope.mac,sign('a'.repeat(64),envelope.payload));const html=await fs.readFile(path.join(f.root,f.id+'.html'),'utf8');assert.match(html,/doctype html/);assert.doesNotMatch(html,/MAIN-SECRET/);await f.host.runOnce();assert.equal(f.calls.length,3);
});
test('forged, expired and foreign actor requests never call provider or export',async t=>{
 for(const mode of ['forged','expired','actor']){const f=await setup(t);await f.write(mode==='expired'?{expiresAt:Date.now()-1}:mode==='actor'?{actorId:fixture.other}:{},mode==='forged');await f.host.runOnce();assert.equal(f.calls.length,0);await assert.rejects(fs.stat(path.join(f.root,f.id+'.html')));}
});

test('session alerts publish a signed minimal incident once and update the same incident after recovery',async t=>{
 let notify,disposed=false;
 const f=await setup(t,{subscribeSession:fn=>{notify??=fn;return ()=>{disposed=true}}});
 const file=path.join(f.root,'session-alert.json');
 const active={actorId:fixture.actorId,sessionId:fixture.sessionId};
 f.setSession(null);
 await f.host.runOnce();
 await assert.rejects(fs.stat(file),{code:'ENOENT'});
 notify({kind:'refresh_failed',...active});
 await f.host.runOnce();
 const raw=await fs.readFile(file,'utf8'),envelope=JSON.parse(raw),incident=JSON.parse(envelope.payload);
 assert.equal(envelope.mac,sign('a'.repeat(64),envelope.payload));
 assert.equal(incident.reason,'refresh_failed');assert.equal(incident.state,'pending');
 assert.ok(!raw.includes(active.actorId)&&!raw.includes(active.sessionId));
 notify({kind:'refresh_failed',...active});
 await f.host.runOnce();assert.equal(await fs.readFile(file,'utf8'),raw);
 f.setSession(active);await f.host.runOnce();
 const restored=JSON.parse(JSON.parse(await fs.readFile(file,'utf8')).payload);
 assert.equal(restored.eventId,incident.eventId);assert.equal(restored.state,'restored');
 f.host.stop();assert.ok(disposed);
});
