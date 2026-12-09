'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {installPerformanceReportBridge}=require('../performance-report-bridge.cjs');
const {validatePerformanceReport,renderPerformanceReportHtml}=require('../performance-report-schema.cjs');
const {actorId,sessionId,connectionId,other,now,report,rehash,response}=require('./performance-report-fixture.cjs');
const assertUnavailable=value=>{assert.equal(value.status,'unavailable');assert.ok(Object.keys(value).every(k=>['status','reason','stage'].includes(k)));};
const input={connectionId,productId:'nad-product',since:'2026-12-01',until:'2026-12-01'};

test('verified same-session refresh during native dialog saves with renewed credentials and two fresh scope checks',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),directory=await fs.mkdtemp(path.join(os.tmpdir(),'kits-report-refresh-')),destination=path.join(directory,'report.html');t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const {createNativePerformanceReportExport}=require('../performance-report-export.cjs');let f;
 const native=createNativePerformanceReportExport({enabled:true,ownerWindow:{},dialog:{showSaveDialog:async()=>{
  f.notify({kind:'refresh_started',actorId,sessionId});f.setSession({actorId,sessionId,token:'RENEWED-SYNTHETIC',expiresAtMs:now+7200000});f.notify({kind:'refresh_succeeded',actorId,sessionId});return {canceled:false,filePath:destination};
 }}});f=fixture({exportReport:native});t.after(f.dispose);assert.equal((await f.generate()).status,'ready');assert.deepEqual(await f.save(),{status:'saved'});
 assert.ok((await fs.readFile(destination,'utf8')).includes('<!doctype html>'));const verify=f.calls.filter(([u])=>u.endsWith('-verify'));assert.equal(verify.length,2);assert.ok(verify.every(([,init])=>init.headers.authorization==='Bearer RENEWED-SYNTHETIC'));assert.equal(f.calls.filter(([u])=>u.endsWith('/performance-report')).length,1,'statistics are not refetched');
});

test('renewed credentials never bypass current server scope revocation before commit',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),directory=await fs.mkdtemp(path.join(os.tmpdir(),'kits-report-revoke-')),destination=path.join(directory,'report.html');t.after(()=>fs.rm(directory,{recursive:true,force:true}));await fs.writeFile(destination,'original');
 const {createNativePerformanceReportExport}=require('../performance-report-export.cjs');let f,checks=0;
 const native=createNativePerformanceReportExport({enabled:true,ownerWindow:{},dialog:{showSaveDialog:async()=>{f.notify({kind:'refresh_started',actorId,sessionId});f.setSession({actorId,sessionId,token:'RENEWED-SYNTHETIC',expiresAtMs:now+7200000});f.notify({kind:'refresh_succeeded',actorId,sessionId});return {canceled:false,filePath:destination};}}});
 f=fixture({exportReport:native,transport:async url=>url.endsWith('-verify')?Response.json({ok:true,scopeValid:++checks===1,bindingFingerprint:'a'.repeat(64)}):response()});t.after(f.dispose);await f.generate();assert.deepEqual(await f.save(),{status:'unavailable',stage:'verify',reason:'scope_verification_failed'});assert.equal(checks,2);assert.equal(await fs.readFile(destination,'utf8'),'original');assert.deepEqual(await fs.readdir(directory),['report.html']);
});

test('verification fetch, response stream and session lookup deadlines do not hang or export',async()=>{
 for(const mode of ['fetch','stream']){let cancelled=0,checks=0;const f=fixture({verifyTimeoutMs:5,transport:async url=>{if(!url.endsWith('-verify'))return response();checks++;return mode==='fetch'?new Promise(()=>{}):mode==='stream'?new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array([123]));},cancel(){cancelled++;}})):Response.json({ok:true,scopeValid:true,bindingFingerprint:'a'.repeat(64)});}});await f.generate();const result=await f.save();assert.deepEqual(result,{status:'unavailable',stage:'verify',reason:'verification_timeout'});assert.equal(checks,1);if(mode==='stream')assert.equal(cancelled,1);f.dispose();
 }
 let hung=false;const f=fixture({verifyTimeoutMs:5,getSession:()=>hung?new Promise(()=>{}):({actorId,sessionId,token:'MAIN-SECRET',expiresAtMs:now+3600000})});await f.generate();hung=true;assert.deepEqual(await f.save(),{status:'unavailable',stage:'verify',reason:'verification_timeout'});assert.equal(f.exports.length,0);f.dispose();
});

test('refresh pending, failed refresh, foreign session and unannounced token change cannot save',async()=>{
 for(const mode of ['pending','failed','foreign','unannounced']){const f=fixture();await f.generate();if(mode==='unannounced')f.setSession({actorId,sessionId,token:'CHANGED',expiresAtMs:now+7200000});else{f.notify({kind:'refresh_started',actorId,sessionId});if(mode!=='pending'){f.setSession({actorId,sessionId:mode==='foreign'?other:sessionId,token:'CHANGED',expiresAtMs:now+7200000});f.notify({kind:mode==='failed'?'refresh_failed':'refresh_succeeded',actorId,sessionId:mode==='foreign'?other:sessionId});}}
  const result=await f.save();assert.equal(result.status,'unavailable');if(mode==='pending')assert.equal(result.reason,'session_refreshing');assert.equal(f.exports.length,0);assert.equal(f.calls.length,1);assert.doesNotMatch(JSON.stringify(result),/CHANGED|MAIN-SECRET/);f.dispose();}
});

test('a credential boundary after confirmed native commit reports unknown rather than falsely claiming no file was written',async()=>{
 let f;f=fixture({exportReport:async value=>{assert.equal(await value.authorize(),true);f.notify();return {status:'saved'};}});await f.generate();assert.deepEqual(await f.save(),{status:'unavailable',stage:'commit',reason:'export_unconfirmed'});f.dispose();
});
function fixture(extra={}){
 const handlers=new Map(),mainFrame={url:'kitsadmin://ui/index.html'},webContents={mainFrame,isDestroyed:()=>false},event={sender:webContents,senderFrame:mainFrame},calls=[],exports=[];let session={actorId,sessionId,token:'MAIN-SECRET',expiresAtMs:now+3600000},notify,subscriptions=0;
 const options={enabled:true,ipcMain:{handle:(channel,handler)=>{if(handlers.has(channel))throw Error('duplicate');handlers.set(channel,handler)},removeHandler:channel=>handlers.delete(channel)},webContents,getSession:()=>session,subscribeSession:listener=>{notify=listener;subscriptions++;return()=>subscriptions--},serverOrigin:'https://api.example.invalid',requestOrigin:'https://admin.example.invalid',now:()=>now,
  transport:async(url,init)=>{calls.push([url,init]);return url.endsWith('-verify')?Response.json({ok:true,scopeValid:true,bindingFingerprint:'a'.repeat(64)}):response()},
  exportReport:async value=>{exports.push(value);return {status:await value.authorize()?'saved':'unavailable'}},...extra};
 const dispose=installPerformanceReportBridge(options);return {handlers,event,calls,exports,options,dispose,notify:event=>notify(event),setSession:value=>session=value,get subscriptions(){return subscriptions},generate:value=>handlers.get('performance-report:generate')(event,value??input),save:value=>handlers.get('performance-report:save')(event,value??{reportId:report().id})};
}
test('report generation exposes only sanitized JSON and manual save revalidates target scope without fetching stats again',async()=>{
 const f=fixture(),generated=await f.generate();assert.equal(generated.status,'ready');assert.equal(generated.reportStatus,'partial');assert.equal(generated.actorId,actorId);assert.equal(generated.sessionId,sessionId);assert.equal(generated.reportId,generated.report.id);assert.equal(JSON.stringify(generated).includes('MAIN-SECRET'),false);assert.equal('html'in generated,false);assert.equal('customerId'in generated.report.scope,false);assert.equal(f.exports.length,0);
 assert.deepEqual(await f.save({reportId:generated.reportId}),{status:'saved'});assert.equal(f.calls.length,2);assert.equal(f.calls[0][0],'https://api.example.invalid/api/admin/performance-report');assert.deepEqual(JSON.parse(f.calls[0][1].body),{action:'generate',...input,format:'html'});assert.equal(f.calls[0][1].headers.authorization,'Bearer MAIN-SECRET');
 assert.equal(f.calls[1][0],'https://api.example.invalid/api/admin/performance-report-verify');assert.deepEqual(JSON.parse(f.calls[1][1].body),{action:'verify',connectionId,productId:'nad-product',bindingFingerprint:'a'.repeat(64),reportId:generated.reportId});assert.equal(f.exports[0].html,renderPerformanceReportHtml(generated.report));
 f.dispose();assert.equal(f.handlers.size,0);assert.equal(f.subscriptions,0);
});
test('interactive report retries have no elapsed deadline and expose only safe HTTP error categories',async t=>{
 const deadlines=[];t.mock.method(AbortSignal,'timeout',ms=>{deadlines.push(ms);return new AbortController().signal;});
 const f=fixture();assert.equal((await f.generate()).status,'ready');assert.equal((await f.generate()).status,'ready');assert.deepEqual(deadlines,[]);
 assert.deepEqual(await f.save(),{status:'saved'});assert.deepEqual(deadlines,[45000]);f.dispose();
 for(const [status,reason]of [[401,'signed_out'],[403,'access_denied'],[429,'rate_limited'],[504,'timeout']]){
  const denied=fixture({transport:async()=>Response.json({message:'PRIVATE_PROVIDER_DETAIL'},{status})});
  assert.deepEqual(await denied.generate(),{status:'unavailable',reason});denied.dispose();
 }
});

test('main report validation checks scope, arithmetic, missing values, source metadata, flags and integrity',async()=>{
 for(const mode of ['partial','observed','no_data']){const value=report({mode});assert.equal(validatePerformanceReport(value,input,mode),true);}
 const mutations=[value=>value.scope.connectionId=other,value=>value.scope.customerId='SECRET',value=>value.metrics.slots[0].cost=-1,value=>value.metrics.slots[0].roas=1,value=>value.metrics.slots[1].date='2026-12-02',value=>value.metrics.total.cost=0,value=>value.metrics.byHour[0].observedHours=0,value=>value.sources[0].sourceTimes.compTm='SECRET-RAW',value=>value.sources[0].dataThroughMs=now,value=>value.budgetEligible=true,value=>value.delivery='automatic',value=>value.warnings.push('SECRET')];
 for(const mutate of mutations){let value=report();mutate(value);value=rehash(value);assert.equal(validatePerformanceReport(value,input,'partial'),false);const f=fixture({transport:async()=>response(value)});assert.deepEqual(await f.generate(),{status:'unavailable'});assert.equal(f.exports.length,0);f.dispose();}
 const malformed=report();malformed.id='b'.repeat(64);const f=fixture({transport:async()=>Response.json({ok:true,status:'partial',report:malformed,html:'DO-NOT-RENDER'})});assert.deepEqual(await f.generate(),{status:'unavailable'});f.dispose();
});

test('historical reports preserve the collection time and distinguish missing history within the fixed retention range',async()=>{
 const oldInput={...input,since:'2026-01-01',until:'2026-01-01'},historical=report();
 historical.metrics.since=oldInput.since;historical.metrics.until=oldInput.until;historical.metrics.slots.forEach(row=>row.date=oldInput.since);historical.sources[0].date=oldInput.since;historical.sources[0].storage='history';historical.sources[0].observedAtMs=Date.parse('2026-01-03T00:00:00Z');historical.warnings.push('history_available_since_collection_only');
 const value=rehash(historical);assert.equal(validatePerformanceReport(value,oldInput,'partial'),true);assert.match(renderPerformanceReportHtml(value),/저장 자료/);
 const f=fixture({transport:async()=>response(value)}),generated=await f.generate(oldInput);assert.equal(generated.status,'ready');assert.equal(generated.report.sources[0].observedAtMs,historical.sources[0].observedAtMs);f.dispose();
 const missing=report({mode:'no_data'});missing.sources=[{date:input.since,status:'unavailable',reason:'history_not_collected'}];missing.warnings.push('history_available_since_collection_only');assert.equal(validatePerformanceReport(rehash(missing),input,'partial'),true);assert.match(renderPerformanceReportHtml(rehash(missing)),/저장된 자료 없음/);
 const expired=structuredClone(historical);expired.metrics.since='2025-12-02';expired.metrics.until='2025-12-02';expired.metrics.slots.forEach(row=>row.date='2025-12-02');expired.sources[0].date='2025-12-02';assert.equal(validatePerformanceReport(rehash(expired),{...input,since:'2025-12-02',until:'2025-12-02'},'partial'),false);
 const unmarked=structuredClone(historical);unmarked.warnings.pop();assert.equal(validatePerformanceReport(rehash(unmarked),oldInput,'partial'),false);
 const forged=structuredClone(historical);forged.sources[0].storage='automatic_budget';assert.equal(validatePerformanceReport(rehash(forged),oldInput,'partial'),false);
});
test('HTML must equal the shared static renderer; oversized bodies and extra fields stay unavailable',async()=>{
 const value=report();for(const reply of [response(value,'partial',renderPerformanceReportHtml(value)+'<script>SECRET</script>'),Response.json({ok:true,status:'partial',report:value,html:renderPerformanceReportHtml(value),token:'SECRET'}),new Response('x'.repeat(262145)),new Response(new Uint8Array([255]))]){const f=fixture({transport:async()=>reply});assert.deepEqual(await f.generate(),{status:'unavailable'});assert.equal(f.exports.length,0);f.dispose();}
 assert.doesNotMatch(renderPerformanceReportHtml(value),/확인 불가원/);
 const backend=await import(pathToFileURL(path.resolve(__dirname,'../../keyword-api/src/autobid-performance-report.mjs')).href);assert.equal(backend.renderAutobidPerformanceReportHtml,require('../report-html.cjs').renderAutobidPerformanceReportHtml);
});
test('sender and exact IPC payload validation reject before transport or native dialog',async()=>{
 const f=fixture(),generate=f.handlers.get('performance-report:generate');assert.deepEqual(await generate({...f.event,sender:{}},input),{status:'unavailable'});assert.deepEqual(await generate({...f.event,senderFrame:{url:'kitsadmin://ui/index.html'}},input),{status:'unavailable'});
 for(const value of [{...input,html:'SECRET'},{...input,since:'2026-02-30'},{...input,until:'2026-12-10'},{...input,productId:'bad'}])assert.deepEqual(await f.generate(value),{status:'unavailable'});
 for(const value of [{reportId:'bad'},{reportId:report().id,filePath:'C:\\arbitrary.html'}])assert.deepEqual(await f.save(value),{status:'unavailable'});assert.equal(f.calls.length,0);assert.equal(f.exports.length,0);f.dispose();
});
test('logout, identical-token epoch replacement and token changes invalidate saved report proofs',async()=>{
 for(const mode of ['logout','notify','token']){const f=fixture();await f.generate();if(mode==='notify')f.notify();else f.setSession(mode==='logout'?null:{actorId,sessionId,token:'NEW-SECRET',expiresAtMs:now+3600000});assertUnavailable(await f.save());assert.equal(f.exports.length,0);f.dispose();}
});
test('late report generation cannot restore proof after logout and aborts its pending request',async()=>{
 let release,entered;const started=new Promise(resolve=>entered=resolve),wait=new Promise(resolve=>release=resolve);let signal;
 const f=fixture({transport:async(_url,init)=>{signal=init.signal;entered();await wait;return response()}}),pending=f.generate();await started;f.notify();assert.equal(signal.aborted,true);release();assertUnavailable(await pending);assertUnavailable(await f.save());f.dispose();
});
test('new target generation wins and retires an older report proof',async()=>{
 let release,entered;const wait=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve);
 const f=fixture({transport:async(_url,init)=>{const body=JSON.parse(init.body);if(body.productId==='nad-product'){entered();await wait;}return response(report({productId:body.productId}));}});
 const older=f.generate();await started;const newer=await f.generate({...input,productId:'nad-new'});assert.equal(newer.status,'ready');release();assert.deepEqual(await older,{status:'unavailable'});assertUnavailable(await f.save({reportId:report().id}));f.dispose();
});
test('cancelled dialog performs no verification; a saved callback cannot bypass authorization',async()=>{
 const cancelled=fixture({exportReport:async()=>({status:'cancelled'})});await cancelled.generate();assert.deepEqual(await cancelled.save(),{status:'cancelled'});assert.equal(cancelled.calls.length,1);cancelled.dispose();
 const bypass=fixture({exportReport:async()=>({status:'saved'})});await bypass.generate();assertUnavailable(await bypass.save());assert.equal(bypass.calls.length,1);bypass.dispose();
});
test('scope revocation and session changes during the native dialog prevent authorization and concurrent saves',async()=>{
 let release,entered;const wait=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve);let authorized;
 const f=fixture({exportReport:async({authorize})=>{entered();await wait;authorized=await authorize();return {status:authorized?'saved':'unavailable'}}});await f.generate();const pending=f.save();await started;assertUnavailable(await f.save());f.notify();release();assertUnavailable(await pending);assert.equal(authorized,false);assert.equal(f.calls.length,1);f.dispose();
 const revoked=fixture({transport:async(url)=>url.endsWith('-verify')?Response.json({ok:true,scopeValid:true,bindingFingerprint:'b'.repeat(64)}):response()});await revoked.generate();assertUnavailable(await revoked.save());revoked.dispose();
});
test('bridge cleanup removes only registered handlers when installation fails',()=>{
 const handlers=new Map();let subscriptions=0;assert.throws(()=>installPerformanceReportBridge({enabled:true,ipcMain:{handle(channel,handler){if(channel.endsWith(':save'))throw Error('registration failed');handlers.set(channel,handler)},removeHandler:channel=>handlers.delete(channel)},webContents:{},getSession:()=>null,subscribeSession:()=>{subscriptions++;return()=>subscriptions--},transport:async()=>null,exportReport:async()=>null}),/registration failed/);assert.equal(handlers.size,0);assert.equal(subscriptions,0);
});


test('combined export includes only a freshly bound account portfolio and escapes product labels',async()=>{
 const snapshot={status:'ready',actorId,sessionId,connectionId,items:[{productId:'nad-product',name:'<script>other</script>',campaignName:'campaign',groupName:'group',currentBid:200,draft:{minBid:100,maxBid:300,windows:[{day:0,startMinute:0,endMinute:1440,pcRank:2,mobileRank:3,maxBid:300}]},state:null}],unavailableProducts:[],observedAtMs:now};
 let reads=0;const f=fixture({readPortfolio:async(event,target)=>{reads++;assert.deepEqual(target,{connectionId});return snapshot;}});
 assert.equal((await f.generate()).status,'ready');assert.equal((await f.save()).status,'saved');assert.equal(reads,1);assert.match(f.exports[0].html,/자동입찰 운영 현황/);assert.match(f.exports[0].html,/&lt;script&gt;other&lt;\/script&gt;/);assert.equal(f.exports[0].html.includes('<script>other'),false);f.dispose();
 const g=fixture({readPortfolio:async()=>({...snapshot,connectionId:other})});await g.generate();assert.equal((await g.save()).status,'saved');assert.equal(g.exports[0].html.includes('other&lt;'),false);assert.match(g.exports[0].html,/현황을 확인하지 못했습니다/);g.dispose();
});

 test('scheduled preview and HTML use the same six slots, freeze at generate and exclude portfolio',async()=>{
 const {scheduleRecord}=require('./scheduled-report-fixture.cjs');let records=[scheduleRecord()];
 const f=fixture({readScheduleRecords:()=>records,transport:async url=>url.endsWith('-verify')?Response.json({ok:true,scopeValid:true,bindingFingerprint:'a'.repeat(64)}):response(report({mode:'observed'}),'observed'),readPortfolio:()=>{throw Error('must not append other products');}});
 const result=await f.generate({...input,timeScope:'scheduled'});assert.equal(result.status,'ready');assert.deepEqual(result.scheduledSlots.map(s=>s.hour),[12,13,14,15,16,17]);assert.equal(result.total.cost,600);records=[];assert.deepEqual(await f.save({reportId:result.reportId}),{status:'saved'});assert.equal((f.exports[0].html.match(/<tr><td>\d{2}시/g)||[]).length,6);assert.match(f.exports[0].html,/600원/);assert.doesNotMatch(f.exports[0].html,/>18시<|>11시</);f.dispose();
 });
 test('scheduled request without matching records never falls back to all hours or authorizes save',async()=>{
 for(const readScheduleRecords of [undefined,()=>[]]){const f=fixture({readScheduleRecords});const result=await f.generate({...input,timeScope:'scheduled'});assert.equal(result.status,'unavailable');assert.ok(['schedule_unavailable','schedule_not_found'].includes(result.reason));assertUnavailable(await f.save());f.dispose();}
 });
