import test from 'node:test';
import assert from 'node:assert/strict';
import {fingerprintAutobidProduct,resolveVerifiedProductBinding} from './ads-product-binding.mjs';
const c={owner_id:'11111111-1111-4111-8111-111111111111',id:'22222222-2222-4222-8222-222222222222',customer_id:'12345',ad_account_id:'67890',revision:'2',delegation_generation:'33333333-3333-4333-8333-333333333333',authority_generation:'44444444-4444-4444-8444-444444444444',connection_generation:'55555555-5555-4555-8555-555555555555',active:true,read_allowed:true,delegation_expires_at:null};
const t={connection_id:c.id,product_id:'nad-123',campaign_id:'cmp-123',group_id:'grp-123',connection_generation:c.connection_generation,delegation_generation:c.delegation_generation,verified_until:'2030-01-01T00:00:00.000Z',active:true};
const resolve=(connection=c,target=t)=>resolveVerifiedProductBinding({connection,target,now:Date.parse('2026-12-18T00:00:00Z')});
test('canonical per-product fingerprint matches fixed independent SHA-256 vector',()=>{
 const out=resolve();assert.equal(out.productId,'nad-123');assert.equal(out.fingerprint,'4c947c6e7de0b12a22705e5177e3e73cc391c304ca551e6fc0c6c0c0b2aa79a0');
});
test('fingerprint binds product, campaign and authority generation rather than account alone',()=>{
 const one=resolve().fingerprint;assert.notEqual(resolve(c,{...t,product_id:'nad-456'}).fingerprint,one);assert.notEqual(resolve(c,{...t,campaign_id:'cmp-456'}).fingerprint,one);assert.notEqual(resolve({...c,authority_generation:'66666666-6666-4666-8666-666666666666'},t).fingerprint,one);
});
test('expired, unverified or mismatched target and delegation fail closed',()=>{
 for(const target of [{...t,active:false},{...t,verified_until:'2020-01-01T00:00:00Z'},{...t,connection_generation:'66666666-6666-4666-8666-666666666666'},{...t,connection_id:'66666666-6666-4666-8666-666666666666'}])assert.throws(()=>resolve(c,target),/target_unverified/);
 assert.throws(()=>resolve({...c,delegation_expires_at:'2020-01-01T00:00:00Z'}),/delegation_expired/);
 assert.throws(()=>fingerprintAutobidProduct({}),/invalid_binding/);
});
