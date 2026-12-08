'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),net=require('node:net');
const p=require('./chrome-rank-protocol.cjs');
const ORIGIN='chrome-extension://'+p.extensionId+'/';
function parseNativeHostArguments(args){
 if(!Array.isArray(args))return null;let endpointFile=null,origin=null,parent=false;
 for(let i=0;i<args.length;i++){const x=args[i];if(x==='--endpoint-file'&&endpointFile===null){endpointFile=args[++i];continue;}if(x===ORIGIN&&origin===null){origin=x;continue;}if(typeof x==='string'&&/^--parent-window=[0-9]{1,20}$/.test(x)&&!parent){parent=true;continue;}return null;}
 return typeof endpointFile==='string'&&path.isAbsolute(endpointFile)&&origin===ORIGIN?{endpointFile,origin}:null;
}
/** Chrome native messaging relay only. No server credentials, challenge HMAC,
 * arbitrary methods, URLs, file reads or bid writes are accepted from Chrome. */
async function runChromeRankNativeHost({origin,endpointFile,stdin=process.stdin,stdout=process.stdout,connect=net.createConnection,now=Date.now}={}){
 if(origin!==ORIGIN||typeof endpointFile!=='string'||!path.isAbsolute(endpointFile)||typeof connect!=='function')return {ok:false};
 let endpoint;try{const s=await fs.lstat(endpointFile),parent=path.dirname(endpointFile);if(!s.isFile()||s.isSymbolicLink()||s.size>4096||path.resolve(await fs.realpath(parent)).toLowerCase()!==path.resolve(parent).toLowerCase()||path.resolve(await fs.realpath(endpointFile)).toLowerCase()!==path.resolve(endpointFile).toLowerCase())return {ok:false};endpoint=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await fs.readFile(endpointFile)));if(!p.validEndpoint(endpoint)||endpoint.createdAtMs>now()+2000)return {ok:false};}catch{return {ok:false};}
 return new Promise(resolve=>{
  let socket,ready=false,active=null,closed=false,requestTimer=null;const connectionTimer=setTimeout(()=>close(false),3000);
  const close=ok=>{if(closed)return;closed=true;clearTimeout(connectionTimer);clearTimeout(requestTimer);try{socket?.destroy();}catch{}stdin.removeListener('data',chromeDecoder.push);stdin.pause?.();pipeDecoder.close();chromeDecoder.close();resolve({ok});};
  const write=(stream,value)=>{if(closed)return;try{stream.write(p.encodeFrame(value));}catch{close(false);}};
  const pipeDecoder=p.createFrameDecoder({onError:()=>close(false),onMessage:message=>{
   if(!ready){if(!p.validReady(message))return close(false);ready=true;clearTimeout(connectionTimer);write(stdout,message);return;}
   if(!p.validRequest(message)||active)return close(false);active=message;requestTimer=setTimeout(()=>close(false),Math.min(30000,message.timeoutMs+2000));write(stdout,message);
  }});
  const chromeDecoder=p.createFrameDecoder({onError:()=>close(false),onMessage:message=>{if(!ready||!active||!p.validResponse(message,active))return close(false);active=null;clearTimeout(requestTimer);requestTimer=null;write(socket,message);}});
  try{socket=connect(endpoint.pipeName);socket.on('connect',()=>write(socket,{v:1,type:'hello',extensionId:p.extensionId,connectionNonce:endpoint.connectionNonce}));socket.on('data',pipeDecoder.push);socket.on('error',()=>close(false));socket.on('end',()=>close(true));socket.on('close',()=>close(true));stdin.on('data',chromeDecoder.push);stdin.on('end',()=>{chromeDecoder.end();close(true);});stdin.on('error',()=>close(false));stdout.on('error',()=>close(false));stdin.resume?.();}catch{close(false);}
 });
}
if(require.main===module){const args=parseNativeHostArguments(process.argv.slice(2));if(!args)process.exitCode=1;else void runChromeRankNativeHost(args).then(r=>{process.exitCode=r.ok?0:1;},()=>{process.exitCode=1;});}
module.exports={runChromeRankNativeHost,parseNativeHostArguments,allowedOrigin:ORIGIN};
