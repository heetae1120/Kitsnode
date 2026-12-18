// Local development only. Not a production entry point. The database and Auth
// must belong to the same isolated local Supabase stack. Production is planned
// to share Kitsnode Auth while enforcing separate company memberships.
// This test entry point cannot connect to the existing hosted project.
// No secrets, requests, tokens, or bodies are logged.
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import pg from 'pg';
import {createClient} from '@supabase/supabase-js';
import {createAdvertiserMembershipService} from './membership.mjs';
import {createMembershipHttp} from './membership-http.mjs';
const localHost = host => ['localhost','127.0.0.1','[::1]'].includes(host);
const validPort = value => Number.isInteger(value) && value>=1024 && value<=65535;
function localUrl(value, protocols) {
  let url; try {url=new URL(value);} catch {throw new Error('invalid_local_url');}
  if (!localHost(url.hostname) || !protocols.includes(url.protocol)) throw new Error('only_local_services_allowed');
  return url;
}
export function readLocalConfig(env) {
  if (env.NODE_ENV==='production' || env.ADMIN_RUNTIME_MODE!=='local') throw new Error('local_runtime_only');
  const authUrl=localUrl(env.ADMIN_AUTH_URL,['http:','https:']);
  const databaseUrl=localUrl(env.ADMIN_DATABASE_URL,['postgres:','postgresql:']);
  const appOrigin=localUrl(env.ADMIN_ALLOWED_ORIGIN,['http:','https:']);
  const inviteUrl=localUrl(env.ADMIN_INVITE_URL,['http:','https:']);
  if(appOrigin.origin!==inviteUrl.origin || authUrl.username || authUrl.password || authUrl.pathname !== '/' || authUrl.search || authUrl.hash || appOrigin.username || appOrigin.password || inviteUrl.username || inviteUrl.password) throw new Error('invalid_origin_configuration');
  const key=env.ADMIN_AUTH_PUBLISHABLE_KEY;
  if(typeof key!=='string'||key.length<16||key.length>8192||key.startsWith('sb_secret_')) throw new Error('invalid_auth_key');
  // Legacy Supabase JWT keys carry a role; reject secret/service-role keys.
  if(key.split('.').length===3) {
    try {const role=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString('utf8')).role;if(role!=='anon') throw Error();}
    catch {throw new Error('invalid_auth_key');}
  } else if (!key.startsWith('sb_publishable_')) throw new Error('invalid_auth_key');
  const port=Number(env.ADMIN_PORT??'8787'); if(!validPort(port))throw new Error('invalid_port');
  return Object.freeze({authUrl:authUrl.origin,databaseUrl:databaseUrl.toString(),appOrigin:appOrigin.origin,inviteUrl:inviteUrl.toString(),key,port});
}

// Parse untrusted JWT claims only to reject obviously wrong issuers/audiences.
// A matching claim is NEVER proof of identity: the configured admin Auth
// server must still validate the token's signature, expiry and user below.
export function bindAdminAuthIssuer(authClient, adminAuthUrl) {
  if (typeof authClient?.auth?.getUser !== 'function') throw new TypeError('invalid_auth_client');
  const url = new URL(adminAuthUrl);
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) throw new TypeError('invalid_auth_origin');
  const issuer = `${url.origin}/auth/v1`;
  return {auth:{async getUser(token) {
    try {
      if (typeof token !== 'string' || token.length > 8192) throw new Error('invalid_token');
      const parts=token.split('.');
      if (parts.length!==3 || !parts.every(part=>/^[A-Za-z0-9_-]+$/.test(part))) throw new Error('invalid_token');
      const claims=JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8'));
      if (!claims || claims.iss!==issuer || claims.aud!=='authenticated') throw new Error('wrong_issuer_or_audience');
      return await authClient.auth.getUser(token);
    } catch { return {data:{user:null},error:{message:'invalid_token'}}; }
  }}};
}
function localLimiter() {
  const buckets=new Map();
  return async request=>{
    const now=Date.now();
    for(const [k,v] of buckets) if(v.expires<=now) buckets.delete(k);
    const auth=request.headers.get('authorization')??'';
    const key=createHash('sha256').update(auth).digest('hex');
    let b=buckets.get(key);
    if(!b){if(buckets.size>=5000)return false;b={count:0,expires:now+60000};buckets.set(key,b);}
    b.count++;return b.count<=60;
  };
}
export function createLocalRuntime(config) {
  const rawAuthClient=createClient(config.authUrl,config.key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const authClient=bindAdminAuthIssuer(rawAuthClient,config.authUrl);
  const pool=new pg.Pool({connectionString:config.databaseUrl,max:4,connectionTimeoutMillis:3000});
  const service=createAdvertiserMembershipService({authClient,pool,inviteBaseUrl:config.inviteUrl});
  const handler=createMembershipHttp({service,allowedOrigins:[config.appOrigin],allowRequest:localLimiter()});
  const server=createServer(async (incoming,outgoing)=>{
    const finish=(status,code)=>{outgoing.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});outgoing.end(JSON.stringify({ok:false,code}));};
    try {
      const parts=[];let size=0;
      for await (const chunk of incoming){size+=chunk.length;if(size>4096){finish(413,'invalid_input');return;}parts.push(chunk);}
      const path=incoming.url??'/';
      if (!path.startsWith('/')||path.startsWith('//')) {finish(400,'invalid_input');return;}
      const request=new Request(new URL(path,'http://127.0.0.1'),{method:incoming.method,headers:incoming.headers,...(parts.length?{body:Buffer.concat(parts)}:{})});
      const response=await handler(request);
      outgoing.writeHead(response.status,Object.fromEntries(response.headers));outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch {if(!outgoing.headersSent)finish(503,'unavailable');else outgoing.end();}
  });
  return {server,pool};
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const config=readLocalConfig(process.env), {server}=createLocalRuntime(config);
    server.listen(config.port,'127.0.0.1',()=>process.stdout.write(`Advertiser admin local API listening on 127.0.0.1:${config.port}\n`));
  } catch {process.stderr.write('Local configuration invalid. See advertiser-admin-server/README.md.\n');process.exitCode=1;}
}
