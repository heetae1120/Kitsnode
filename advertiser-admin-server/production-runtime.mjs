// UNDEPLOYED PRODUCTION SCAFFOLD. No environment, DB, route or project changes.
// Mount only behind a trusted TLS reverse proxy. The only listener is loopback.
// It deliberately refuses startup without an injected shared limiter and an
// independently verified, RLS-enforcing DB policy gate. Ads remain disabled
// unless every trusted source/approval dependency is explicitly provided.
import {createServer} from 'node:http';
import {createAdvertiserMembershipService} from './membership.mjs';
import {createMembershipHttp} from './membership-http.mjs';
import {createAdvertiserAdsReader} from './ads-read.mjs';
import {createAdvertiserAdsConnections} from './ads-connections.mjs';
import {createAdsGetHandler,createAdsConnectionsHandler} from './ads-http.mjs';

function httpsUrl(value, {originOnly=false}={}) {
 let u;try{u=new URL(value);}catch{throw new TypeError('invalid_url');}
 if(u.protocol!=='https:'||u.username||u.password||u.hash||u.search|| (originOnly&&u.pathname!=='/'))throw new TypeError('invalid_url');
 return u;
}
export function readProductionConfig(env) {
 if(env.NODE_ENV!=='production'||env.ADMIN_RUNTIME_MODE!=='production')throw TypeError('production_mode_required');
 const authUrl=httpsUrl(env.ADMIN_AUTH_URL,{originOnly:true}).origin;
 const inviteUrl=httpsUrl(env.ADMIN_INVITE_URL);
 const origins=String(env.ADMIN_ALLOWED_ORIGINS??'').split(',').map(s=>s.trim()).filter(Boolean).map(s=>httpsUrl(s,{originOnly:true}).origin);
 if(!origins.length || new Set(origins).size!==origins.length || !origins.includes(inviteUrl.origin))throw TypeError('invalid_origins');
 const key=env.ADMIN_AUTH_PUBLISHABLE_KEY;
 if(typeof key!=='string'||key.length<16||key.length>8192||key.startsWith('sb_secret_'))throw TypeError('invalid_publishable_key');
 if(key.split('.').length===3){try{if(JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString('utf8')).role!=='anon')throw Error();}catch{throw TypeError('invalid_publishable_key');}}
 else if(!key.startsWith('sb_publishable_'))throw TypeError('invalid_publishable_key');
 const port=Number(env.ADMIN_PORT??8787);if(!Number.isInteger(port)||port<1024||port>65535)throw TypeError('invalid_port');
 const adsEnabled=env.ADMIN_ADS_ENABLED==='true';if(env.ADMIN_ADS_ENABLED && !['true','false'].includes(env.ADMIN_ADS_ENABLED))throw TypeError('invalid_ads_config');
 return Object.freeze({authUrl,inviteUrl:inviteUrl.toString(),allowedOrigins:Object.freeze(origins),publishableKey:key,port,adsEnabled});
}
// Callers MUST inject a preconfigured pg pool over certificate-verified TLS, a
// trusted Supabase client bound to config.authUrl, and a cross-instance rate
// limiter. assertPolicyReady must inspect actual role grants/RLS and reject
// unless this deployment's least-privilege DB policies are present and tested.
export async function createProductionRuntime({config,pool,authClient,allowRequest,assertPolicyReady,ads}={}) {
 if(!config||typeof pool?.connect!=='function'||typeof pool?.query!=='function'||typeof authClient?.auth?.getUser!=='function'||typeof allowRequest!=='function'||typeof assertPolicyReady!=='function')throw TypeError('invalid_dependencies');
 if(httpsUrl(authClient.supabaseUrl,{originOnly:true}).origin!==config.authUrl)throw TypeError('auth_origin_mismatch');
 const connection=pool.options??{};
 if(connection.ssl?.rejectUnauthorized!==true || !connection.ssl.ca)throw TypeError('verified_database_tls_required');
 // A broad role bypasses RLS and makes a mistake in query filtering dangerous.
 const role=await pool.query('select current_user as name, r.rolsuper, r.rolbypassrls, s.ssl from pg_roles r join pg_stat_ssl s on s.pid=pg_backend_pid() where r.rolname=current_user');
 if(role.rows?.length!==1 || role.rows[0].rolsuper!==false || role.rows[0].rolbypassrls!==false)throw Error('database_role_too_privileged');
 if(role.rows[0].ssl!==true)throw Error('database_tls_not_active');
 if(await assertPolicyReady({pool,role:role.rows[0].name})!==true)throw Error('database_policies_not_verified');
 const membership=createAdvertiserMembershipService({authClient,pool,inviteBaseUrl:config.inviteUrl});
 const membersHandler=createMembershipHttp({service:membership,allowedOrigins:config.allowedOrigins,allowRequest});
 let connectionsHandler,performanceHandler;
 if(config.adsEnabled){
  if(!ads || typeof ads.resolveFingerprint!=='function'||typeof ads.verifyOperator!=='function'||typeof ads.verifyEvidence!=='function'||typeof ads.verifySession!=='function'||typeof ads.getCompanyAuthorization!=='function'||typeof ads.listConnections!=='function'||typeof ads.getAuthorization!=='function'||typeof ads.readRows!=='function')throw TypeError('ads_dependencies_not_verified');
  // No approval endpoint is mounted: verifier functions must also be integrated
  // into a separately authorized approval surface before real approvals exist.
  const limiter=({request})=>allowRequest(request);
  const opts={allowedOrigins:config.allowedOrigins,allowRequest:limiter};
  connectionsHandler=createAdsConnectionsHandler(createAdvertiserAdsConnections(ads),opts);
  performanceHandler=createAdsGetHandler(createAdvertiserAdsReader(ads),opts);
 }
 const server=createServer(async(incoming,outgoing)=>{
  const finish=(status,code)=>{outgoing.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});outgoing.end(JSON.stringify({ok:false,code}));};
  try{
   const path=incoming.url??'/';if(!path.startsWith('/')||path.startsWith('//')||path.length>4096)return finish(400,'invalid_input');
   const cl=incoming.headers['content-length'];if(cl!==undefined&&(!/^\d+$/.test(cl)||Number(cl)>4096))return finish(413,'invalid_input');
   const parts=[];let size=0;for await(const chunk of incoming){size+=chunk.length;if(size>4096)return finish(413,'invalid_input');parts.push(chunk);}
   const request=new Request(new URL(path,'http://127.0.0.1'),{method:incoming.method,headers:incoming.headers,...(parts.length?{body:Buffer.concat(parts)}:{})});
   const name=new URL(request.url).pathname;
   const selected=name==='/ad-connections'?connectionsHandler:name==='/ad-performance'?performanceHandler:membersHandler;
   if(!selected)return finish(404,'not_found');
   const response=await selected(request);outgoing.writeHead(response.status,Object.fromEntries(response.headers));outgoing.end(Buffer.from(await response.arrayBuffer()));
  }catch{if(!outgoing.headersSent)finish(503,'unavailable');else outgoing.end();}
 });
 return Object.freeze({server,listen(){return new Promise((resolve,reject)=>{server.once('error',reject);server.listen(config.port,'127.0.0.1',()=>{server.off('error',reject);resolve();});});}});
}
