import test from 'node:test';
import assert from 'node:assert/strict';
import {createAdvertiserApprovalService} from './approval.mjs';
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444'];
const [actor,requestId,connectionId,companyId]=ids,evidenceRef='proof_ref_1234567890';
function setup({allowed=true,validEvidence=true,sourceActive=true,databaseValid=true}={}){
 const queries=[];let evidenceCalls=0;
 const pool={async connect(){return {release(){},async query(sql,args){queries.push({sql,args});if(sql.startsWith('SELECT r.id'))return {rowCount:1,rows:[{id:requestId,company_id:companyId,requested_by:actor,customer_id:'123',status:'pending'}]};if(sql.startsWith('SELECT id,customer_id'))return {rowCount:1,rows:[{id:connectionId,customer_id:'123',ad_account_id:'456',revision:'5',connection_generation:requestId,delegation_generation:companyId,active:sourceActive,read_allowed:true,delegation_expires_at:null}]};if(sql.startsWith('SELECT clock_timestamp()'))return {rowCount:1,rows:[{valid:databaseValid}]};if(sql.startsWith('SELECT id FROM advertiser_admin_review.ad_connections'))return {rowCount:0,rows:[]};return {rowCount:1,rows:[]};}}}};
 const service=createAdvertiserApprovalService({pool,verifySession:async()=>({id:actor}),verifyOperator:async()=>allowed,verifyEvidence:async input=>{evidenceCalls++;return {...input,verified:validEvidence,expiresAt:'2099-01-01T00:00:00Z'};}});
 return {service,queries,get evidenceCalls(){return evidenceCalls;}};
}
test('approval denies operator without explicit trusted authority',async()=>{const s=setup({allowed:false});assert.equal((await s.service.approve('t',requestId,connectionId,evidenceRef)).code,'forbidden');assert.equal(s.queries.length,0);});
test('approval denies unverified evidence and does not write mapping',async()=>{const s=setup({validEvidence:false});assert.equal((await s.service.approve('t',requestId,connectionId,evidenceRef)).code,'evidence_unverified');assert.equal(s.queries.some(q=>q.sql.startsWith('INSERT')),false);});
test('approval denies disabled source without asking evidence',async()=>{const s=setup({sourceActive:false});assert.equal((await s.service.approve('t',requestId,connectionId,evidenceRef)).code,'source_unverified');assert.equal(s.evidenceCalls,0);});
test('verified approval atomically stores mapping, proof and audit',async()=>{const s=setup();assert.equal((await s.service.approve('t',requestId,connectionId,evidenceRef)).ok,true);assert.ok(s.queries.some(q=>q.sql.includes('ad_connection_approval_proofs')));assert.ok(s.queries.some(q=>q.sql.includes('audit_events')));assert.equal(s.queries.at(-1).sql,'COMMIT');});
test('malformed evidence reference is rejected before querying',async()=>{const s=setup();const result=await s.service.approve('t',requestId,connectionId,'bad');assert.equal(result.code,'invalid_input');assert.equal(s.queries.length,0);});

test('proof expiring on the database clock prevents mapping',async()=>{const s=setup({databaseValid:false});assert.equal((await s.service.approve('t',requestId,connectionId,evidenceRef)).code,'evidence_unverified');assert.equal(s.queries.some(q=>q.sql.startsWith('INSERT')),false);});
