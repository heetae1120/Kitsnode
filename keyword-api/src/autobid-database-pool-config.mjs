import {lstatSync,readFileSync} from 'node:fs';
import path from 'node:path';
import {createHash,X509Certificate} from 'node:crypto';

/** Build explicit PostgreSQL TLS settings without connecting or changing any
 * global TLS roots. Only an explicitly configured CA file is read. */
export function createAdminDatabasePoolConfig(config,{readOnly=false}={}){
 try{
  if(!config||typeof config.databaseUrl!=='string'||typeof readOnly!=='boolean')throw Error();
  const database=new URL(config.databaseUrl);
  if(!['postgres:','postgresql:'].includes(database.protocol)||!database.hostname)throw Error();
  const local=['localhost','127.0.0.1','[::1]'].includes(database.hostname);
  const modes=database.searchParams.getAll('sslmode');
  if(modes.some(mode=>mode!=='verify-full'))throw Error();
  const caFields=[config.databaseCertificatePath,config.databaseCertificateSha256];
  const explicit=caFields.some(value=>value!==undefined);
  let ca;
  if(explicit){
   if(typeof caFields[0]!=='string'||!path.isAbsolute(caFields[0])||typeof caFields[1]!=='string'||!/^[a-f0-9]{64}$/i.test(caFields[1]))throw Error();
   const info=lstatSync(caFields[0]);if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>32768)throw Error();
   ca=readFileSync(caFields[0],'utf8');
   if(!/^\s*-----BEGIN CERTIFICATE-----[\sA-Za-z0-9+/=]+-----END CERTIFICATE-----\s*$/.test(ca))throw Error();
   const certificate=new X509Certificate(ca),now=Date.now();
   if(certificate.ca!==true||Date.parse(certificate.validFrom)>now||Date.parse(certificate.validTo)<=now||createHash('sha256').update(certificate.raw).digest('hex')!==caFields[1].toLowerCase())throw Error();
  }
  // pg-connection-string replaces config.ssl when these URL parameters exist.
  // Enforce remote verify-full above, then retain one explicit secure object.
  for(const name of ['ssl','sslmode','sslcert','sslkey','sslrootcert','uselibpqcompat'])database.searchParams.delete(name);
  if(readOnly){database.searchParams.delete('options');database.searchParams.delete('application_name');}
  const tlsRequired=!local||explicit||modes.includes('verify-full');
  return {connectionString:database.href,max:readOnly?1:6,connectionTimeoutMillis:5000,
   ssl:tlsRequired?{rejectUnauthorized:true,...(ca?{ca}:{})}:false,
   ...(readOnly?{options:'-c default_transaction_read_only=on',application_name:'kitsnode_admin_readiness'}:{})};
 }catch{throw Error('invalid_database_tls_configuration');}
}
