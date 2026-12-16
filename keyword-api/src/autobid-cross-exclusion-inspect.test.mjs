import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidCrossExclusionStore} from './autobid-cross-exclusion-store.mjs';
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
test('store inspection reads running groups without creating plans or relaxing preparation guards',async()=>{
 const actor={id:uuid(1),sessionId:uuid(2),expiresAtMs:1000000},connectionId=uuid(3),queries=[],providerCalls=[];
 const connection={id:connectionId,owner_id:null,active:true,delegation_current:true,read_allowed:true,write_allowed:true,customer_id:'123',ad_account_id:'456',revision:1,connection_generation:uuid(4),delegation_generation:uuid(5)};
 const p={ok:true,automationRunning:true,groupId:'grp-one',productId:'nad-one',profileId:uuid(6),profileRevision:1,name:'기본',representativeKeyword:'메인'};
 const client={release(){},async query(sql,args=[]){queries.push(sql);
  if(sql.includes('lock_registry'))return {rows:[{ready:true,version:1,ids:[actor.id]}]};
  if(sql.includes('lock_subject'))return {rows:[{present:true,healthy:true}]};
  if(sql.includes('lock_session')||sql.includes('session_active'))return {rows:[{active:true}]};
  if(sql.includes('SELECT owner_id'))return {rows:[{owner_id:null}]};
  if(sql.includes('lock_connection'))return {rows:[connection]};
  if(sql.startsWith('SELECT id FROM kitsnode_autobid_admin.connections'))return {rows:[{id:connectionId}]};
  if(sql.includes('cross_exclusion_group_state'))return {rows:[{value:p}]};
  if(sql.includes('cross_exclusion_data')){assert.equal(args[5],'prepare_read');return {rows:[{value:{rows:[]}}]};}
  if(sql.includes('advertising_profiles('))return {rows:[{value:{ok:true,items:[{...p,id:p.profileId,selected:true,campaignId:'cmp-one'}]}}]};
  if(/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL|SELECT pg_advisory)/.test(sql))return {rows:[]};
  throw Error('unexpected SQL');
 }};
 const store=createAutobidCrossExclusionStore({enabled:true,pool:{connect:async()=>client},trustedAdminActorId:actor.id,now:()=>100000,resolveCohort:async()=>{throw Error('no cohort request needed for current inspection');},readGroup:async input=>{providerCalls.push(input);return {ok:true,connectionId,campaignId:'cmp-one',groupId:'grp-one',rows:[{keyword:'제외',matchType:'PHRASE'}]};}});
 const input={actor,connectionId,campaignId:'cmp-one',operationId:uuid(7),groups:[{groupId:'grp-one',productId:'nad-one'}]};
 const inspection=await store.inspect(input);assert.equal(inspection.status,'inspection');assert.equal(inspection.groups[0].rows[0].keyword,'제외');assert.equal(providerCalls[0].readOnlySnapshot,true);
 assert.equal(inspection.planId,undefined);assert.ok(!queries.some(sql=>/INSERT|UPDATE|DELETE/.test(sql)));
 const preparation=await store.prepare(input);assert.equal(preparation.ok,false);assert.equal(providerCalls.length,1);
});
