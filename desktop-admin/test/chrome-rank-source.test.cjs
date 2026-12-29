'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),net=require('node:net'),vm=require('node:vm');
const {PassThrough}=require('node:stream');
const p=require('../chrome-rank-protocol.cjs'),{createChromeRankCollector}=require('../chrome-rank-collector.cjs'),{runChromeRankNativeHost,parseNativeHostArguments,allowedOrigin}=require('../chrome-rank-native-host.cjs');
const extension=path.resolve(__dirname,'../../browser-extension/chrome-rank-source'),NOW=Date.parse('2026-12-05T10:00:00Z');
const event=()=>{const listeners=new Set();return {addListener:fn=>listeners.add(fn),removeListener:fn=>listeners.delete(fn),emit:(...args)=>{for(const fn of [...listeners])fn(...args);}};};
const until=async fn=>{const start=Date.now();while(!fn()){if(Date.now()-start>3000)throw Error('fixture_wait_timeout');await new Promise(r=>setTimeout(r,2));}};
function snapshot(keyword='합성 A'){return {ok:true,status:'observed',sourceContract:'naver_shopping_dom_shp_v1',keyword,device:'PC',surface:'SHOPPING_SEARCH',page:1,observedAtMs:NOW,coverage:'rendered_dom_only',complete:false,searchedThroughRank:1,ads:[{adId:keyword==='합성 A'?'nad-a':'nad-b',rank:1,slotRank:2,shoppingProductId:'123'}]};}
function request(){return {v:1,type:'observe',requestId:crypto.randomUUID(),requestNonce:crypto.randomBytes(32).toString('base64url'),keyword:'합성 A',device:'PC',surface:'SHOPPING_SEARCH',timeoutMs:2000};}
function response(q,result=snapshot(q.keyword)){return {v:1,type:'observation',requestId:q.requestId,requestNonce:q.requestNonce,keyword:q.keyword,device:q.device,surface:q.surface,result};}
async function temporary(t){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'kits-chrome-source-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));return dir;}
function fakeChrome({connectNative,execute,scroll,complete=true,delayedUpdate=false}={}){
 const calls=[],tabs=new Map([[999,{id:999,url:'https://PRIVATE.invalid',status:'complete'}]]),removed=event(),updated=event();let seq=10;
 const chrome={runtime:{id:p.extensionId,connectNative},action:{setBadgeText:async x=>calls.push(['badge',x.text])},tabs:{onRemoved:removed,onUpdated:updated,create:async args=>{calls.push(['create',args]);const tab={id:seq++,url:args.url,status:complete?'complete':'loading'};tabs.set(tab.id,tab);return tab;},get:async id=>{assert.notEqual(id,999,'unrelated tab must never be read');calls.push(['get',id]);const t=tabs.get(id);if(!t)throw Error('missing');return {...t};},update:async(id,args)=>{assert.notEqual(id,999);calls.push(['update',id,args]);const t=tabs.get(id);if(!t)throw Error('missing');if(delayedUpdate){t.pendingUrl=args.url;t.status='loading';updated.emit(id,{status:'loading'});}else{t.url=args.url;t.status='complete';updated.emit(id,{url:args.url});}return {...t};},remove:async id=>{assert.notEqual(id,999);calls.push(['remove',id]);tabs.delete(id);removed.emit(id);}},scripting:{executeScript:async args=>{assert.notEqual(args.target.tabId,999);assert.equal(args.world,'ISOLATED');assert.deepEqual(Object.keys(args.target),['tabId']);if(args.func.name==='advanceShoppingRankViewport'){calls.push(['scroll',args.args[0]]);return [{frameId:0,documentId:'0123456789ABCDEF5A5A5A5AA5A5A5A5',result:scroll?await scroll(args,tabs):{href:tabs.get(args.target.tabId).url,bottom:true}}];}if(args.func.name==='readChromeRankDocumentIdentity')return [{frameId:0,documentId:'0123456789ABCDEF5A5A5A5AA5A5A5A5',result:{href:tabs.get(args.target.tabId).url}}];calls.push(['execute',args.target.tabId,args.args[0].expectedKeyword]);if(execute)return (await execute(args,tabs)).map(x=>({documentId:'0123456789ABCDEF5A5A5A5AA5A5A5A5',...x}));const keyword=args.args[0].expectedKeyword,a=snapshot(keyword).ads[0],attrs={'data-shp-contents-id':a.adId,'data-shp-contents-type':'SA_prod','data-shp-contents-grp':'ad','data-shp-inventory':'lst*A','data-shp-contents-rank':String(a.slotRank),'data-shp-contents-dtl':JSON.stringify([{key:'nv_mid',value:a.shoppingProductId},{key:'ad_expose_order',value:String(a.rank)}])};const node={getAttribute:k=>attrs[k]??null,getBoundingClientRect:()=>({width:100,height:100})};return [{frameId:0,documentId:'0123456789ABCDEF5A5A5A5AA5A5A5A5',result:vm.runInNewContext('('+args.func.toString()+')('+JSON.stringify(args.args[0])+')',{URL,Date,location:{href:tabs.get(args.target.tabId).url},navigator:{userAgent:'Chrome Windows'},document:{body:{innerText:'합성 상품 목록'},querySelectorAll:()=>[node]}})}];}}};return {chrome,calls,tabs,removed,updated};
}

test('previously requested native connection reconnects after app pipe loss, without opening a tab',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href);
 const ports=[],timers=new Map();let sequence=0;
 const f=fakeChrome({connectNative:()=>{const p={onMessage:event(),onDisconnect:event(),disconnect(){this.onDisconnect.emit();}};ports.push(p);return p;}});
 const c=createChromeRankSourceController({chrome:f.chrome,setTimer:(fn,delay)=>{timers.set(++sequence,{fn,delay});return sequence;},clearTimer:id=>timers.delete(id)});
 assert.equal(ports.length,0);c.start();ports[0].onMessage.emit({v:1,type:'ready'});ports[0].onDisconnect.emit();await new Promise(setImmediate);
 assert.equal(c.status().ready,false);assert.equal(timers.size,1);const retry=[...timers.values()][0];timers.clear();retry.fn();assert.equal(ports.length,2);ports[1].onMessage.emit({v:1,type:'ready'});assert.equal(c.status().ready,true);
 assert.equal(f.calls.some(x=>x[0]==='create'),false);await c.dispose();assert.equal(timers.size,0);
});

test('explicit stop while reconnect is pending cancels connection intent and late callbacks',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href);
 const ports=[],timers=new Map();let sequence=0;
 const f=fakeChrome({connectNative:()=>{const p={onMessage:event(),onDisconnect:event(),disconnect(){this.onDisconnect.emit();}};ports.push(p);return p;}});
 const c=createChromeRankSourceController({chrome:f.chrome,setTimer:fn=>{timers.set(++sequence,fn);return sequence;},clearTimer:id=>timers.delete(id)});
 c.start();ports[0].onDisconnect.emit();await new Promise(setImmediate);const callback=[...timers.values()][0];await c.toggle();assert.equal(timers.size,0);callback();assert.equal(ports.length,1);assert.equal(c.status().active,false);await c.dispose();
});

test('known PMax cards do not block nad material detection or fabricate contiguous coverage',async()=>{
 const {collectShoppingAdRankDocument:reader}=await import(require('node:url').pathToFileURL(path.join(extension,'ad-rank-page.mjs')).href);
 const card=(id,rank,inventory='lst*A')=>({getBoundingClientRect:()=>({width:100,height:20}),getAttribute:k=>({'data-shp-contents-id':id,'data-shp-contents-type':'SA_prod','data-shp-contents-grp':'ad','data-shp-inventory':inventory,'data-shp-contents-rank':String(rank+1),'data-shp-contents-dtl':JSON.stringify([{key:'nv_mid',value:String(100+rank)},{key:'ad_expose_order',value:String(rank)}])}[k]??null)});
 let nodes=[card('pmax-123',1),card('nad-owned-target',8)];const context={URL,Date,navigator:{userAgent:'Chrome Windows'},location:{href:'https://search.shopping.naver.com/search/all?query=fixture'},document:{body:{innerText:'fixture'},querySelectorAll:()=>nodes}};
 const run=()=>vm.runInNewContext('('+reader.toString()+')({expectedKeyword:"fixture"})',context);
 const good=run();assert.equal(good.ok,true);assert.equal(good.ads.length,1);assert.equal(good.ads[0].rank,8);assert.equal(good.ads[0].adId,'nad-owned-target');assert.equal(good.searchedThroughRank,0);
 nodes=[card('pmax-invalid',1),card('nad-owned-target',8)];assert.equal(run().reason,'inconsistent_ad_markers');
 nodes=[card('nad-first',1,'img*A'),card('pmax-123',2,'img*A'),card('nad-owned-target',3,'img*A')];
 const grid=run();assert.equal(grid.ok,true);assert.equal(grid.searchedThroughRank,1);
 assert.equal(JSON.stringify(grid.ads.map(row=>[row.adId,row.rank])),JSON.stringify([['nad-first',1],['nad-owned-target',3]]));
 nodes=[card('nad-first',1,'other*A')];assert.equal(run().reason,'inconsistent_ad_markers');
 nodes=[card('bad-id',1,'img*A')];assert.equal(run().reason,'inconsistent_ad_markers');
 nodes=[card('nad-first',0,'img*A')];assert.equal(run().reason,'invalid_ad_metadata');
 nodes=[card('nad-first',1,'img*A'),card('nad-duplicate',1,'img*A')];assert.equal(run().reason,'conflicting_ad_rank');
});

test('scrolling accumulates lazy lower ads even when earlier cards leave the rendered DOM',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href);
 const messages=event(),disconnects=event(),sent=[];let depth=0,time=NOW;
 const port={onMessage:messages,onDisconnect:disconnects,postMessage:x=>sent.push(x),disconnect(){disconnects.emit();}};
 const f=fakeChrome({connectNative:()=>port,scroll:async(args,tabs)=>{if(args.args[0].reset)depth=0;else depth++;return {href:tabs.get(10).url,bottom:depth>=3};},execute:async()=>[{frameId:0,result:{...snapshot(),ads:Array.from({length:4},(_,i)=>{const rank=Math.min(depth,2)*4+i+1;return {adId:'nad-deep-'+rank,rank,slotRank:rank+1,shoppingProductId:String(100+rank)};})}}]});
 const c=createChromeRankSourceController({chrome:f.chrome,now:()=>time,sleep:async ms=>{time+=ms;}});c.start();messages.emit({v:1,type:'ready'});messages.emit({...request(),timeoutMs:25000});await until(()=>sent.length===1);
 assert.equal(sent[0].result.searchedThroughRank,12);assert.equal(sent[0].result.ads.length,12);assert.equal(sent[0].result.complete,false);assert.equal(f.tabs.has(999),true);assert.equal(f.calls.filter(x=>x[0]==='create').length,1);await c.dispose();
});

test('deep traversal stops after a bounded number of scrolls and never claims missing intermediate ranks',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href);
 const messages=event(),disconnects=event(),sent=[];let depth=0;
 const port={onMessage:messages,onDisconnect:disconnects,postMessage:x=>sent.push(x),disconnect(){disconnects.emit();}};
 const f=fakeChrome({connectNative:()=>port,scroll:async(args,tabs)=>{if(!args.args[0].reset)depth++;return {href:tabs.get(10).url,bottom:false};},execute:async()=>[{frameId:0,result:{...snapshot(),ads:[{adId:'nad-depth-'+depth,rank:depth===0?1:depth+2,slotRank:depth+1,shoppingProductId:String(100+depth)}]}}]});
 const c=createChromeRankSourceController({chrome:f.chrome,now:()=>NOW,sleep:async()=>{}});c.start();messages.emit({v:1,type:'ready'});messages.emit({...request(),timeoutMs:25000});await until(()=>sent.length===1);
 assert.equal(depth,24);assert.equal(sent[0].result.searchedThroughRank,1);assert.equal(sent[0].result.ads.length,25);assert.equal(sent[0].result.complete,false);await c.dispose();
});

test('temporary page bottom followed by delayed additional cards does not end traversal early',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href);
 const messages=event(),disconnects=event(),sent=[];let depth=0,time=NOW;const waits=[];
 const port={onMessage:messages,onDisconnect:disconnects,postMessage:x=>sent.push(x),disconnect(){disconnects.emit();}};
 const f=fakeChrome({connectNative:()=>port,scroll:async(args,tabs)=>{if(!args.args[0].reset)depth++;return {href:tabs.get(10).url,bottom:depth<=2||depth>=5};},execute:async()=>[{frameId:0,result:{...snapshot(),ads:[{adId:'nad-batch-'+depth,rank:depth+1,slotRank:depth+1,shoppingProductId:String(100+depth)}]}}]});
 const c=createChromeRankSourceController({chrome:f.chrome,now:()=>time,sleep:async ms=>{waits.push(ms);time+=ms;}});c.start();messages.emit({v:1,type:'ready'});messages.emit({...request(),timeoutMs:25000});await until(()=>sent.length===1);
 assert.equal(sent[0].result.ok,true);assert.ok(sent[0].result.ads.some(a=>a.rank>4));assert.equal(depth,7);assert.ok(waits.filter(ms=>ms===1000).length>=4);await c.dispose();
});

test('restriction discovered lower on the page invalidates accumulated absence without bypass or renavigation',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href);
 const messages=event(),disconnects=event(),sent=[];let depth=0;
 const port={onMessage:messages,onDisconnect:disconnects,postMessage:x=>sent.push(x),disconnect(){disconnects.emit();}};
 const f=fakeChrome({connectNative:()=>port,scroll:async(args,tabs)=>{if(!args.args[0].reset)depth++;return {href:tabs.get(10).url,bottom:false};},execute:async()=>[{frameId:0,result:depth?{ok:false,status:'unavailable',reason:'access_restricted'}:snapshot()}]});
 const c=createChromeRankSourceController({chrome:f.chrome,now:()=>NOW,sleep:async()=>{}});c.start();messages.emit({v:1,type:'ready'});messages.emit(request());await until(()=>sent.length===1);
 assert.equal(sent[0].result.reason,'access_restricted');assert.equal(depth,1);assert.equal(f.calls.filter(x=>x[0]==='create').length,1);assert.equal(f.calls.filter(x=>x[0]==='update').length,0);await c.dispose();
});

test('manifest pins exact identity and shopping host with scoped recovery storage/alarms; reader matches audited source',async()=>{
 const m=JSON.parse(await fs.readFile(path.join(extension,'manifest.json'),'utf8')),bytes=Buffer.from(m.key,'base64'),id=crypto.createHash('sha256').update(bytes).digest('hex').slice(0,32).replace(/[0-9a-f]/g,c=>String.fromCharCode(97+parseInt(c,16)));assert.equal(id,p.extensionId);assert.deepEqual(m.permissions,['scripting','nativeMessaging','storage','alarms']);assert.deepEqual(m.host_permissions,['https://search.shopping.naver.com/*']);assert.equal(m.content_scripts,undefined);assert.equal(m.externally_connectable,undefined);assert.equal(await fs.readFile(path.join(extension,'ad-rank-page.mjs'),'utf8'),await fs.readFile(path.resolve(extension,'../shopping-capture/ad-rank-page.mjs'),'utf8'));
});
test('bounded little-endian framing handles split messages and rejects oversized, invalid UTF8 or incomplete input',()=>{
 let messages=[],errors=0;const d=p.createFrameDecoder({onMessage:x=>messages.push(x),onError:()=>errors++}),frame=p.encodeFrame({v:1,type:'ready'});for(const b of frame)d.push(Buffer.from([b]));assert.deepEqual(messages,[{v:1,type:'ready'}]);d.push(Buffer.concat([frame,frame]));assert.equal(messages.length,3);const bad=Buffer.alloc(4);bad.writeUInt32LE(p.MAX_FRAME_BYTES+1);d.push(bad);assert.equal(errors,1);d.push(frame);assert.equal(messages.length,3);assert.throws(()=>p.encodeFrame({html:'X'.repeat(p.MAX_FRAME_BYTES)}));
 for(const bytes of [Buffer.from([1,0,0,0,255]),Buffer.from([2,0,0,0,123])]){let fail=0;const q=p.createFrameDecoder({onMessage(){throw Error('must not parse');},onError:()=>fail++});q.push(bytes);q.end();assert.equal(fail,1);}
});
test('native entry accepts only pinned caller and explicit absolute endpoint; invalid caller never connects',async t=>{
 const file=path.join(await temporary(t),'endpoint.json');assert.deepEqual(parseNativeHostArguments(['--endpoint-file',file,allowedOrigin,'--parent-window=0']),{endpointFile:file,origin:allowedOrigin});for(const args of [['--endpoint-file',file,'chrome-extension://foreign/'],['--endpoint-file','relative',allowedOrigin],['--endpoint-file',file,allowedOrigin,'--arbitrary'],['--endpoint-file',file,allowedOrigin,allowedOrigin]])assert.equal(parseNativeHostArguments(args),null);let calls=0;assert.deepEqual(await runChromeRankNativeHost({origin:'chrome-extension://foreign/',endpointFile:file,connect:()=>calls++}),{ok:false});assert.equal(calls,0);
});
test('explicit extension action is required and a forged extension identity cannot start or touch any tab',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href);let connects=0;const f=fakeChrome({connectNative:()=>{connects++;throw Error('fixture');}}),c=createChromeRankSourceController({sleep:async()=>{},chrome:f.chrome});assert.equal(connects,0);assert.equal(f.calls.length,0);f.chrome.runtime.id='foreign';assert.equal(c.start(),false);assert.equal(connects,0);await c.dispose();assert.equal(f.calls.some(x=>x[0]==='create'),false);
});

test('real private named pipe and native framing carry two serial DOM observations, never unrelated tabs or credentials',{skip:process.platform!=='win32'},async t=>{
 const folder=await temporary(t),endpointFile=path.join(folder,'endpoint.json'),collector=createChromeRankCollector({enabled:true,endpointFile,now:()=>NOW});t.after(()=>collector.dispose());assert.equal(await collector.ready,true);const stdin=new PassThrough(),stdout=new PassThrough(),onMessage=event(),onDisconnect=event();let nativeTask,closed=false;const port={onMessage,onDisconnect,postMessage:value=>stdin.write(p.encodeFrame(value)),disconnect(){if(closed)return;closed=true;stdin.end();onDisconnect.emit();}};const decoder=p.createFrameDecoder({onMessage:value=>onMessage.emit(value),onError:()=>port.disconnect()});stdout.on('data',decoder.push);
 const f=fakeChrome({connectNative:name=>{assert.equal(name,p.nativeHostName);nativeTask=runChromeRankNativeHost({origin:allowedOrigin,endpointFile,stdin,stdout,now:()=>NOW}).then(()=>port.disconnect());return port;}}),{createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href),c=createChromeRankSourceController({sleep:async()=>{},chrome:f.chrome,now:()=>NOW});t.after(()=>c.dispose());assert.equal(c.start(),true);await until(()=>collector.status().connected&&c.status().ready);
 for(const keyword of ['합성 A','합성 B']){const result=await collector.observe({keyword,device:'PC',surface:'SHOPPING_SEARCH'});assert.equal(result.ok,true);assert.equal(result.keyword,keyword);assert.equal(result.ads[0].adId,keyword==='합성 A'?'nad-a':'nad-b');assert.equal(result.observedAtMs,NOW);assert.equal(collector.ownsSnapshot(result),true);assert.equal(collector.ownsSnapshot(structuredClone(result)),false);assert.equal(Object.isFrozen(result.ads),true);}
 assert.equal(f.calls.filter(x=>x[0]==='create').length,1);assert.equal(f.calls.filter(x=>x[0]==='update').length,1);assert.equal(f.tabs.get(999).url,'https://PRIVATE.invalid');assert.equal(JSON.stringify(f.calls).includes('authorization'),false);await c.stop();await nativeTask;await until(()=>!collector.status().connected);assert.equal(f.tabs.has(10),false);assert.equal(f.tabs.has(999),true);
});

test('wrong pipe nonce, unsolicited response and out-of-order request context never mint receipts',{skip:process.platform!=='win32'},async t=>{
 const file=path.join(await temporary(t),'endpoint.json'),collector=createChromeRankCollector({enabled:true,endpointFile:file,now:()=>NOW});t.after(()=>collector.dispose());assert.equal(await collector.ready,true);const endpoint=JSON.parse(await fs.readFile(file,'utf8'));
 const bad=net.createConnection(endpoint.pipeName);await new Promise(r=>bad.once('connect',r));bad.write(p.encodeFrame({v:1,type:'hello',extensionId:p.extensionId,connectionNonce:crypto.randomBytes(32).toString('base64url')}));await new Promise(r=>bad.once('close',r));assert.equal(collector.status().connected,false);
 const peer=net.createConnection(endpoint.pipeName);let q;const decoder=p.createFrameDecoder({onMessage:value=>{if(value.type==='observe'){q=value;peer.write(p.encodeFrame(response({...value,requestId:crypto.randomUUID()})));}},onError:()=>peer.destroy()});peer.on('data',decoder.push);await new Promise(r=>peer.once('connect',r));peer.write(p.encodeFrame({v:1,type:'hello',extensionId:p.extensionId,connectionNonce:endpoint.connectionNonce}));await until(()=>collector.status().connected);const result=await collector.observe({keyword:'합성 A',device:'PC',surface:'SHOPPING_SEARCH'});assert.equal(q.keyword,'합성 A');assert.equal(result.reason,'invalid_snapshot');assert.equal(collector.ownsSnapshot(result),false);peer.destroy();
});

test('closing only the managed tab fences late results and disconnects without touching another tab',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href),messages=event(),disconnects=event(),sent=[];let release;const held=new Promise(r=>release=r),port={onMessage:messages,onDisconnect:disconnects,postMessage:x=>sent.push(x),disconnect(){disconnects.emit();}};const f=fakeChrome({connectNative:()=>port,execute:async()=>{await held;return [{frameId:0,result:snapshot()}];}}),c=createChromeRankSourceController({sleep:async()=>{},chrome:f.chrome,now:()=>NOW});c.start();messages.emit({v:1,type:'ready'});messages.emit(request());await until(()=>f.calls.some(x=>x[0]==='execute'));f.tabs.delete(10);f.removed.emit(10);release();await new Promise(r=>setImmediate(r));assert.equal(sent.length,0);assert.equal(c.status().active,false);assert.equal(f.tabs.has(999),true);await c.dispose();
});

test('DOM-only readiness may repeat without another navigation, while access restriction is returned immediately',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href);for(const restricted of [true,false]){const messages=event(),disconnects=event(),sent=[];let count=0,time=NOW;const port={onMessage:messages,onDisconnect:disconnects,postMessage:x=>sent.push(x),disconnect(){disconnects.emit();}};const f=fakeChrome({connectNative:()=>port,execute:async()=>[{frameId:0,result:restricted?{ok:false,status:'unavailable',reason:'access_restricted'}:++count<3?{ok:false,status:'unavailable',reason:'no_verified_ad_markers'}:snapshot()}]}),c=createChromeRankSourceController({sleep:async()=>{},chrome:f.chrome,now:()=>time,sleep:async ms=>{time+=ms;}});c.start();messages.emit({v:1,type:'ready'});messages.emit(request());await until(()=>sent.length===1);assert.equal(sent[0].result.ok,!restricted);assert.equal(f.calls.filter(x=>x[0]==='create').length,1);assert.equal(f.calls.filter(x=>x[0]==='update').length,0);assert.equal(f.calls.filter(x=>x[0]==='execute').length,restricted?1:4);await c.dispose();}
});

test('loading a second keyword may retain the previous URL until the exact target pending URL commits',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href),messages=event(),disconnects=event(),sent=[];let time=NOW,waits=0;const port={onMessage:messages,onDisconnect:disconnects,postMessage:x=>sent.push(x),disconnect(){disconnects.emit();}},f=fakeChrome({connectNative:()=>port,delayedUpdate:true}),c=createChromeRankSourceController({sleep:async()=>{},chrome:f.chrome,now:()=>time,sleep:async ms=>{time+=ms;const tab=f.tabs.get(10);if(!tab.pendingUrl)return;waits++;assert.equal(new URL(tab.url).searchParams.get('query'),'합성 A');assert.equal(new URL(tab.pendingUrl).searchParams.get('query'),'합성 B');tab.url=tab.pendingUrl;delete tab.pendingUrl;tab.status='complete';f.updated.emit(10,{status:'complete',url:tab.url});}});c.start();messages.emit({v:1,type:'ready'});messages.emit(request());await until(()=>sent.length===1);messages.emit({...request(),keyword:'합성 B'});await until(()=>sent.length===2);assert.equal(waits,1);assert.equal(sent[1].result.keyword,'합성 B');assert.equal(sent[1].result.ads[0].adId,'nad-b');assert.equal(c.status().ready,true);await c.dispose();
});

test('same-URL document navigation or conflicting injected document identities never return an observed result',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href);for(const mode of ['navigation','document']){const messages=event(),disconnects=event(),sent=[];let f;const port={onMessage:messages,onDisconnect:disconnects,postMessage:x=>sent.push(x),disconnect(){disconnects.emit();}};f=fakeChrome({connectNative:()=>port,execute:async args=>{if(mode==='navigation')f.updated.emit(args.target.tabId,{status:'loading'});return [{frameId:0,documentId:mode==='document'?'FFFFFFFFFFFFFFFDFFFFFFFFFFFFFFFE':'0123456789ABCDEF5A5A5A5AA5A5A5A5',result:snapshot()}];}});const c=createChromeRankSourceController({sleep:async()=>{},chrome:f.chrome,now:()=>NOW});c.start();messages.emit({v:1,type:'ready'});messages.emit(request());await until(()=>sent.length===1);assert.equal(sent[0].result.reason,'navigation_blocked');assert.equal(sent[0].result.ok,false);await c.dispose();}
});

test('more than a thousand sequential captures keep a bounded replay cache without stopping the source',{timeout:15000},async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href),messages=event(),disconnects=event(),sent=[];const port={onMessage:messages,onDisconnect:disconnects,postMessage:x=>sent.push(x),disconnect(){disconnects.emit();}},f=fakeChrome({connectNative:()=>port,execute:async()=>[{frameId:0,result:snapshot()}]}),c=createChromeRankSourceController({sleep:async()=>{},chrome:f.chrome,now:()=>NOW});c.start();messages.emit({v:1,type:'ready'});for(let n=0;n<1005;n++){messages.emit(request());await new Promise(r=>setImmediate(r));assert.equal(sent.length,n+1);}assert.equal(c.status().active,true);assert.equal(c.status().ready,true);assert.equal(sent.at(-1).result.ok,true);assert.equal(f.calls.filter(x=>x[0]==='create').length,1);assert.equal(f.calls.filter(x=>x[0]==='update').length,1004);assert.equal(f.tabs.has(999),true);await c.dispose();
});

test('native unknown closure and main timeout issue no receipt and never retry navigation',{skip:process.platform!=='win32'},async t=>{
 const file=path.join(await temporary(t),'endpoint.json'),collector=createChromeRankCollector({enabled:true,endpointFile:file,now:()=>NOW,timeoutMs:40});t.after(()=>collector.dispose());assert.equal(await collector.ready,true);const endpoint=JSON.parse(await fs.readFile(file,'utf8')),peer=net.createConnection(endpoint.pipeName);const decoder=p.createFrameDecoder({onMessage:()=>{},onError:()=>peer.destroy()});peer.on('data',decoder.push);await new Promise(r=>peer.once('connect',r));peer.write(p.encodeFrame({v:1,type:'hello',extensionId:p.extensionId,connectionNonce:endpoint.connectionNonce}));await until(()=>collector.status().connected);const first=collector.observe({keyword:'합성 A',device:'PC',surface:'SHOPPING_SEARCH'});assert.equal((await collector.observe({keyword:'합성 B',device:'PC',surface:'SHOPPING_SEARCH'})).reason,'busy');assert.equal((await first).reason,'timeout');assert.equal((await collector.observe({keyword:'합성 A',device:'PC',surface:'SHOPPING_SEARCH'})).reason,'collector_unavailable');peer.destroy();assert.equal(collector.ownsSnapshot(snapshot()),false);
});

test('response validation rejects reused or cross-keyword context, added HTML and renderer-like fake data',()=>{
 const q=request(),good=response(q);assert.equal(p.validResponse(good,q),true);for(const patch of [{requestNonce:crypto.randomBytes(32).toString('base64url')},{keyword:'다른 업체 키워드'},{device:'MOBILE'},{capture:{}},{result:{...good.result,html:'PRIVATE'}},{result:{ok:false,status:'unavailable',reason:'private_token'}}])assert.equal(p.validResponse({...good,...patch},q),false);
});

test('actual Node native-host entry exchanges only framed stdout with the current private pipe',{skip:process.platform!=='win32',timeout:6000},async t=>{
 const endpointFile=path.join(await temporary(t),'endpoint.json'),collector=createChromeRankCollector({enabled:true,endpointFile,now:()=>Date.now()});t.after(()=>collector.dispose());assert.equal(await collector.ready,true);const child=require('node:child_process').spawn(process.execPath,[path.resolve(__dirname,'../chrome-rank-native-host.cjs'),'--endpoint-file',endpointFile,allowedOrigin,'--parent-window=0'],{windowsHide:true,stdio:['pipe','pipe','pipe']});t.after(()=>child.kill());let stderr='',ready=false;child.stderr.on('data',b=>stderr+=b);const decoder=p.createFrameDecoder({onError:()=>{throw Error('stdout_not_framed');},onMessage:message=>{if(p.validReady(message))ready=true;else{assert.equal(p.validRequest(message),true);child.stdin.write(p.encodeFrame(response(message)));}}});child.stdout.on('data',decoder.push);await until(()=>ready&&collector.status().connected);const result=await collector.observe({keyword:'합성 A',device:'PC',surface:'SHOPPING_SEARCH'});assert.equal(result.ok,true);assert.equal(collector.ownsSnapshot(result),true);collector.dispose();await new Promise(resolve=>child.once('exit',resolve));assert.equal(stderr,'');
});

test('missing precreated private endpoint parent fails closed, and dispose fences a pending observation',{skip:process.platform!=='win32'},async t=>{
 const folder=await temporary(t),missing=createChromeRankCollector({enabled:true,endpointFile:path.join(folder,'missing','endpoint.json')});assert.equal(await missing.ready,false);assert.equal((await missing.observe({keyword:'합성 A',device:'PC',surface:'SHOPPING_SEARCH'})).reason,'collector_unavailable');missing.dispose();assert.equal(await fs.stat(path.join(folder,'missing')).then(()=>true,()=>false),false);
 const endpointFile=path.join(folder,'endpoint.json'),collector=createChromeRankCollector({enabled:true,endpointFile,now:()=>NOW});t.after(()=>collector.dispose());assert.equal(await collector.ready,true);const endpoint=JSON.parse(await fs.readFile(endpointFile,'utf8')),peer=net.createConnection(endpoint.pipeName);peer.on('data',()=>{});await new Promise(r=>peer.once('connect',r));peer.write(p.encodeFrame({v:1,type:'hello',extensionId:p.extensionId,connectionNonce:endpoint.connectionNonce}));await until(()=>collector.status().connected);const pending=collector.observe({keyword:'합성 A',device:'PC',surface:'SHOPPING_SEARCH'});await until(()=>collector.status().busy);collector.dispose();assert.equal((await pending).reason,'disposed');peer.destroy();assert.equal(collector.ownsSnapshot(snapshot()),false);
});

test('explicit reconnect may collect before a late old script finishes, without publishing the old request',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href),ports=[],sent=[];let release,first=true;const held=new Promise(r=>release=r),f=fakeChrome({connectNative:()=>{const onMessage=event(),onDisconnect=event(),p={onMessage,onDisconnect,postMessage:x=>sent.push(x),disconnect(){onDisconnect.emit();}};ports.push(p);return p;},execute:async args=>{if(first){first=false;await held;}return [{frameId:0,result:snapshot(args.args[0].expectedKeyword)}];}}),c=createChromeRankSourceController({sleep:async()=>{},chrome:f.chrome,now:()=>NOW});c.start();ports[0].onMessage.emit({v:1,type:'ready'});ports[0].onMessage.emit(request());await until(()=>f.calls.some(x=>x[0]==='execute'));await c.stop();assert.equal(c.status().pending,false);assert.equal(c.start(),true);ports[1].onMessage.emit({v:1,type:'ready'});const next={...request(),keyword:'합성 B'};ports[1].onMessage.emit(next);await until(()=>sent.length===1);assert.equal(sent[0].requestId,next.requestId);assert.equal(sent[0].result.keyword,'합성 B');release();await new Promise(r=>setImmediate(r));assert.equal(sent.length,1);assert.equal(c.status().active,true);await c.dispose();
});

test('real Chromium32-uppercase-hex document token succeeds while RFC UUID, zero, missing and malformed document IDs fail closed',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href);
 for(const id of ['0123456789ABCDEF5A5A5A5AA5A5A5A5','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','00000000000000000000000000000000','0123456789abcdef5a5a5a5aa5a5a5a5','0123456789ABCDEF5A5A5A5AA5A5A5A','Z'.repeat(32),undefined]){const messages=event(),disconnects=event(),sent=[],port={onMessage:messages,onDisconnect:disconnects,postMessage:x=>sent.push(x),disconnect(){disconnects.emit();}},f=fakeChrome({connectNative:()=>port,execute:async()=>[{frameId:0,documentId:id,result:snapshot()}]}),c=createChromeRankSourceController({sleep:async()=>{},chrome:f.chrome,now:()=>NOW});c.start();messages.emit({v:1,type:'ready'});messages.emit(request());await until(()=>sent.length===1);assert.equal(sent[0].result.ok,id==='0123456789ABCDEF5A5A5A5AA5A5A5A5');if(id!=='0123456789ABCDEF5A5A5A5AA5A5A5A5')assert.equal(sent[0].result.reason,'invalid_snapshot');await c.dispose();}
});

test('document token format cannot replace a request RFC UUID or weaken current request/context binding',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href),messages=event(),disconnects=event(),sent=[],port={onMessage:messages,onDisconnect:disconnects,postMessage:x=>sent.push(x),disconnect(){disconnects.emit();}},f=fakeChrome({connectNative:()=>port}),c=createChromeRankSourceController({sleep:async()=>{},chrome:f.chrome,now:()=>NOW});c.start();messages.emit({v:1,type:'ready'});messages.emit({...request(),requestId:'0123456789ABCDEF5A5A5A5AA5A5A5A5'});await new Promise(r=>setImmediate(r));assert.equal(c.status().active,false);assert.equal(sent.length,0);assert.equal(f.calls.some(x=>x[0]==='create'),false);await c.dispose();
});

test('native reconnect survives more than twelve losses, caps delay and explicit stop cancels it',async()=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href);
 const ports=[],timers=new Map(),intents=[];let seq=0;
 const f=fakeChrome({connectNative:()=>{const port={onMessage:event(),onDisconnect:event(),disconnect(){this.onDisconnect.emit();}};ports.push(port);return port;}});
 const c=createChromeRankSourceController({chrome:f.chrome,onIntentChange:x=>intents.push(x),setTimer:(fn,delay)=>{timers.set(++seq,{fn,delay});return seq;},clearTimer:id=>timers.delete(id)});
 c.start();
 for(let i=0;i<100;i++){
  ports.at(-1).onDisconnect.emit();await new Promise(setImmediate);
  assert.equal(timers.size,1);const retry=[...timers.values()][0];assert.ok(retry.delay>=2000&&retry.delay<=60000);if(i>=5)assert.equal(retry.delay,60000);
  const count=ports.length;c.start();assert.equal(ports.length,count,'alarm cannot bypass a pending backoff');
  timers.clear();retry.fn();
 }
 assert.equal(ports.length,101);assert.equal(c.status().desired,true);assert.deepEqual(intents,[true]);
 ports.at(-1).onMessage.emit({v:1,type:'ready'});assert.equal(c.status().ready,true);
 await c.stop();assert.deepEqual(intents,[true,false]);assert.equal(timers.size,0);assert.equal(f.calls.some(x=>x[0]==='create'),false);await c.dispose();
});

test('durable enabled preference restores after worker/browser restart; stop survives restart and alarms',async()=>{
 const {installChromeRankBackground,RECONNECT_ALARM,RECONNECT_KEY}=await import(require('node:url').pathToFileURL(path.join(extension,'background.mjs')).href);
 const stored={},alarms=new Map(),clicked=event(),alarm=event(),startup=event(),installed=event(),ports=[];
 const f=fakeChrome({connectNative:()=>{const p={onMessage:event(),onDisconnect:event(),disconnect(){this.onDisconnect.emit();}};ports.push(p);return p;}});
 f.chrome.action.onClicked=clicked;f.chrome.runtime.onStartup=startup;f.chrome.runtime.onInstalled=installed;
 f.chrome.storage={local:{get:async key=>({[key]:stored[key]}),set:async x=>Object.assign(stored,x)}};
 f.chrome.alarms={onAlarm:alarm,get:async key=>alarms.get(key),create:async(key,value)=>alarms.set(key,value),clear:async key=>alarms.delete(key)};
 let b=installChromeRankBackground({chrome:f.chrome});await b.ready;assert.equal(ports.length,0,'fresh install requires explicit connection');
 clicked.emit();await b.settled();assert.equal(ports.length,1);assert.equal(stored[RECONNECT_KEY],true);assert.equal(alarms.get(RECONNECT_ALARM).periodInMinutes,1);
 ports.at(-1).onMessage.emit({v:1,type:'ready'});alarm.emit({name:'foreign'});alarm.emit({name:RECONNECT_ALARM});await b.settled();assert.equal(ports.length,1,'no duplicate connected host');
 await b.dispose();assert.equal(stored[RECONNECT_KEY],true,'worker eviction preserves intent');alarms.clear();
 b=installChromeRankBackground({chrome:f.chrome});await b.ready;await b.settled();assert.equal(ports.length,2);assert.equal(alarms.has(RECONNECT_ALARM),true,'missing alarm recreated');
 ports.at(-1).onMessage.emit({v:1,type:'ready'});startup.emit();installed.emit();await b.settled();assert.equal(ports.length,2);
 clicked.emit();await b.settled();assert.equal(stored[RECONNECT_KEY],false);assert.equal(alarms.has(RECONNECT_ALARM),false);
 alarm.emit({name:RECONNECT_ALARM});await b.settled();assert.equal(ports.length,2,'queued alarm cannot undo a manual stop');await b.dispose();
 b=installChromeRankBackground({chrome:f.chrome});await b.ready;assert.equal(ports.length,2,'manual stop persists across browser restart');assert.equal(f.calls.some(x=>x[0]==='create'),false);await b.dispose();
});

test('actual native pipe reconnects to recreated program endpoint after an extended absence',{skip:process.platform!=='win32'},async t=>{
 const {createChromeRankSourceController}=await import(require('node:url').pathToFileURL(path.join(extension,'source-controller.mjs')).href);
 const folder=await temporary(t),endpointFile=path.join(folder,'endpoint.json'),tasks=[],timers=new Map();let seq=0,collector;
 const f=fakeChrome({connectNative:()=>{
  const stdin=new PassThrough(),stdout=new PassThrough();let closed=false;
  const port={onMessage:event(),onDisconnect:event(),postMessage:x=>stdin.write(p.encodeFrame(x)),disconnect(){if(closed)return;closed=true;stdin.end();this.onDisconnect.emit();}};
  const decoder=p.createFrameDecoder({onMessage:x=>port.onMessage.emit(x),onError:()=>port.disconnect()});stdout.on('data',decoder.push);
  tasks.push(runChromeRankNativeHost({origin:allowedOrigin,endpointFile,stdin,stdout}).finally(()=>port.disconnect()));return port;
 }});
 const c=createChromeRankSourceController({chrome:f.chrome,now:()=>NOW,sleep:async()=>{},setTimer:(fn,delay)=>{timers.set(++seq,{fn,delay});return seq;},clearTimer:id=>timers.delete(id)});
 t.after(async()=>{await c.dispose();collector?.dispose();await Promise.all(tasks);});
 c.start();await until(()=>timers.size===1);
 const retry=()=>{const r=[...timers.values()][0];assert.ok(r);timers.clear();r.fn();};
 // Simulated long downtime spans 20 failed native launches, beyond old cutoff.
 for(let i=0;i<20;i++){retry();await until(()=>timers.size===1);}
 collector=createChromeRankCollector({enabled:true,endpointFile,now:()=>NOW});assert.equal(await collector.ready,true);retry();await until(()=>c.status().ready);
 assert.equal((await collector.observe({keyword:'합성 A',device:'PC',surface:'SHOPPING_SEARCH'})).ok,true);
 collector.dispose();await until(()=>timers.size===1);await until(()=>!require('node:fs').existsSync(endpointFile));
 collector=createChromeRankCollector({enabled:true,endpointFile,now:()=>NOW});assert.equal(await collector.ready,true);retry();await until(()=>c.status().ready);
 assert.equal((await collector.observe({keyword:'합성 A',device:'PC',surface:'SHOPPING_SEARCH'})).ok,true);
 assert.equal(f.tabs.has(999),true);assert.equal(f.calls.filter(x=>x[0]==='create').length,2);
});
