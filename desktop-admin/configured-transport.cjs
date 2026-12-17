'use strict';
const fs=require('node:fs'),path=require('node:path'),https=require('node:https');
const {createHash,X509Certificate}=require('node:crypto'),{Readable}=require('node:stream');
const origin=value=>{let url;try{url=new URL(value)}catch{throw Error('invalid_transport_configuration')}if(url.protocol!=='https:'||url.origin!==value||url.username||url.password)throw Error('invalid_transport_configuration');return url};
/** Local CA trust is scoped to one configured loopback server origin. It never
 * changes OS/default roots or Supabase trust. Hash is SHA256 of certificate DER.
 * No credentials may redirect to an origin outside these two exact endpoints. */
function createConfiguredTransport({serverOrigin,supabaseOrigin,serverCertificatePath,serverCertificateSha256,publicTransport}={}){
 const server=origin(serverOrigin),supabase=origin(supabaseOrigin);
 if(server.origin===supabase.origin||typeof publicTransport!=='function')throw Error('invalid_transport_configuration');
 let ca;
 if(serverCertificatePath!==undefined||serverCertificateSha256!==undefined){
  if(!['localhost','127.0.0.1'].includes(server.hostname)||typeof serverCertificatePath!=='string'||!path.isAbsolute(serverCertificatePath)||typeof serverCertificateSha256!=='string'||!/^[a-f0-9]{64}$/i.test(serverCertificateSha256))throw Error('invalid_transport_configuration');
  try{
   const info=fs.lstatSync(serverCertificatePath);if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>32768)throw Error('invalid_certificate');
   const pem=fs.readFileSync(serverCertificatePath,'utf8');if(!/^\s*-----BEGIN CERTIFICATE-----[\sA-Za-z0-9+/=]+-----END CERTIFICATE-----\s*$/.test(pem))throw Error('invalid_certificate');
   const certificate=new X509Certificate(pem),fingerprint=createHash('sha256').update(certificate.raw).digest('hex');if(fingerprint!==serverCertificateSha256.toLowerCase())throw Error('invalid_certificate');ca=pem;
  }catch{throw Error('invalid_transport_configuration')}
 }
 return async(input,options={})=>{
  let target;try{target=new URL(input)}catch{throw Error('transport_unavailable')}
  if(target.protocol!=='https:'||target.username||target.password||target.hash||![server.origin,supabase.origin].includes(target.origin)||!['GET','POST','OPTIONS'].includes(options.method??'GET'))throw Error('transport_unavailable');
  const bodyLimit=target.origin===server.origin&&target.pathname==='/api/autobid-rank-observations'&&target.search===''&&options.method==='POST'?131072:16384;
  if(options.body!==undefined&&(typeof options.body!=='string'||Buffer.byteLength(options.body,'utf8')>bodyLimit))throw Error('transport_unavailable');
  const headers=new Headers(options.headers);if(['host','cookie','connection','transfer-encoding'].some(key=>headers.has(key)))throw Error('transport_unavailable');
  const init={...options,headers:Object.fromEntries(headers),redirect:'error',credentials:'omit'};
  if(!ca||target.origin!==server.origin)return publicTransport(target.href,init);
  // Interactive catalog/report reads span provider and remote DB checks. No
  // elapsed-time cutoff; an explicit caller cancellation still reaches HTTPS.
  // Preflight performs several authorized DB and provider reads. Match its
  // native bridge's bounded wait instead of cutting it off at the 10s default.
  const timeoutMs=target.search===''&&init.method==='POST'?(['/api/admin/catalog','/api/admin/performance-report'].includes(target.pathname)?null:target.pathname==='/api/autobid-cross-exclusions'?120000:['/api/admin/performance-collection','/api/autobid-profile-preflight'].includes(target.pathname)?60000:['/api/admin/execution-control','/api/admin/performance-report-verify','/api/autobid-profile-execution','/api/autobid-keyword-performance','/api/autobid-campaign-budget','/api/autobid-group-advertising','/api/autobid-campaign-advertising'].includes(target.pathname)?45000:['/api/autobid-product-observation','/api/autobid-target-refresh'].includes(target.pathname)?25000:['/api/autobid-rank-observations','/api/autobid-advertising-profiles'].includes(target.pathname)?15000:10000):10000;
  const boundedSignal=timeoutMs===null?init.signal:init.signal?AbortSignal.any([init.signal,AbortSignal.timeout(timeoutMs)]):AbortSignal.timeout(timeoutMs);
  return new Promise((resolve,reject)=>{
   let request;
   try{
    request=https.request(target,{method:init.method??'GET',headers:init.headers,ca,rejectUnauthorized:true,minVersion:'TLSv1.2',agent:false,
     signal:boundedSignal,...(target.hostname==='localhost'?{lookup:(_host,options,done)=>options?.all?done(null,[{address:'127.0.0.1',family:4}]):done(null,'127.0.0.1',4)}:{})},response=>{
      if(response.statusCode>=300&&response.statusCode<400){response.resume();reject(Error('transport_unavailable'));return;}
      const resultHeaders=new Headers();for(const [key,value]of Object.entries(response.headers))if(Array.isArray(value))value.forEach(item=>resultHeaders.append(key,item));else if(typeof value==='string')resultHeaders.set(key,value);
      try{const empty=[204,205].includes(response.statusCode);if(empty)response.resume();resolve(new Response(empty?null:Readable.toWeb(response),{status:response.statusCode,statusText:response.statusMessage,headers:resultHeaders}))}catch{response.destroy();reject(Error('transport_unavailable'))}
     });
    request.on('error',()=>reject(Error('transport_unavailable')));if(timeoutMs!==null)request.setTimeout(timeoutMs,()=>request.destroy(Error('transport_unavailable')));request.end(init.body);
   }catch{request?.destroy();reject(Error('transport_unavailable'))}
  });
 };
}
module.exports={createConfiguredTransport};
