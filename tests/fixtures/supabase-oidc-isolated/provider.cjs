const http=require('node:https'),crypto=require('node:crypto'),fs=require('node:fs');
const {privateKey,publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
const jwk=publicKey.export({format:'jwk'});jwk.kid='synthetic-key';jwk.use='sig';jwk.alg='RS256';
const issuer='https://provider:8443';
const codes=new Map();
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function jwt(payload){const data=enc({alg:'RS256',kid:'synthetic-key',typ:'JWT'})+'.'+enc(payload);return data+'.'+crypto.sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url')}
function json(res,obj,status=200){res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(obj))}
http.createServer({key:fs.readFileSync('/app/key.pem'),cert:fs.readFileSync('/app/cert.pem')},async(req,res)=>{const u=new URL(req.url,issuer);
if(u.pathname==='/.well-known/openid-configuration')return json(res,{issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/token',userinfo_endpoint:issuer+'/userinfo',jwks_uri:issuer+'/jwks',response_types_supported:['code'],subject_types_supported:['public'],id_token_signing_alg_values_supported:['RS256'],scopes_supported:['openid','profile','email']});
if(u.pathname==='/jwks')return json(res,{keys:[jwk]});
if(u.pathname==='/authorize'){const scopes=new Set((u.searchParams.get('scope')||'').split(' '));if(!scopes.has('openid')||!scopes.has('profile')||(process.env.OIDC_SCENARIO==='userinfo_no_email_scope'&&scopes.has('email')))return json(res,{error:'unexpected_scope'},400);const code=crypto.randomUUID();codes.set(code,{nonce:u.searchParams.get('nonce')});const next=new URL(u.searchParams.get('redirect_uri'));next.searchParams.set('code',code);next.searchParams.set('state',u.searchParams.get('state'));res.writeHead(302,{location:next.toString()});return res.end()}
if(u.pathname==='/token'){let body='';for await(const c of req)body+=c;const p=new URLSearchParams(body),entry=codes.get(p.get('code'));if(!entry)return json(res,{error:'invalid_grant'},400);const now=Math.floor(Date.now()/1000);const claims={iss:issuer,sub:'synthetic-naver-subject',aud:'synthetic-client',iat:now,exp:now+3600,nonce:entry.nonce};if(!process.env.OIDC_SCENARIO.startsWith('userinfo_')){claims.email='synthetic-oidc@example.test';claims.email_verified=process.env.OIDC_SCENARIO==='verified';}return json(res,{access_token:'synthetic-access',token_type:'Bearer',expires_in:3600,id_token:jwt(claims)})}
if(u.pathname==='/userinfo'){console.log('userinfo-called');return json(res,{sub:'synthetic-naver-subject',email:'synthetic-oidc@example.test',email_verified:true,name:'Synthetic Name'});}
json(res,{error:'not_found'},404)
}).listen(8443,'0.0.0.0');
