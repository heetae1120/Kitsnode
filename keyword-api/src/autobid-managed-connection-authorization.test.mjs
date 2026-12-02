import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {validManagedConnectionAuthorizationEvidence,validManagedConnectionReview,createAutobidManagedConnectionStore} from './autobid-managed-connection-store.mjs';
const now=Date.now(),id=randomUUID(),evidence={reference:'Synthetic operator authorization',termsVersion:'managed-autobid-v1',scope:'AUTOBID_CONFIGURE_WRITE',expiresAt:new Date(now+3600000).toISOString()};
const review={version:1,mode:'authorize',connectionId:id,expectedRevision:1,customerId:'123',adAccountId:'456',evidence,readAllowed:true,configureAllowed:true,writeAllowed:true,authorityGeneration:id,registryVersion:'1',connectionGeneration:id,delegationGeneration:id,reviewedAtMs:now,expiresAtMs:now+120000,reviewDigest:'a'.repeat(64)};
test('authorization evidence and review require bounded explicit write scope and existing generations',()=>{
 assert.equal(validManagedConnectionAuthorizationEvidence(evidence,now),true);assert.equal(validManagedConnectionReview(review,now),true);
 for(const delta of [0,-1,86400001])assert.equal(validManagedConnectionAuthorizationEvidence({...evidence,expiresAt:new Date(now+delta).toISOString()},now),false);
 for(const altered of [{scope:'READ_ONLY'},{termsVersion:'managed-read-v1'},{reference:''},{extra:true}])assert.equal(validManagedConnectionAuthorizationEvidence({...evidence,...altered},now),false);
 for(const altered of [{configureAllowed:false},{writeAllowed:false},{readAllowed:false},{expectedRevision:0},{connectionGeneration:null},{delegationGeneration:null},{extra:true},{expiresAtMs:now+120001},{evidence:{...evidence,expiresAt:new Date(now+60000).toISOString()}}])assert.equal(validManagedConnectionReview({...review,...altered},now),false);
});
test('authorization review validates before connection and dispatches only fixed authorization procedure',async()=>{
 const actor={id,sessionId:randomUUID(),generation:id,expiresAtMs:now+3600000},queries=[];
 const db={async query(sql,args){queries.push([sql,args]);if(sql.includes('authorize_managed_connection'))return{rows:[{value:review}]};return{rows:[]};},release(){}};
 const store=createAutobidManagedConnectionStore({enabled:true,pool:{connect:async()=>db},trustedAdminActorId:id,now:()=>now});
 assert.equal(await store.review({actor,mode:'authorize',connectionId:id,adAccountId:'456',customerId:'123',evidence:{...evidence,scope:'READ_ONLY'}}),null);assert.equal(queries.length,0);
 await store.review({actor,mode:'authorize',connectionId:id,adAccountId:'456',customerId:'123',evidence});
 const call=queries.find(([sql])=>sql.includes('authorize_managed_connection'));assert.ok(call);assert.deepEqual(JSON.parse(call[1][5]),{mode:'authorize',connectionId:id,adAccountId:'456',customerId:'123',evidence});
 assert.equal(queries.some(([sql])=>sql.includes('kitsnode_autobid_admin.managed_connection(')),false);
});
