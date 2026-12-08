'use strict';
const net=require('node:net'),fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID,randomBytes,timingSafeEqual}=require('node:crypto');
const p=require('./chrome-rank-protocol.cjs');
const {sanitizeShoppingRankSnapshot,shoppingRankFailureReason}=require('./shopping-rank-collector.cjs');
const unavailable=reason=>Object.freeze({ok:false,status:'unavailable',reason});
const whole=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
/** Host-only transport receipts; they prove this reviewed local connection and
 * current one-use request, not immunity to same-user local code tampering. */
function createChromeRankCollector({enabled=false,endpointFile,now=Date.now,timeoutMs=30000,pipeName,createServer=net.createServer}={}){
 if(enabled!==true)return Object.freeze({ready:Promise.resolve(false),observe:async()=>unavailable('disabled'),ownsSnapshot:()=>false,status:()=>({enabled:false,connected:false,busy:false}),dispose(){}});
 if(typeof endpointFile!=='string'||!path.isAbsolute(endpointFile)||typeof now!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000||typeof createServer!=='function'||pipeName!==undefined&&process.env.NODE_ENV!=='test')throw Error('invalid_configuration');
 const endpoint={schemaVersion:1,pipeName:pipeName??'\\\\.\\pipe\\kitsnode-chrome-rank-'+randomUUID(),connectionNonce:randomBytes(32).toString('base64url'),extensionId:p.extensionId,createdAtMs:now()};
 if(!whole(endpoint.createdAtMs)||!pipeName&&!p.validEndpoint(endpoint))throw Error('invalid_configuration');
 const issued=new WeakSet(),sockets=new Set();let server=null,peer=null,pending=null,disposed=false,listening=false,lastClock=-1;
 const clock=()=>{const t=now();if(!whole(t)||t<lastClock)throw Error('clock_unavailable');lastClock=t;return t;};
 const finish=value=>{if(!pending)return;const work=pending;pending=null;clearTimeout(work.timer);work.resolve(value);};
 const disconnect=socket=>{if(peer===socket){peer=null;finish(unavailable('collector_unavailable'));}socket.destroy();};
 const ready=(async()=>{let temporary;try{
  const parent=path.dirname(endpointFile),stat=await fs.lstat(parent);if(!stat.isDirectory()||stat.isSymbolicLink()||path.resolve(await fs.realpath(parent)).toLowerCase()!==path.resolve(parent).toLowerCase())throw Error('unsafe_endpoint_path');
  try{const s=await fs.lstat(endpointFile);if(!s.isFile()||s.isSymbolicLink()||s.size>4096)throw Error('unsafe_endpoint_file');if(!p.validEndpoint(JSON.parse(await fs.readFile(endpointFile,'utf8'))))throw Error('unsafe_endpoint_file');}catch(e){if(e.code!=='ENOENT')throw e;}
  server=createServer(socket=>{if(disposed||peer||sockets.size>=2){socket.destroy();return;}sockets.add(socket);let authenticated=false;const timer=setTimeout(()=>disconnect(socket),2000);timer.unref?.();
   const decoder=p.createFrameDecoder({onError:()=>disconnect(socket),onMessage:value=>{
    if(disposed)return disconnect(socket);
    if(!authenticated){if(peer||!p.validHello(value)||!timingSafeEqual(Buffer.from(value.connectionNonce),Buffer.from(endpoint.connectionNonce)))return disconnect(socket);authenticated=true;clearTimeout(timer);peer=socket;socket.write(p.encodeFrame({v:1,type:'ready'}));return;}
    const work=pending;if(!work||!p.validResponse(value,work.request)){finish(unavailable('invalid_snapshot'));return disconnect(socket);}
    try{const t=clock();if(t<work.startedAtMs||t-work.startedAtMs>timeoutMs)throw Error('timeout');const failure=shoppingRankFailureReason(value.result);if(failure!=='capture_unavailable'){finish(unavailable(failure));return;}const snapshot=sanitizeShoppingRankSnapshot(value.result,work.request.keyword,t);if(!snapshot)throw Error('invalid_snapshot');issued.add(snapshot);finish(snapshot);}catch(error){finish(unavailable(['clock_unavailable','timeout'].includes(error?.message)?error.message:'invalid_snapshot'));}
   }});
   socket.on('data',decoder.push);socket.on('error',()=>disconnect(socket));socket.on('close',()=>{clearTimeout(timer);decoder.close();sockets.delete(socket);if(peer===socket){peer=null;finish(unavailable('collector_unavailable'));}});
  });server.on('error',()=>{listening=false;finish(unavailable('collector_unavailable'));});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(endpoint.pipeName,()=>{server.removeListener('error',reject);resolve();});});server.unref?.();if(disposed)throw Error('disposed');listening=true;
  temporary=endpointFile+'.'+randomUUID()+'.tmp';await fs.writeFile(temporary,JSON.stringify(endpoint)+'\n',{flag:'wx',mode:0o600});if(disposed)throw Error('disposed');await fs.rename(temporary,endpointFile);temporary=null;return true;
 }catch{listening=false;try{server?.close();}catch{}return false;}finally{if(temporary)await fs.unlink(temporary).catch(()=>{});}})();
 async function observe(input){
  if(disposed)return unavailable('disposed');if(!p.exact(input,['keyword','device','surface'])||!p.keyword(input.keyword)||input.device!=='PC'||input.surface!=='SHOPPING_SEARCH')return unavailable('unsupported_context');if(pending)return unavailable('busy');
  if(!await ready||disposed||!peer)return unavailable(disposed?'disposed':'collector_unavailable');let startedAtMs;try{startedAtMs=clock();}catch{return unavailable('clock_unavailable');}
  if(pending)return unavailable('busy');const request={v:1,type:'observe',requestId:randomUUID(),requestNonce:randomBytes(32).toString('base64url'),keyword:input.keyword,device:'PC',surface:'SHOPPING_SEARCH',timeoutMs:Math.min(timeoutMs,25000)};
  return new Promise(resolve=>{pending={request,startedAtMs,resolve,timer:setTimeout(()=>{finish(unavailable('timeout'));if(peer)disconnect(peer);},timeoutMs)};try{peer.write(p.encodeFrame(request));}catch{finish(unavailable('collector_unavailable'));}});
 }
 function dispose(){if(disposed)return;disposed=true;listening=false;finish(unavailable('disposed'));for(const s of sockets)s.destroy();peer=null;try{server?.close();}catch{}void ready.then(async()=>{try{const r=JSON.parse(await fs.readFile(endpointFile,'utf8'));if(r.pipeName===endpoint.pipeName&&r.connectionNonce===endpoint.connectionNonce)await fs.unlink(endpointFile);}catch{}});}
 return Object.freeze({ready,observe,ownsSnapshot:x=>!!x&&typeof x==='object'&&issued.has(x),status:()=>({enabled:true,ready:listening,connected:!!peer,busy:!!pending,collectorId:p.collectorId}),dispose});
}
module.exports={createChromeRankCollector};
