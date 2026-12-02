import path from 'node:path';
import {lstatSync,readFileSync} from 'node:fs';
import https from 'node:https';
import {X509Certificate,createHash} from 'node:crypto';

const failure=()=>Error('supervisor_health_unavailable');
/** Exact loopback-only GET, with a pinned local CA and ordinary chain/hostname
 * verification. It never discovers settings or sends Auth/API credentials.
 * Only a refused loopback connection proves absence; TLS/network/shape errors
 * remain failures, preventing a supervisor from treating uncertainty as free.
 */
export function createLoopbackAdminHealthProbe({origin,certificatePath,certificateSha256,timeoutMs=3000,request=https.request,expectedExecutionEnabled=false}={}){
 let target;try{target=new URL(origin);}catch{throw failure();}
 if(target.origin!==origin||target.protocol!=='https:'||!['localhost','127.0.0.1'].includes(target.hostname)||target.username||target.password||typeof certificatePath!=='string'||!path.isAbsolute(certificatePath)||typeof certificateSha256!=='string'||!/^[a-f0-9]{64}$/.test(certificateSha256)||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000||typeof request!=='function'||typeof expectedExecutionEnabled!=='boolean')throw failure();
 return async({signal}={})=>{
  let ca;
  try{
   const info=lstatSync(certificatePath);if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>32768)throw failure();
   ca=readFileSync(certificatePath,'utf8');if(!/^\s*-----BEGIN CERTIFICATE-----[\sA-Za-z0-9+/=]+-----END CERTIFICATE-----\s*$/.test(ca))throw failure();
   const cert=new X509Certificate(ca);if(createHash('sha256').update(cert.raw).digest('hex')!==certificateSha256||Date.parse(cert.validFrom)>Date.now()||Date.parse(cert.validTo)<=Date.now())throw failure();
  }catch{throw failure();}
  return new Promise((resolve,reject)=>{
   let child,done=false;
   const finish=(error,value)=>{if(done)return;done=true;if(error)reject(failure());else resolve(value);};
   try{
    child=request(new URL('/internal/admin-health',target),{method:'GET',headers:{accept:'application/json'},ca,rejectUnauthorized:true,minVersion:'TLSv1.2',agent:false,signal,
     ...(target.hostname==='localhost'?{lookup:(_host,options,callback)=>options?.all?callback(null,[{address:'127.0.0.1',family:4}]):callback(null,'127.0.0.1',4)}:{})},response=>{
      if(response.statusCode!==200||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(response.headers['content-type']||'')){response.resume();finish(true);return;}
      let body='';response.on('data',chunk=>{if(done)return;body+=chunk.toString('utf8');if(Buffer.byteLength(body)>1024){response.destroy();finish(true);}});
      response.on('error',()=>finish(true));response.on('end',()=>{if(done)return;try{const value=JSON.parse(body);if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==3||value.ok!==true||value.mode!=='configuration_only'||value.executionEnabled!==expectedExecutionEnabled)throw failure();finish(false,{ok:true,mode:'configuration_only',executionEnabled:expectedExecutionEnabled});}catch{finish(true);}});
     });
    child.on('error',error=>error?.code==='ECONNREFUSED'?finish(false,{status:'absent'}):finish(true));
    child.setTimeout(timeoutMs,()=>{child.destroy();finish(true);});child.end();
   }catch{try{child?.destroy();}catch{}finish(true);}
  });
 };
}
