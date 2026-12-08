import {createServer} from 'node:http';
import {createServer as createHttpsServer} from 'node:https';
/** Loopback-only HTTP adapter for an explicit HTTPS reverse proxy. Never
 * starts a listener at import time or trusts a Host header to select a target. */
export function createAutobidNodeServer({handle,publicOrigin,tls,healthEnabled=false,executionEnabled=false,healthCheck=()=>true}={}) {
  let u;try{u=new URL(publicOrigin);}catch{throw TypeError('invalid_configuration');}
  if(typeof handle!=='function'||typeof healthEnabled!=='boolean'||typeof executionEnabled!=='boolean'||typeof healthCheck!=='function'||u.protocol!=='https:'||u.origin!==publicOrigin||u.username||u.password)throw TypeError('invalid_configuration');
  if(tls!==undefined&&(!tls||typeof tls!=='object'||Array.isArray(tls)||Object.keys(tls).length!==2||!Object.hasOwn(tls,'cert')||!Object.hasOwn(tls,'key')||!['cert','key'].every(key=>typeof tls[key]==='string'&&tls[key].length>0)))throw TypeError('invalid_configuration');
  const listener=async(req,res)=>{
    const controller=new AbortController();
    const aborted=()=>controller.abort(),closed=()=>{if(!res.writableEnded)controller.abort();};
    req.once('aborted',aborted);res.once('close',closed);
    const reply=status=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end('{"ok":false}');};
    try {
      if(healthEnabled&&req.method==='GET'&&req.url==='/internal/admin-health'){
        if(req.headers['transfer-encoding']!==undefined||req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'){reply(400);return;}
        if(healthCheck()!==true){reply(503);return;}
        res.writeHead(200,{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'});
        res.end(JSON.stringify({ok:true,mode:'configuration_only',executionEnabled}));return;
      }
      if(!['POST','OPTIONS'].includes(req.method)){reply(405);return;}
      if(typeof req.url!=='string'||!req.url.startsWith('/')||req.url.startsWith('//')){reply(404);return;}
      const bodyLimit=req.url==='/api/autobid-supervision-documents'?4400000:16384;
      let size=0;const chunks=[];
      for await(const chunk of req){size+=chunk.length;if(size>bodyLimit){reply(413);return;}chunks.push(chunk);}
      const headers=new Headers();for(const [key,value] of Object.entries(req.headers))if(typeof value==='string')headers.set(key,value);
      const request=new Request(publicOrigin+req.url,{method:req.method,headers,signal:controller.signal,...(req.method==='POST'?{body:Buffer.concat(chunks)}:{})});
      const response=await handle(request);
      const body=Buffer.from(await response.arrayBuffer());
      res.writeHead(response.status,Object.fromEntries(response.headers));res.end(body);
    }catch{if(!res.headersSent)reply(503);else res.destroy();}
    finally{req.removeListener('aborted',aborted);res.removeListener('close',closed);}
  };
  const server=tls?createHttpsServer({cert:tls.cert,key:tls.key,minVersion:'TLSv1.2'},listener):createServer(listener);
  server.requestTimeout=15000;server.headersTimeout=10000;
  return Object.freeze({
    async listen(port=0){if(!Number.isInteger(port)||port<0||port>65535)throw TypeError('invalid_port');await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{server.removeListener('error',reject);resolve();});});return server.address().port;},
    close:()=>new Promise((resolve,reject)=>{server.close(error=>error?reject(error):resolve());server.closeIdleConnections();}),
  });
}
