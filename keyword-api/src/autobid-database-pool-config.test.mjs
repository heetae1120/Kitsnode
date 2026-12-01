import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import pg from 'pg';
import fixture from '../../desktop-admin/test/local-certificate-fixture.cjs';
import {createAdminDatabasePoolConfig} from './autobid-database-pool-config.mjs';
import {readAdminServerConfig} from '../admin-server.mjs';
const base={databaseUrl:'postgresql://fixture@db.example/fixture'};
const env={KITS_ADMIN_SERVER_ENABLED:'configuration_only',KITS_AUTOBID_DATABASE_URL:base.databaseUrl,KITS_ADMIN_REQUEST_ORIGIN:'https://desktop.invalid',KITS_ADMIN_PUBLIC_ORIGIN:'https://127.0.0.1:8790',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_abcdefghij',KITS_ADMIN_ACTOR_ID:'11111111-1111-4111-8111-111111111111'};
test('database TLS fields are explicit paired absolute path and SHA256 configuration',()=>{
 for(const extra of [{KITS_ADMIN_DATABASE_CA_PATH:path.resolve('missing.pem')},{KITS_ADMIN_DATABASE_CA_SHA256:'a'.repeat(64)},{KITS_ADMIN_DATABASE_CA_PATH:'relative.pem',KITS_ADMIN_DATABASE_CA_SHA256:'a'.repeat(64)},{KITS_ADMIN_DATABASE_CA_PATH:path.resolve('missing.pem'),KITS_ADMIN_DATABASE_CA_SHA256:'bad'}])assert.throws(()=>readAdminServerConfig({...env,...extra}),/invalid_server_configuration/);
 const config=readAdminServerConfig({...env,KITS_ADMIN_DATABASE_CA_PATH:path.resolve('missing.pem'),KITS_ADMIN_DATABASE_CA_SHA256:'a'.repeat(64)});
 assert.equal(config.databaseCertificateSha256,'a'.repeat(64));assert.throws(()=>createAdminDatabasePoolConfig(config),/^Error: invalid_database_tls_configuration$/);
});
test('remote configuration enforces normal certificate and hostname validation without URL SSL replacement',()=>{
 for(const mode of ['disable','require','prefer','no-verify','verify-ca'])assert.throws(()=>createAdminDatabasePoolConfig({databaseUrl:base.databaseUrl+'?sslmode='+mode}),/invalid_database_tls_configuration/);
 assert.throws(()=>createAdminDatabasePoolConfig({databaseUrl:base.databaseUrl+'?sslmode=verify-full&sslmode=disable'}),/invalid_database_tls_configuration/);
 const options=createAdminDatabasePoolConfig({databaseUrl:base.databaseUrl+'?sslmode=verify-full&sslrootcert=not-auto-read.pem&sslkey=not-auto-read.key&ssl=false&uselibpqcompat=true'});
 assert.deepEqual(options.ssl,{rejectUnauthorized:true});assert.equal(new URL(options.connectionString).search,'');
 assert.equal(new pg.Client(options).ssl.rejectUnauthorized,true);
 const local=createAdminDatabasePoolConfig({databaseUrl:'postgresql://fixture@127.0.0.1/fixture'});assert.equal(local.ssl,false);
 for(const mode of ['require','prefer','disable','verify-ca','no-verify'])assert.throws(()=>createAdminDatabasePoolConfig({databaseUrl:'postgresql://fixture@127.0.0.1/fixture?sslmode='+mode}),/invalid_database_tls_configuration/);
 assert.deepEqual(createAdminDatabasePoolConfig({databaseUrl:'postgresql://fixture@127.0.0.1/fixture?sslmode=verify-full'}).ssl,{rejectUnauthorized:true});
});
test('read-only pool discards URL session options and installs fixed startup read-only setting',()=>{
 const options=createAdminDatabasePoolConfig({databaseUrl:base.databaseUrl+'?options=-c%20default_transaction_read_only%3Doff&application_name=untrusted'},{readOnly:true});
 assert.equal(new URL(options.connectionString).search,'');assert.equal(options.options,'-c default_transaction_read_only=on');assert.equal(options.application_name,'kitsnode_admin_readiness');assert.equal(options.max,1);
});
// Minimal PostgreSQL SSL negotiation fixture. No SQL or real account data.
async function sslPostgresServer(certificate){
 const sockets=new Set();let startups=0;
 const context=tls.createSecureContext({cert:certificate.cert,key:certificate.key});
 const server=net.createServer(socket=>{sockets.add(socket);socket.on('error',()=>{});socket.once('close',()=>sockets.delete(socket));socket.once('data',request=>{
  if(request.length!==8||request.readInt32BE(4)!==80877103){socket.destroy();return;}
  socket.write('S');const secured=new tls.TLSSocket(socket,{isServer:true,secureContext:context});secured.on('error',()=>{});
  secured.once('data',()=>{startups++;secured.write(Buffer.from([82,0,0,0,8,0,0,0,0,90,0,0,0,5,73]));secured.on('data',()=>secured.end());});
 });});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return {port:server.address().port,get startups(){return startups;},close:async()=>{for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));}};
}
test('explicit CA enables actual pg TLS; wrong-host CA remains rejected',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'kits-db-tls-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const certificate=fixture.generateLocalCertificate(directory),server=await sslPostgresServer(certificate);t.after(()=>server.close());
 const config={databaseUrl:`postgresql://fixture@127.0.0.1:${server.port}/fixture`,databaseCertificatePath:certificate.certificatePath,databaseCertificateSha256:certificate.fingerprint};
 const client=new pg.Client(createAdminDatabasePoolConfig(config));await client.connect();await client.end();assert.equal(server.startups,1);
 assert.throws(()=>createAdminDatabasePoolConfig({...config,databaseCertificateSha256:'0'.repeat(64)}),/invalid_database_tls_configuration/);
 const untrusted=new pg.Client(createAdminDatabasePoolConfig({databaseUrl:config.databaseUrl+'?sslmode=verify-full'}));await assert.rejects(untrusted.connect());await untrusted.end().catch(()=>{});assert.equal(server.startups,1);
 const wrongDirectory=mkdtempSync(path.join(os.tmpdir(),'kits-db-wrong-host-'));t.after(()=>rmSync(wrongDirectory,{recursive:true,force:true}));
 const wrong=fixture.generateLocalCertificate(wrongDirectory,{dnsName:'wrong.invalid',includeIp:false}),wrongServer=await sslPostgresServer(wrong);t.after(()=>wrongServer.close());
 const wrongClient=new pg.Client(createAdminDatabasePoolConfig({databaseUrl:`postgresql://fixture@127.0.0.1:${wrongServer.port}/fixture`,databaseCertificatePath:wrong.certificatePath,databaseCertificateSha256:wrong.fingerprint}));
 await assert.rejects(wrongClient.connect(),error=>error.code==='ERR_TLS_CERT_ALTNAME_INVALID');await wrongClient.end().catch(()=>{});assert.equal(wrongServer.startups,0);
 writeFileSync(certificate.certificatePath,certificate.cert+certificate.cert);assert.throws(()=>createAdminDatabasePoolConfig(config),/invalid_database_tls_configuration/);
});
