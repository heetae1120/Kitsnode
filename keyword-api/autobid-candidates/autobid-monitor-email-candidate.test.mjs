import test from 'node:test';
import assert from 'node:assert/strict';
import {createMockMonitorEmail} from './autobid-monitor-email-candidate.mjs';
const recipient='admin@example.test';
test('disabled or invalid configuration cannot send email',async()=>{
 let calls=0;const sendEmail=async()=>{calls++;return true};
 assert.equal(await createMockMonitorEmail({sendEmail})({status:'attention',reasons:['missing_ticks']}),false);
 for(const bad of ['', 'admin@example.test\r\nBcc:other@example.test','a@localhost'])assert.throws(()=>createMockMonitorEmail({enabled:true,recipient:bad,sendEmail}),/invalid_configuration/);
 assert.equal(calls,0);
});
test('only fixed sanitized diagnostic codes are passed to the configured recipient',async()=>{
 let seen;const send=createMockMonitorEmail({enabled:true,recipient,sendEmail:async(message)=>{seen=message;return true}});
 assert.equal(await send({status:'attention',reasons:['missing_ticks'],customer:'private',error:'secret'}),true);
 assert.equal(seen.to,recipient);assert.ok(seen.text.includes('missing_ticks'));assert.ok(!JSON.stringify(seen).includes('secret'));assert.ok(!JSON.stringify(seen).includes('private'));
});
test('unknown codes, duplicate codes, cancellation and unconfirmed delivery fail closed',async()=>{
 let calls=0;const send=createMockMonitorEmail({enabled:true,recipient,sendEmail:async()=>{calls++;return false}});
 for(const input of [{status:'attention',reasons:['custom secret']},{status:'attention',reasons:['missing_ticks','missing_ticks']},{status:'healthy',reasons:['missing_ticks']}])assert.equal(await send(input),false);
 const controller=new AbortController();controller.abort();assert.equal(await send({status:'attention',reasons:['missing_ticks']},{signal:controller.signal}),false);
 assert.equal(calls,0);assert.equal(await send({status:'attention',reasons:['missing_ticks']}),false);assert.equal(calls,1);
});
